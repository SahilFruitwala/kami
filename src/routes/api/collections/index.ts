import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  createCollection,
  createCollectionBody,
  listCollections,
} from "@/server/services/collections";

export const Route = createFileRoute("/api/collections/")({
  server: {
    handlers: {
      GET: apiHandler({}, ({ userId }) => listCollections(userId)),
      POST: apiHandler({ body: createCollectionBody }, ({ userId, body }) =>
        createCollection(userId, body),
      ),
    },
  },
});
