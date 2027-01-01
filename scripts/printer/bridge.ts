/**
 * Runs on a computer on the same network as the printer. Reads the printer's
 * status, sends it to the site along with the sliced toolpaths, and streams
 * the chamber camera to the site (or Twitch or YouTube) while something is printing.
 *
 * It never controls the printer. The only message it sends is a request for
 * the current status.
 *
 * Settings live in ~/.config/garand-printer/config.json (see README.md here).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type { X509Certificate } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import mqtt from "mqtt";
import type {
  Camera,
  Filament,
  FilamentUnit,
  PrinterState,
  PrinterStatus,
} from "../../src/printer/types.ts";
import { pushModel, pushStatus, pushVideoFile } from "./push.ts";
import { createR2, type R2Config } from "./r2.ts";
import { openRelay, type Relay, pinnedTo, trustedCertificate } from "./secure.ts";
import { encodeToolpaths, readLayerCount } from "./toolpaths.ts";

type Config = {
  printerHost: string;
  accessCode: string;
  /** Read from the printer's certificate when left out. */
  serial?: string;
  site: string;
  token: string;
  /**
   * Where the camera goes: to an R2 bucket, to the site's own memory, or through
   * a service. Leave out for no camera.
   */
  stream?:
    | ({ service: "r2" } & R2Config)
    | { service: "site" }
    | { service: "twitch" | "youtube"; channel: string; key: string };
  /** Overrides for testing. */
  cameraUrl?: string;
  streamUrl?: string;
  mqttPort?: number;
  cameraPort?: number;
};

const folder = process.env.PRINTER_CONFIG_DIR ?? join(homedir(), ".config/garand-printer");
const config: Config = JSON.parse(await readFile(join(folder, "config.json"), "utf8"));
const { protocol, hostname } = new URL(config.site);
if (protocol !== "https:" && hostname !== "localhost") throw new Error('"site" must use https');
const mqttPort = config.mqttPort ?? 8883;
const cameraPort = config.cameraPort ?? 322;
const log = (...message: unknown[]) => console.log(new Date().toISOString(), ...message);

// ---- Printer status ------------------------------------------------------

// The printer sends partial updates, so fields are merged into the last state.
type Report = Record<string, any>;
let report: Report = Object.create(null);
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
    // Would change every object in this program, not just the report.
    if (["__proto__", "constructor", "prototype"].includes(key)) continue;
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

/** Newer printers put the target in the high 16 bits and the reading in the low 16. */
function low(value: unknown) {
  const result = number(value);
  return result === null ? null : result & 0xffff;
}

function high(value: unknown) {
  const result = number(value);
  return result === null ? null : result >>> 16;
}

/** The nozzle in use. Printers with two keep its number in bits 4-7 of the state. */
function activeNozzle(): Report | undefined {
  const extruder = report.device?.extruder;
  const nozzles: Report[] = Array.isArray(extruder?.info) ? extruder.info : [];
  const active = ((number(extruder?.state) ?? 0) >> 4) & 0xf;
  return nozzles.find((item) => item.id === active) ?? nozzles[0];
}

function machine() {
  const nozzle = activeNozzle()?.temp;
  const bed = report.device?.bed?.info?.temp;
  const fan = number(report.cooling_fan_speed);
  return {
    nozzle: low(nozzle) ?? number(report.nozzle_temper),
    nozzleTarget: high(nozzle) ?? number(report.nozzle_target_temper),
    bed: low(bed) ?? number(report.bed_temper),
    bedTarget: high(bed) ?? number(report.bed_target_temper),
    chamber: low(report.device?.ctc?.info?.temp) ?? number(report.chamber_temper),
    speed: number(report.spd_mag),
    // Reported in 15 steps.
    fan: fan === null ? null : Math.round((fan / 15) * 100),
  };
}

const unitName = (id: number) => (id >= 128 ? "AMS HT" : `AMS ${id + 1}`);

/** The loaded spool as [unit, slot], or null when nothing is loaded. */
function activeSlot(): [number, number] | null {
  // Two-nozzle printers report it per nozzle, as the unit and slot in one number.
  const loaded = number(activeNozzle()?.snow);
  if (loaded !== null) return loaded >= 0xff00 ? null : [loaded >> 8, loaded & 0xff];
  const tray = number(report.ams?.tray_now);
  if (tray === null || tray >= 254) return null;
  return tray >= 128 ? [tray, 0] : [tray >> 2, tray & 3];
}

