import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { placeSearchQuery, searchPlaces } from "@/server/services/lookup";

export const Route = createFileRoute("/api/lookup/places")({
  server: {
    handlers: {
      GET: apiHandler({ query: placeSearchQuery, rateLimit: "places" }, ({ query }) =>
        searchPlaces(query),
      ),
    },
  },
});
