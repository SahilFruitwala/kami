import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { joinCodeBody, previewInvite } from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/preview")({
  server: {
    handlers: {
      // A POST so the code stays out of addresses and logs.
      POST: apiHandler({ body: joinCodeBody }, ({ userId, body }) => previewInvite(userId, body)),
    },
  },
});