function filament(): Pick<PrinterStatus, "filaments" | "units"> {
  const active = activeSlot();
  const filaments: Filament[] = [];
  const units: FilamentUnit[] = [];
  const reported: unknown[] = Array.isArray(report.ams?.ams) ? report.ams.ams : [];
  for (const unit of reported.filter(isObject)) {
    const id = number(unit.id) ?? 0;
    const name = unitName(id);
    units.push({
      name,
      humidity: number(unit.humidity_raw),
      dryingMinutesLeft: number(unit.dry_time) || null,
    });
    for (const tray of Array.isArray(unit.tray) ? unit.tray.filter(isObject) : []) {
      if (!tray.tray_type) continue; // empty slot
      const remaining = number(tray.remain);
      filaments.push({
        unit: name,
        material: tray.tray_sub_brands || tray.tray_type,
        color: `#${String(tray.tray_color ?? "9CA3AF").slice(0, 6)}`,
        // -1 when the spool has no tag to read.
        remaining: remaining !== null && remaining >= 0 ? remaining : null,
        active: active !== null && active[0] === id && active[1] === number(tray.id),
      });
    }
  }
  return { filaments, units };
}

/** The printer's serial number is the name on its certificate. */
async function findPrinter() {
  for (;;) {
    try {
      const certificate = await trustedCertificate(folder, config.printerHost, mqttPort);
      const serial = config.serial ?? /^CN=([0-9A-Z]{15})$/m.exec(certificate.subject)?.[1];
      if (!serial) {
        throw new Error('no serial number in its certificate. Add "serial" to the config.');
      }
      return { serial, certificate };
    } catch (error) {
      log("Can’t set up the printer:", (error as Error).message);
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
  }
}

function listen({ serial, certificate }: { serial: string; certificate: X509Certificate }) {
  const client = mqtt.connect({
    protocol: "mqtts",
    host: config.printerHost,
    port: mqttPort,
    username: "bblp",
    password: config.accessCode,
    ...pinnedTo(certificate),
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
let model: { job: string; id: string; name: string; bytes: Uint8Array } | null = null;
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

/** "03-flick-catapult.3mf" becomes "Flick catapult". */
function readable(name: string) {
  const words = name
    .replace(/(\.gcode)?\.(3mf|stl|step|gcode)$/i, "")
    .replace(/[-_+\s]+/g, " ")
    .replace(/^\d+ (?=\p{L})/u, "")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

async function findGcode(name: string, layers: number) {
  const matches: { file: string; project: string; sameName: boolean; time: number }[] = [];
  const entries = await readdir(slicerFolder, { recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.endsWith(".gcode")) continue;
    const file = join(slicerFolder, entry);
    try {
      if (readLayerCount(await readHead(file)) !== layers) continue;
      const source = await readFile(join(dirname(dirname(file)), "origin.txt"), "utf8").catch(
        () => "",
      );
      const project = basename(source.trim());
      const sameName = plain(project) !== "" && plain(name).startsWith(plain(project));
      matches.push({ file, project, sameName, time: (await stat(file)).mtimeMs });
    } catch {
      // Removed while looking.
    }
  }
  matches.sort((a, b) => b.time - a.time);
  // The layer count alone could match an unrelated project, and this gets published.
  return matches.find((match) => match.sameName) ?? null;
}

async function updateModel() {
  const job = currentJob();
  if (!job || model?.job === job) return;
  if (lastSearch.job === job && Date.now() - lastSearch.at < 60_000) return;
  lastSearch = { job, at: Date.now() };

  const found = await findGcode(report.subtask_name, number(report.total_layer_num)!);
  if (!found) return log("No sliced file on this computer for", report.subtask_name);
  const bytes = encodeToolpaths(await readFile(found.file, "utf8"));
  const id = createHash("sha256").update(job).update(bytes).digest("hex").slice(0, 16);
  const name = readable(found.project || report.subtask_name);
  model = { job, id, name, bytes };
  await writeFile(modelFile, bytes);
  await writeFile(modelInfoFile, JSON.stringify({ job, id, name }));
  log("Found the toolpaths for", report.subtask_name);
}

// ---- Camera --------------------------------------------------------------

let camera: ChildProcess | null = null;
let cameraStarted = 0;
let cameraRetryAt = 0;
let cameraFailures = 0;
let lastBusy = 0;
let cameraReady = false;
let sending: Promise<void> = Promise.resolve();

const INGEST = {
  twitch: "rtmps://ingest.global-contribute.live-video.net:443/app",
  youtube: "rtmps://a.rtmps.youtube.com:443/live2",
};

const secrets = [
  config.accessCode,
  config.token,
  config.stream && "key" in config.stream ? config.stream.key : undefined,
].filter((value): value is string => Boolean(value));
const redact = (text: string) =>
  secrets.reduce((result, secret) => result.replaceAll(secret, "•••"), text);

function updateCamera(busy: boolean) {
  if (!config.stream) return;
  if (busy) lastBusy = Date.now();
  // Stay on for a few minutes afterwards to show the finished print.
  const wanted = lastBusy > 0 && Date.now() - lastBusy < 5 * 60_000;

  if (camera && !wanted) {
    log("Stopping the camera stream");
    camera.kill("SIGINT");
  } else if (!camera && wanted && Date.now() >= cameraRetryAt) {
    // Set straight away so the next check doesn't start a second one.
    cameraRetryAt = Date.now() + 30_000;
    startCamera(config.stream).catch((error) => log("Camera:", error.message));
  }
}

const r2 = config.stream?.service === "r2" ? createR2(config.stream) : null;

function publicCamera(stream: NonNullable<Config["stream"]>): Camera {
  if (stream.service === "r2") return { service: "hls", url: r2!.playlistUrl };
  if (stream.service === "site") return { service: "hls", url: "/api/printer/camera/live.m3u8" };
  return { service: stream.service, channel: stream.channel };
}

async function startCamera(stream: NonNullable<Config["stream"]>) {
  let relay: Relay | null = null;
  if (!config.cameraUrl) {
    // The same certificate as the status connection, so there's only one first look.
    const certificate = await trustedCertificate(folder, config.printerHost, mqttPort);
    const login = `bblp:${encodeURIComponent(config.accessCode)}`;
    relay = await openRelay(config.printerHost, cameraPort, certificate, login, (error) =>
      log("Camera connection:", error.message),
    );
  }
  log("Starting the camera stream");
  const input = config.cameraUrl ?? relay!.url;
  const videoFolder = "key" in stream ? null : await mkdtemp(join(tmpdir(), "printer-camera-"));
  const child = spawn(
    "ffmpeg",
    [
      ["-hide_banner", "-loglevel", "error", "-nostdin"],
      input.startsWith("rtsp") ? ["-rtsp_transport", "tcp", "-timeout", "15000000"] : ["-re"],
      ["-i", input],
      ...("key" in stream
        ? serviceOutput(config.streamUrl ?? `${INGEST[stream.service]}/${stream.key}`)
        : piecesOutput(videoFolder!)),
    ].flat(),
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  camera = child;
  cameraStarted = Date.now();
  cameraReady = false;
  if (videoFolder) sending = sendVideo(videoFolder, child);
  child.stderr!.on("data", (data) => log("Camera:", redact(String(data).trim())));
  child.on("error", (error) => log("Couldn’t run ffmpeg:", error.message));
  child.on("close", () => {
    relay?.close();
    camera = null;
    // Wait longer after each quick failure, up to five minutes.
    cameraFailures = Date.now() - cameraStarted > 60_000 ? 0 : cameraFailures + 1;
    cameraRetryAt = Date.now() + Math.min(300_000, 5000 * 2 ** cameraFailures);
  });
}

function encode(height: number, kilobits: number, keyframeSeconds: number) {
  return [
    ["-vf", `scale=-2:${height},fps=30,format=yuv420p`],
    process.platform === "darwin"
      ? ["-c:v", "h264_videotoolbox"]
      : ["-c:v", "libx264", "-preset", "veryfast"],
    ["-b:v", `${kilobits}k`, "-maxrate", `${kilobits * 1.15}k`, "-bufsize", `${kilobits * 2}k`],
    ["-g", String(keyframeSeconds * 30)],
  ];
}

function piecesOutput(videoFolder: string) {
  return [
    ["-map", "0:v:0"],
    ...encode(720, 1500, 4),
    ["-f", "hls", "-hls_time", "4", "-hls_list_size", "6", "-hls_delete_threshold", "4"],
    // Numbered from the clock, so names are never reused after a restart.
    ["-hls_start_number_source", "epoch"],
    ["-hls_flags", "delete_segments+independent_segments+omit_endlist+temp_file"],
    ["-hls_segment_filename", join(videoFolder, "%d.ts"), join(videoFolder, "live.m3u8")],
  ];
}

function serviceOutput(url: string) {
  return [
    // Twitch and YouTube expect an audio track, so send them silence.
    ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"],
    ["-map", "0:v:0", "-map", "1:a:0"],
    ...encode(1080, 4500, 2),
    ["-c:a", "aac", "-b:a", "128k", "-shortest", "-f", "flv", url],
  ];
}

/** Sends each finished piece of video, then the playlist that lists it. */
async function sendVideo(videoFolder: string, child: ChildProcess) {
  const put = (name: string, body: Uint8Array) =>
    r2 ? r2.put(name, body) : pushVideoFile(config, name, body);
  // Old pieces stay a while for viewers who are running behind.
  const keep = 12;
  const sent: string[] = [];
  let lastPlaylist = "";
  let failing = false;
  while (child.exitCode === null && child.signalCode === null && child.pid) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const playlist = await readFile(join(videoFolder, "live.m3u8"), "utf8").catch(() => "");
    if (!playlist || playlist === lastPlaylist) continue;
    const names = playlist.match(/^\d+\.ts$/gm) ?? [];
    try {
      for (const name of names) {
        if (sent.includes(name)) continue;
        await put(name, await readFile(join(videoFolder, name)));
        sent.push(name);
      }
      await put("live.m3u8", Buffer.from(playlist));
      lastPlaylist = playlist;
      cameraReady = true;
      while (sent.length > keep) {
        const old = sent.shift()!;
        await r2?.remove(old);
      }
      failing = false;
    } catch (error) {
      // Logged once; it keeps trying with whatever is current.
      if (!failing) log("Sending video:", (error as Error).message);
      failing = true;
    }
  }
  await Promise.allSettled([...sent, "live.m3u8"].map((name) => r2?.remove(name)));
  await rm(videoFolder, { recursive: true, force: true });
}

// ---- Main loop -----------------------------------------------------------

async function tick() {
  // Nothing recent from the printer: say nothing, and the site shows it as offline.
  const fresh = Date.now() - lastReport < 60_000;
  const state = STATES[report.gcode_state] ?? "idle";
  updateCamera(fresh && ["printing", "paused", "preparing"].includes(state));
  if (!fresh) return tell({ state: "offline" });

  await updateModel().catch((error) => log("Toolpaths:", error.message));
  const current = model && model.job === currentJob() ? model : null;
  const status: PrinterStatus = {
    state,
    name: current?.name ?? (report.subtask_name ? readable(report.subtask_name) : null),
    percent: number(report.mc_percent),
    minutesLeft: number(report.mc_remaining_time),
    layer: number(report.layer_num),
    totalLayers: number(report.total_layer_num),
    ...machine(),
    ...filament(),
    modelId: current?.id ?? null,
    // The player has nothing to show until the first video has been sent.
    camera:
      config.stream &&
      camera &&
      ("key" in config.stream ? Date.now() - cameraStarted > 20_000 : cameraReady)
        ? publicCamera(config.stream)
        : null,
  };
  const { needsModel } = await pushStatus(config, status);
  tell({ ...status, sent: true });
  if (needsModel && current) await pushModel(config, current.id, current.bytes);
}

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  camera?.kill("SIGINT");
  // Give the video a moment to be cleared away.
  setTimeout(() => process.exit(0), 5000).unref();
  void sending.finally(() => process.exit(0));
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
// The menu bar app holds this open, so the bridge never outlives it.
if (process.env.PRINTER_APP) process.stdin.on("end", stop).resume();

/** Tells the menu bar app how it's going. */
function tell(status: Record<string, unknown>) {
  if (process.env.PRINTER_APP) console.log(`STATUS ${JSON.stringify(status)}`);
}

await mkdir(folder, { recursive: true });
await r2?.clear().catch((error) => log("Clearing old video:", error.message));
const loop = async () => {
  if (stopping) return;
  await tick().catch((error) => {
    log("Site:", error.message);
    tell({ state: "error" });
  });
  setTimeout(loop, 5000);
};
void loop();
listen(await findPrinter());
