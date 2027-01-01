import { createFileRoute } from "@tanstack/react-router";
import {
  getVideoFile,
  isAuthorized,
  isVideoFile,
  MAX_SEGMENT_BYTES,
  readBody,
  setVideoFile,
} from "../../printer/store.server";

export const Route = createFileRoute("/api/printer/camera/$file")({
  server: {
    handlers: {
      GET: ({ params }) => {
        const body = getVideoFile(params.file);
        if (!body) {
          return new Response("Not found", {
            status: 404,
            headers: { "cache-control": "no-store" },
          });
        }
        const isPlaylist = params.file.endsWith(".m3u8");
        return new Response(body, {
          headers: {
            "content-type": isPlaylist ? "application/vnd.apple.mpegurl" : "video/mp2t",
            "cache-control": isPlaylist ? "no-store" : "public, max-age=60",
          },
        });
      },
      PUT: async ({ params, request }) => {
        if (!isAuthorized(request)) return new Response("Unauthorized", { status: 401 });
        if (!isVideoFile(params.file)) return new Response("Invalid name", { status: 400 });
        const body = await readBody(request, MAX_SEGMENT_BYTES);
        if (!body) return new Response("Too large", { status: 413 });
        setVideoFile(params.file, body);
        return Response.json({ ok: true });
      },
    },
  },
});
