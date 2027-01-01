import { AwsClient } from "aws4fetch";

/** A Cloudflare R2 bucket, which doesn't charge for the video people download. */
export type R2Config = {
  /** https://<account id>.r2.cloudflarestorage.com */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** The bucket's own domain, such as https://video.garand.me */
  publicUrl: string;
};

export function createR2(config: R2Config) {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: "auto",
    retries: 2,
  });
  const address = (name: string) => `${config.endpoint}/${config.bucket}/camera/${name}`;
  const send = async (name: string, init: RequestInit) => {
    const response = await client.fetch(address(name), {
      ...init,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`R2 answered ${response.status} for ${name}`);
  };

  return {
    playlistUrl: `${config.publicUrl}/camera/live.m3u8`,
    put(name: string, body: Uint8Array) {
      const playlist = name.endsWith(".m3u8");
      return send(name, {
        method: "PUT",
        body: new Uint8Array(body),
        headers: {
          "content-type": playlist ? "application/vnd.apple.mpegurl" : "video/mp2t",
          // The playlist changes every few seconds; the pieces never do. Letting
          // Cloudflare hold both means a crowd costs about the same as one viewer.
          "cache-control": playlist ? "public, max-age=2" : "public, max-age=3600, immutable",
        },
      });
    },
    remove: (name: string) => send(name, { method: "DELETE" }),
  };
}
