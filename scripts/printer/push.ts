import { gzipSync } from "node:zlib";
import type { PrinterStatus } from "../../src/printer/types.ts";

export type Target = { site: string; token: string };

async function put(target: Target, path: string, body: string | Uint8Array<ArrayBuffer>) {
  const response = await fetch(new URL(path, target.site), {
    method: "PUT",
    headers: { authorization: `Bearer ${target.token}` },
    body,
    // A redirect could point this computer at something on its own network.
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

export function pushStatus(
  target: Target,
  status: PrinterStatus,
): Promise<{ needsModel: boolean }> {
  return put(target, "/api/printer", JSON.stringify(status));
}

/** Sent gzipped and served back the same way, so the site never unpacks it. */
export function pushModel(target: Target, id: string, model: Uint8Array) {
  const body = new Uint8Array(gzipSync(model));
  return put(target, `/api/printer/model?id=${encodeURIComponent(id)}`, body);
}

export function pushVideoFile(target: Target, name: string, body: Uint8Array) {
  return put(target, `/api/printer/camera/${name}`, new Uint8Array(body));
}
