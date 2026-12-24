import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import {
  listShelfActivity,
  sharedShelfParams,
  shelfActivityQuery,
} from "@/server/services/shared-shelves";

export const Route = createFileRoute("/api/shared-shelves/$id/activity")({
  server: {
    handlers: {
      GET: apiHandler(
        { params: sharedShelfParams, query: shelfActivityQuery },
        ({ userId, params, query }) => listShelfActivity(userId, params.id, query),
      ),
    },
  },
});
