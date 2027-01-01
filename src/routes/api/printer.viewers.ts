import { createFileRoute } from "@tanstack/react-router";
import { readBody } from "../../printer/store.server";
import { checkIn, checkOut, isViewerId } from "../../printer/viewers.server";

export const Route = createFileRoute("/api/printer/viewers")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = await readBody(request, 200);
        const [id, leaving] = new TextDecoder().decode(body ?? undefined).split(" ");
        if (!isViewerId(id)) return new Response("Invalid id", { status: 400 });
        if (leaving) {
          checkOut(id);
          return new Response(null, { status: 204 });
        }
        return Response.json(checkIn(id), { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
