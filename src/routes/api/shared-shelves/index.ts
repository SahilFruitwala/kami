import { createFileRoute } from "@tanstack/react-router";
import { apiHandler, json } from "@/server/http";
import {
  createSharedShelf,
  createSharedShelfBody,
  listSharedShelves,
} from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/")({
  server: {
    handlers: {
      GET: apiHandler({}, ({ userId }) => listSharedShelves(userId)),
      POST: apiHandler({ body: createSharedShelfBody }, async ({ userId, body }) =>
        json(await createSharedShelf(userId, body), { status: 201 }),
      ),
    },
  },
});
