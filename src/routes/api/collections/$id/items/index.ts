import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  addToCollection,
  addToCollectionBody,
  collectionParams,
} from "@/server/services/collections";

export const Route = createFileRoute("/api/collections/$id/items/")({
  server: {
    handlers: {
      POST: apiHandler(
        { params: collectionParams, body: addToCollectionBody },
        ({ userId, params, body }) => addToCollection(userId, params.id, body),
      ),
    },
  },
});
