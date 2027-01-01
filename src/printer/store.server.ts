import { createHash, timingSafeEqual } from "node:crypto";
import { type Camera, PRINTER_STATES, type PrinterSnapshot, type PrinterStatus } from "./types";

// Kept in memory: the bridge reports every few seconds and re-sends the model
// whenever the site says it's missing, so a restart heals itself. This relies
// on the site running as a single instance.
let status: PrinterStatus | null = null;
let updatedAt = 0;
let model: { id: string; gzip: Uint8Array<ArrayBuffer> } | null = null;

const STALE_AFTER = 60_000;
export const MAX_STATUS_BYTES = 16_000;
export const MAX_MODEL_BYTES = 12_000_000;

export const MAX_SEGMENT_BYTES = 8_000_000;

// The last few seconds of video, as an HLS playlist and its segments.
const PLAYLIST = "live.m3u8";
const MAX_SEGMENTS = 12;
const PLAYLIST_STALE_AFTER = 20_000;
let playlist: { body: Uint8Array<ArrayBuffer>; at: number } | null = null;
const segments = new Map<string, Uint8Array<ArrayBuffer>>();

export function isVideoFile(name: string) {
  return name === PLAYLIST || /^\d{1,20}\.ts$/.test(name);
}

export function setVideoFile(name: string, body: Uint8Array<ArrayBuffer>) {
  if (name === PLAYLIST) {
    playlist = { body, at: Date.now() };
    return;
  }
  segments.set(name, body);
  // A Map keeps insertion order, so the first key is the oldest.
  while (segments.size > MAX_SEGMENTS) segments.delete(segments.keys().next().value!);
}

export function getVideoFile(name: string) {
  if (name !== PLAYLIST) return segments.get(name) ?? null;
  return playlist && Date.now() - playlist.at < PLAYLIST_STALE_AFTER ? playlist.body : null;
}

export function isAuthorized(request: Request) {
  const token = process.env.PRINTER_TOKEN;
  if (!token) return false;
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${token}`));
}

/** Reads a body, giving up as soon as it goes over the limit. */
export async function readBody(request: Request, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export function getSnapshot(): PrinterSnapshot {
  return { online: status !== null && Date.now() - updatedAt < STALE_AFTER, status };
}

export function setStatus(input: unknown) {
  const next = parseStatus(input);
  if (!next) return null;
  status = next;
  updatedAt = Date.now();
  return { needsModel: next.modelId !== null && next.modelId !== model?.id };
}

export function getModel(id: string | null) {
  return model && model.id === id ? model.gzip : null;
}

export function setModel(id: string, gzip: Uint8Array<ArrayBuffer>) {
  model = { id, gzip };
}

const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const text = (value: unknown) => (typeof value === "string" && value ? value.slice(0, 120) : null);
const list = (value: unknown) =>
  (Array.isArray(value) ? value.slice(0, 32) : []).filter(
    (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
  );

// These end up in the player's address, so only real channel names get through.
function parseCamera(input: unknown): Camera | null {
  const [camera] = list([input]);
  if (camera?.service === "hls") {
    const url = text(camera.url);
    return url && /^(https:\/\/[\w.-]+)?\/[\w./-]+\.m3u8$/.test(url)
      ? { service: "hls", url }
      : null;
  }
  const channel = text(camera?.channel);
  if (!channel) return null;
  if (camera!.service === "twitch" && /^\w{3,25}$/.test(channel)) {
    return { service: "twitch", channel };
  }
  if (camera!.service === "youtube" && /^UC[\w-]{22}$/.test(channel)) {
    return { service: "youtube", channel };
  }
  return null;
}

function parseStatus(input: unknown): PrinterStatus | null {
  if (typeof input !== "object" || input === null) return null;
  const raw = input as Record<string, unknown>;
  const state = PRINTER_STATES.find((value) => value === raw.state);
  if (!state) return null;

  return {
    state,
    name: text(raw.name),
    percent: number(raw.percent),
    minutesLeft: number(raw.minutesLeft),
    layer: number(raw.layer),
    totalLayers: number(raw.totalLayers),
    nozzle: number(raw.nozzle),
    nozzleTarget: number(raw.nozzleTarget),
    bed: number(raw.bed),
    bedTarget: number(raw.bedTarget),
    chamber: number(raw.chamber),
    modelId: text(raw.modelId),
    speed: number(raw.speed),
    fan: number(raw.fan),
    filaments: list(raw.filaments).map((item) => ({
      unit: text(item.unit) ?? "",
      material: text(item.material) ?? "Unknown",
      color: /^#[0-9a-f]{6}$/i.test(String(item.color)) ? String(item.color) : "#9ca3af",
      remaining: number(item.remaining),
      active: item.active === true,
    })),
    units: list(raw.units).map((item) => ({
      name: text(item.name) ?? "",
      humidity: number(item.humidity),
      dryingMinutesLeft: number(item.dryingMinutesLeft),
    })),
    camera: parseCamera(raw.camera),
  };
}
