/**
 * Connects to the printer and makes sure it's the same one every time.
 *
 * The printer's certificate isn't signed by a public authority, so the one seen
 * on the first connection is saved and everything after has to match it. That
 * first look happens before the access code is ever sent.
 */
import { X509Certificate } from "node:crypto";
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

/**
 * ffmpeg can't check for one exact certificate, so it connects to this local
 * port instead and the connection to the printer is made, and checked, here.
 */
export function openRelay(
  host: string,
  port: number,
  certificate: X509Certificate,
  onError: (error: Error) => void,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer((local) => {
      const printer = connect({ host, port, ...pinnedTo(certificate) });
      // The printer only answers requests that name its own secure address. Just
      // the first line changes: the login is signed with the address it was made for.
      local.on("data", (data) => {
        const text = data.toString("latin1");
        const fixed = text.replace(
          /^([A-Z_]+) rtsp:\/\/127\.0\.0\.1:\d+\//,
          `$1 rtsps://${host}:${port}/`,
        );
        printer.write(Buffer.from(fixed, "latin1"));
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
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") resolve(address.port);
      else reject(new Error("No local port"));
    });
  });
}
