/**
 * Connects to the printer and makes sure it's the same one every time.
 *
 * The printer's certificate isn't signed by a public authority, so the one seen
 * on the first connection is saved and everything after has to match it. That
 * first look happens before the access code is ever sent.
 */
import { randomBytes, X509Certificate } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { connect, type ConnectionOptions } from "node:tls";

function fetchCertificate(host: string, port: number): Promise<X509Certificate> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port, rejectUnauthorized: false, timeout: 10_000 }, () => {
      const certificate = socket.getPeerX509Certificate();
      socket.destroy();
      if (certificate) resolve(certificate);
      else reject(new Error("The printer sent no certificate"));
    });
    socket.on("error", reject);
    socket.on("timeout", () => socket.destroy(new Error("The printer didn’t answer")));
  });
}

export async function trustedCertificate(folder: string, host: string, port: number) {
  const file = join(folder, `printer-${port}.pem`);
  const saved = await readFile(file, "utf8").catch(() => null);
  if (saved) return new X509Certificate(saved);
  const certificate = await fetchCertificate(host, port);
  await writeFile(file, certificate.toString(), { mode: 0o600 });
  return certificate;
}

/** TLS settings that accept this exact certificate and nothing else. */
export function pinnedTo(certificate: X509Certificate) {
  return {
    ca: certificate.toString(),
    allowPartialTrustChain: true,
    rejectUnauthorized: true,
    checkServerIdentity: (_host: string, peer: { fingerprint256: string }) =>
      peer.fingerprint256 === certificate.fingerprint256
        ? undefined
        : new Error("This isn’t the printer that was set up"),
  } satisfies ConnectionOptions;
}

export type Relay = { url: string; close: () => void };

/**
 * ffmpeg can't check for one exact certificate, so it connects to this local
 * port instead and the connection to the printer is made, and checked, here.
 * A connection has to start with the relay's own random path, so nothing else
 * on this computer can reach the printer through it.
 */
export function openRelay(
  host: string,
  port: number,
  certificate: X509Certificate,
  login: string,
  onError: (error: Error) => void,
): Promise<Relay> {
  const key = randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    const server = createServer((local) => {
      const printer = connect({ host, port, ...pinnedTo(certificate) });
      let waiting: Buffer = Buffer.alloc(0);
      let trusted = false;
      local.on("data", (data) => {
        waiting = Buffer.concat([waiting, data as Buffer]);
        while (waiting.length > 0) {
          const size = messageSize(waiting);
          if (size === null) {
            if (waiting.length > 100_000) local.destroy();
            return;
          }
          const message = waiting.subarray(0, size);
          waiting = waiting.subarray(size);
          if (message[0] === DOLLAR) {
            printer.write(message);
            continue;
          }
          // The printer only answers requests that name its own secure address. Just
          // the first line changes: the login is signed with the address it was made for.
          const text = message.toString("latin1");
          const request = /^([A-Z_]+) rtsp:\/\/127\.0\.0\.1:\d+\/(\w+)\//.exec(text);
          // Later requests use the address the printer answers with, without the path.
          trusted ||= request?.[2] === key;
          if (!trusted) {
            local.destroy();
            return;
          }
          const fixed =
            request?.[2] === key
              ? `${request[1]} rtsps://${host}:${port}/${text.slice(request[0].length)}`
              : text;
          printer.write(Buffer.from(fixed, "latin1"));
        }
      });
      printer.pipe(local);
      printer.on("error", (error) => {
        onError(error);
        local.destroy();
      });
      printer.on("close", () => local.destroy());
      local.on("error", () => printer.destroy());
      local.on("close", () => printer.destroy());
    });
    server.maxConnections = 1;
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address !== "object") return reject(new Error("No local port"));
      resolve({
        url: `rtsp://${login}@127.0.0.1:${address.port}/${key}/streaming/live/1`,
        close: () => server.close(),
      });
    });
  });
}

const DOLLAR = 0x24;

/** The length of the first RTSP request or binary packet, or null if it isn't all here yet. */
function messageSize(data: Buffer) {
  if (data[0] === DOLLAR) {
    if (data.length < 4) return null;
    const size = 4 + data.readUInt16BE(2);
    return data.length >= size ? size : null;
  }
  const end = data.indexOf("\r\n\r\n");
  if (end === -1) return null;
  const body = /^content-length: *(\d+)/im.exec(data.toString("latin1", 0, end))?.[1];
  const size = end + 4 + Number(body ?? 0);
  return data.length >= size ? size : null;
}
