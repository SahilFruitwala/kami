import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  collectionItemParams,
  moveInCollection,
  moveInCollectionBody,
  removeFromCollection,
} from "@/server/services/collections";

export const Route = createFileRoute("/api/collections/$id/items/$articleId")({
  server: {
    handlers: {
      PATCH: apiHandler(
        { params: collectionItemParams, body: moveInCollectionBody },
        ({ userId, params, body }) => moveInCollection(userId, params.id, params.articleId, body),
      ),
      DELETE: apiHandler({ params: collectionItemParams }, ({ userId, params }) =>
        removeFromCollection(userId, params.id, params.articleId),
      ),
    },
  },
});
