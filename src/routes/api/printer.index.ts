import { createFileRoute } from "@tanstack/react-router";
import {
  getSnapshot,
  isAuthorized,
  MAX_STATUS_BYTES,
  readBody,
  setStatus,
} from "../../printer/store.server";

export const Route = createFileRoute("/api/printer/")({
  server: {
    handlers: {
      GET: () =>
        Response.json(getSnapshot(), {
          headers: { "cache-control": "public, max-age=0, s-maxage=3" },
        }),
      PUT: async ({ request }) => {
        if (!isAuthorized(request)) return new Response("Unauthorized", { status: 401 });
        const body = await readBody(request, MAX_STATUS_BYTES);
        if (!body) return new Response("Too large", { status: 413 });
        let input: unknown;
        try {
          input = JSON.parse(new TextDecoder().decode(body));
        } catch {
          return new Response("Invalid JSON", { status: 400 });
        }
        const result = setStatus(input);
        return result ? Response.json(result) : new Response("Invalid status", { status: 400 });
      },
    },
  },
});
