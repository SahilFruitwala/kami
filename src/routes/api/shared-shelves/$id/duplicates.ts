import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  findSharedDuplicates,
  sharedDuplicatesQuery,
  sharedShelfParams,
} from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/$id/duplicates")({
  server: {
    handlers: {
      GET: apiHandler(
        { params: sharedShelfParams, query: sharedDuplicatesQuery },
        ({ userId, params, query }) => findSharedDuplicates(userId, params.id, query),
      ),
    },
  },
});
