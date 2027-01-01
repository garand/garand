/**
 * Runs on a computer on the same network as the printer. Reads the printer's
 * status, sends it to the site along with the sliced toolpaths, and streams
 * the chamber camera to YouTube while something is printing.
 *
 * It never controls the printer. The only message it sends is a request for
 * the current status.
 *
 * Settings live in ~/.config/garand-printer/config.json (see README.md here).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { connect as tlsConnect } from "node:tls";
import mqtt from "mqtt";
import type { PrinterState, PrinterStatus } from "../../src/printer/types.ts";
import { pushModel, pushStatus } from "./push.ts";
import { encodeToolpaths, readLayerCount } from "./toolpaths.ts";

type Config = {
  printerHost: string;
  accessCode: string;
  /** Read from the printer's certificate when left out. */
  serial?: string;
  site: string;
  token: string;
  /** Leave out either YouTube setting to run without the camera. */
  youtubeKey?: string;
  youtubeChannel?: string;
  /** Overrides for testing. */
  cameraUrl?: string;
  streamUrl?: string;
  mqttPort?: number;
};

const folder = process.env.PRINTER_CONFIG_DIR ?? join(homedir(), ".config/garand-printer");
const config: Config = JSON.parse(await readFile(join(folder, "config.json"), "utf8"));
const mqttPort = config.mqttPort ?? 8883;
const log = (...message: unknown[]) => console.log(new Date().toISOString(), ...message);

// ---- Printer status ------------------------------------------------------

// The printer sends partial updates, so fields are merged into the last state.
type Report = Record<string, any>;
let report: Report = {};
let lastReport = 0;

const STATES: Record<string, PrinterState> = {
  RUNNING: "printing",
  PAUSE: "paused",
  PREPARE: "preparing",
  SLICING: "preparing",
  FINISH: "finished",
  FAILED: "failed",
};

function merge(target: Report, update: Report) {
  for (const [key, value] of Object.entries(update)) {
    const current = target[key];
    if (isObject(value) && isObject(current)) merge(current, value);
    else target[key] = value;
  }
}

function isObject(value: unknown): value is Report {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const number = (value: unknown) => {
  const result = typeof value === "string" && value ? Number(value) : value;
  return typeof result === "number" && Number.isFinite(result) ? result : null;
};

/** Newer printers pack the target into the high 16 bits and the reading into the low 16. */
function packed(value: unknown) {
  const result = number(value);
  return result === null ? null : result & 0xffff;
}

function temperatures() {
  const device = report.device ?? {};
  const extruder = device.extruder;
  // Two nozzles: report the one in use, which is in bits 4-7 of the state.
  const active = extruder ? ((number(extruder.state) ?? 0) >> 4) & 0xf : 0;
  const nozzles: Report[] = Array.isArray(extruder?.info) ? extruder.info : [];
  const nozzle = nozzles.find((item) => item.id === active) ?? nozzles[0];
  return {
    nozzle: packed(nozzle?.temp) ?? number(report.nozzle_temper),
    bed: packed(device.bed?.info?.temp) ?? number(report.bed_temper),
    chamber: packed(device.ctc?.info?.temp) ?? number(report.chamber_temper),
  };
}

function readSerial(): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect(
      { host: config.printerHost, port: mqttPort, rejectUnauthorized: false, timeout: 10_000 },
      () => {
        const name = socket.getPeerCertificate().subject?.CN;
        socket.destroy();
        if (typeof name === "string" && /^[0-9A-Z]{15}$/.test(name)) resolve(name);
        else reject(new Error('No serial number in the certificate. Add "serial" to the config.'));
      },
    );
    socket.on("error", reject);
    socket.on("timeout", () => socket.destroy(new Error("The printer didn’t answer")));
  });
}

