import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { leaveSharedShelf, sharedShelfParams } from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/$id/leave")({
  server: {
    handlers: {
      POST: apiHandler({ params: sharedShelfParams }, ({ userId, params }) =>
        leaveSharedShelf(userId, params.id),
      ),
    },
  },
});
