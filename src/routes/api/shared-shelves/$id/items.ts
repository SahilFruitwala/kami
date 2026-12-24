import { createFileRoute } from "@tanstack/react-router";
import { apiHandler, json } from "@/server/http";
import {
  addSharedItem,
  listSharedItems,
  sharedItemFields,
  sharedItemsQuery,
  sharedShelfParams,
} from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/$id/items")({
  server: {
    handlers: {
      GET: apiHandler(
        { params: sharedShelfParams, query: sharedItemsQuery },
        ({ userId, params, query }) => listSharedItems(userId, params.id, query),
      ),
      POST: apiHandler(
        { params: sharedShelfParams, body: sharedItemFields },
        async ({ userId, params, body }) =>
          json(await addSharedItem(userId, params.id, body), { status: 201 }),
      ),
    },
  },
});
