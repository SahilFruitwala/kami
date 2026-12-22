import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { getReviewPack } from "@/server/services/compass-review";

export const Route = createFileRoute("/api/compass/review-pack")({
  server: {
    handlers: {
      // Season lengths come from TMDB (cached) — counts as a lookup.
      GET: apiHandler({ rateLimit: "lookup" }, ({ userId }) => getReviewPack(userId)),
    },
  },
});
