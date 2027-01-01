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
  const request = async (url: string, init: RequestInit, name: string) => {
    const response = await client.fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`R2 answered ${response.status} for ${name}`);
    return response;
  };
  const send = (name: string, init: RequestInit) => request(address(name), init, name);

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
          "cache-control": playlist ? "public, max-age=2" : "public, max-age=120",
        },
      });
    },
    remove: (name: string) => send(name, { method: "DELETE" }),
    /** Removes video left behind by a crash or a power cut. */
    async clear() {
      const list = `${config.endpoint}/${config.bucket}?list-type=2&prefix=camera/`;
      const xml = await (await request(list, { method: "GET" }, "the list")).text();
      const names = [...xml.matchAll(/<Key>camera\/([\w.-]+)<\/Key>/g)].map((match) => match[1]!);
      await Promise.all(names.map((name) => send(name, { method: "DELETE" })));
    },
  };
}
