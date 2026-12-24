import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { joinCodeBody, joinSharedShelf } from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/join")({
  server: {
    handlers: {
      POST: apiHandler({ body: joinCodeBody }, ({ userId, body }) => joinSharedShelf(userId, body)),
    },
  },
});
