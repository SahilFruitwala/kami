import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { getReadingWeek, readingWeekQuery } from "@/server/services/reading-week";

export const Route = createFileRoute("/api/reading-week")({
  server: {
    handlers: {
      GET: apiHandler({ query: readingWeekQuery }, ({ userId, query }) =>
        getReadingWeek(userId, query),
      ),
    },
  },
});
