import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { importLinks, importLinksBody } from "@/server/services/library-import";

export const Route = createFileRoute("/api/library/import-links")({
  server: {
    handlers: {
      // Rate limiting is per row inside the service (cost = rows; dry runs cost a tenth).
      POST: apiHandler({ body: importLinksBody }, ({ userId, body }) => importLinks(userId, body)),
    },
  },
});