async function findSerial() {
  for (;;) {
    try {
      return config.serial ?? (await readSerial());
    } catch (error) {
      log("Can’t reach the printer:", (error as Error).message);
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
  }
}

function listen(serial: string) {
  const client = mqtt.connect({
    protocol: "mqtts",
    host: config.printerHost,
    port: mqttPort,
    username: "bblp",
    password: config.accessCode,
    // The printer's certificate is signed by Bambu, not a public authority.
    rejectUnauthorized: false,
    reconnectPeriod: 15_000,
  });
  client.on("connect", () => {
    log("Connected to the printer");
    client.subscribe(`device/${serial}/report`, (error) => {
      if (error) return log("Subscribe failed:", error.message);
      client.publish(
        `device/${serial}/request`,
        JSON.stringify({ pushing: { sequence_id: "0", command: "pushall" } }),
      );
    });
  });
  client.on("message", (_topic, payload) => {
    try {
      const { print } = JSON.parse(payload.toString());
      if (!isObject(print)) return;
      merge(report, print);
      lastReport = Date.now();
    } catch {
      // Not a status message.
    }
  });
  client.on("error", (error) => log("Printer connection:", error.message));
}

// ---- Toolpaths -----------------------------------------------------------

// Bambu Studio keeps what it sliced in a temporary folder until it closes, so
// the match is saved for as long as the print lasts.
const slicerFolder = process.env.SLICER_DIR ?? join(tmpdir(), "bamboo_model");
const modelFile = join(folder, "model.bin");
const modelInfoFile = join(folder, "model.json");
let model: { job: string; id: string; bytes: Uint8Array } | null = null;
let lastSearch = { job: "", at: 0 };

try {
  const info = JSON.parse(await readFile(modelInfoFile, "utf8"));
  model = { ...info, bytes: new Uint8Array(await readFile(modelFile)) };
} catch {
  // Nothing saved yet.
}

/** Changes with every print, so an old model is never shown for a new one. */
function currentJob() {
  const { subtask_name: name, task_id: task, total_layer_num: layers } = report;
  return name && number(layers) ? `${task ?? ""}|${name}|${layers}` : null;
}

async function readHead(file: string) {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Letters and digits only, so "My+Part.3mf" and "My Part" compare equal. */
const plain = (name: string) =>
  name
    .replace(/(\.gcode)?\.(3mf|stl|step|gcode)$/i, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

async function findGcode(name: string, layers: number) {
  const matches: { file: string; sameName: boolean; time: number }[] = [];
  const entries = await readdir(slicerFolder, { recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.endsWith(".gcode")) continue;
    const file = join(slicerFolder, entry);
    try {
      if (readLayerCount(await readHead(file)) !== layers) continue;
      const source = await readFile(join(dirname(dirname(file)), "origin.txt"), "utf8").catch(
        () => "",
      );
      const project = plain(basename(source.trim()));
      const sameName = project !== "" && plain(name).startsWith(project);
      matches.push({ file, sameName, time: (await stat(file)).mtimeMs });
    } catch {
      // Removed while looking.
    }
  }
  matches.sort((a, b) => Number(b.sameName) - Number(a.sameName) || b.time - a.time);
  // With different names, only a lone match is safe to trust.
  const best = matches[0];
  return best && (best.sameName || matches.length === 1) ? best.file : null;
}

async function updateModel() {
  const job = currentJob();
  if (!job || model?.job === job) return;
  if (lastSearch.job === job && Date.now() - lastSearch.at < 60_000) return;
  lastSearch = { job, at: Date.now() };

  const file = await findGcode(report.subtask_name, number(report.total_layer_num)!);
  if (!file) return log("No sliced file on this computer for", report.subtask_name);
  const bytes = encodeToolpaths(await readFile(file, "utf8"));
  const id = createHash("sha256").update(job).update(bytes).digest("hex").slice(0, 16);
  model = { job, id, bytes };
  await writeFile(modelFile, bytes);
  await writeFile(modelInfoFile, JSON.stringify({ job, id }));
  log("Found the toolpaths for", report.subtask_name);
}

// ---- Camera --------------------------------------------------------------

let camera: ChildProcess | null = null;
let cameraStarted = 0;
let cameraRetryAt = 0;
let cameraFailures = 0;
let lastBusy = 0;

const secrets = [config.accessCode, config.youtubeKey, config.token].filter(
  (value): value is string => Boolean(value),
);
const redact = (text: string) =>
  secrets.reduce((result, secret) => result.replaceAll(secret, "•••"), text);

function updateCamera(busy: boolean) {
  if (!config.youtubeKey || !config.youtubeChannel) return;
  if (busy) lastBusy = Date.now();
  // Stay on for a few minutes afterwards to show the finished print.
  const wanted = lastBusy > 0 && Date.now() - lastBusy < 5 * 60_000;

  if (camera && !wanted) {
    log("Stopping the camera stream");
    camera.kill("SIGINT");
  } else if (!camera && wanted && Date.now() >= cameraRetryAt) {
    startCamera();
  }
}

function startCamera() {
  log("Starting the camera stream");
  const input =
    config.cameraUrl ??
    `rtsps://bblp:${config.accessCode}@${config.printerHost}:322/streaming/live/1`;
  const output = config.streamUrl ?? `rtmps://a.rtmps.youtube.com:443/live2/${config.youtubeKey}`;
  const child = spawn(
    "ffmpeg",
    [
      ["-hide_banner", "-loglevel", "error", "-nostdin"],
      input.startsWith("rtsp") ? ["-rtsp_transport", "tcp", "-timeout", "15000000"] : ["-re"],
      ["-i", input],
      // YouTube expects an audio track, so send silence.
      ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"],
      ["-map", "0:v:0", "-map", "1:a:0"],
      ["-vf", "scale=-2:1080,fps=30,format=yuv420p"],
      process.platform === "darwin"
        ? ["-c:v", "h264_videotoolbox"]
        : ["-c:v", "libx264", "-preset", "veryfast"],
      ["-b:v", "4500k", "-maxrate", "5000k", "-bufsize", "9000k", "-g", "60"],
      ["-c:a", "aac", "-b:a", "128k", "-shortest", "-f", "flv", output],
    ].flat(),
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  camera = child;
  cameraStarted = Date.now();
  child.stderr!.on("data", (data) => log("Camera:", redact(String(data).trim())));
  child.on("error", (error) => log("Couldn’t run ffmpeg:", error.message));
  child.on("close", () => {
    camera = null;
    // Wait longer after each quick failure, up to five minutes.
    cameraFailures = Date.now() - cameraStarted > 60_000 ? 0 : cameraFailures + 1;
    cameraRetryAt = Date.now() + Math.min(300_000, 5000 * 2 ** cameraFailures);
  });
}

// ---- Main loop -----------------------------------------------------------

async function tick() {
  // Nothing recent from the printer: say nothing, and the site shows it as offline.
  const fresh = Date.now() - lastReport < 60_000;
  const state = STATES[report.gcode_state] ?? "idle";
  updateCamera(fresh && ["printing", "paused", "preparing"].includes(state));
  if (!fresh) return;

  await updateModel().catch((error) => log("Toolpaths:", error.message));
  const current = model && model.job === currentJob() ? model : null;
  const status: PrinterStatus = {
    state,
    name: report.subtask_name || null,
    percent: number(report.mc_percent),
    minutesLeft: number(report.mc_remaining_time),
    layer: number(report.layer_num),
    totalLayers: number(report.total_layer_num),
    ...temperatures(),
    modelId: current?.id ?? null,
    // YouTube needs a few seconds of video before the player has anything to show.
    streaming: camera !== null && Date.now() - cameraStarted > 20_000,
    youtubeChannel: config.youtubeChannel ?? null,
  };
  const { needsModel } = await pushStatus(config, status);
  if (needsModel && current) await pushModel(config, current.id, current.bytes);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    camera?.kill("SIGINT");
    process.exit(0);
  });
}

await mkdir(folder, { recursive: true });
const loop = async () => {
  await tick().catch((error) => log("Site:", error.message));
  setTimeout(loop, 5000);
};
void loop();
listen(await findSerial());
