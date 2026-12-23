import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  revokeJoinCode,
  rotateJoinCode,
  sharedShelfParams,
} from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/$id/code")({
  server: {
    handlers: {
      POST: apiHandler({ params: sharedShelfParams }, ({ userId, params }) =>
        rotateJoinCode(userId, params.id),
      ),
      DELETE: apiHandler({ params: sharedShelfParams }, ({ userId, params }) =>
        revokeJoinCode(userId, params.id),
      ),
    },
  },
});
