import { createHash, timingSafeEqual } from "node:crypto";
import { PRINTER_STATES, type PrinterSnapshot, type PrinterStatus } from "./types";

// Kept in memory: the bridge reports every few seconds and re-sends the model
// whenever the site says it's missing, so a restart heals itself. This relies
// on the site running as a single instance.
let status: PrinterStatus | null = null;
let updatedAt = 0;
let model: { id: string; gzip: Uint8Array<ArrayBuffer> } | null = null;

const STALE_AFTER = 60_000;
export const MAX_STATUS_BYTES = 4_000;
export const MAX_MODEL_BYTES = 12_000_000;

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

function parseStatus(input: unknown): PrinterStatus | null {
  if (typeof input !== "object" || input === null) return null;
  const raw = input as Record<string, unknown>;
  const state = PRINTER_STATES.find((value) => value === raw.state);
  if (!state) return null;

  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const text = (value: unknown) =>
    typeof value === "string" && value ? value.slice(0, 120) : null;
  const channel = text(raw.youtubeChannel);

  return {
    state,
    name: text(raw.name),
    percent: number(raw.percent),
    minutesLeft: number(raw.minutesLeft),
    layer: number(raw.layer),
    totalLayers: number(raw.totalLayers),
    nozzle: number(raw.nozzle),
    bed: number(raw.bed),
    chamber: number(raw.chamber),
    modelId: text(raw.modelId),
    streaming: raw.streaming === true,
    youtubeChannel: channel && /^UC[\w-]{22}$/.test(channel) ? channel : null,
  };
}
