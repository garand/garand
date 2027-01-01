import { createFileRoute } from "@tanstack/react-router";
import {
  getModel,
  isAuthorized,
  MAX_MODEL_BYTES,
  readBody,
  setModel,
} from "../../printer/store.server";

export const Route = createFileRoute("/api/printer/model")({
  server: {
    handlers: {
      // Sent as a gzip file, not with content-encoding, so nothing in between
      // re-compresses it. The page unpacks it.
      GET: ({ request }) => {
        const gzip = getModel(new URL(request.url).searchParams.get("id"));
        if (!gzip) {
          return new Response("Not found", {
            status: 404,
            headers: { "cache-control": "no-store" },
          });
        }
        return new Response(gzip, {
          headers: {
            "content-type": "application/gzip",
            "cache-control": "public, max-age=86400",
          },
        });
      },
      PUT: async ({ request }) => {
        if (!isAuthorized(request)) return new Response("Unauthorized", { status: 401 });
        const id = new URL(request.url).searchParams.get("id");
        if (!id) return new Response("Missing id", { status: 400 });
        const body = await readBody(request, MAX_MODEL_BYTES);
        if (!body) return new Response("Too large", { status: 413 });
        setModel(id, body);
        return Response.json({ ok: true });
      },
    },
  },
});
