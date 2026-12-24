import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  collectionParams,
  deleteCollection,
  patchCollection,
  patchCollectionBody,
} from "@/server/services/collections";

export const Route = createFileRoute("/api/collections/$id/")({
  server: {
    handlers: {
      PATCH: apiHandler(
        { params: collectionParams, body: patchCollectionBody },
        ({ userId, params, body }) => patchCollection(userId, params.id, body),
      ),
      DELETE: apiHandler({ params: collectionParams }, ({ userId, params }) =>
        deleteCollection(userId, params.id),
      ),
    },
  },
});
