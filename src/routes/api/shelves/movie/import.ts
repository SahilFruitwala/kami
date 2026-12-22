import { createFileRoute } from "@tanstack/react-router";
import { apiHandler } from "@/server/http";
import { importMovies, importMoviesBody } from "@/server/services/shelves-write";

export const Route = createFileRoute("/api/shelves/movie/import")({
  server: {
    handlers: {
      // Bulk-add films parsed from a Letterboxd export (TMDB lookups are rate-limited in the service).
      POST: apiHandler({ body: importMoviesBody }, ({ userId, body }) =>
        importMovies(userId, body),
      ),
    },
  },
});
