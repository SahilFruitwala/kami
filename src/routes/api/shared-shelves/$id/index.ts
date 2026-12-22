import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  deleteSharedShelf,
  getSharedShelf,
  renameSharedShelf,
  renameSharedShelfBody,
  sharedShelfParams,
} from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/$id/")({
  server: {
    handlers: {
      GET: apiHandler({ params: sharedShelfParams }, ({ userId, params }) =>
        getSharedShelf(userId, params.id),
      ),
      PATCH: apiHandler(
        { params: sharedShelfParams, body: renameSharedShelfBody },
        ({ userId, params, body }) => renameSharedShelf(userId, params.id, body),
      ),
      DELETE: apiHandler({ params: sharedShelfParams }, ({ userId, params }) =>
        deleteSharedShelf(userId, params.id),
      ),
    },
  },
});
