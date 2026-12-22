import { http } from "./client";
import type { CountryWatch, LookupResult, LookupStatus, PlaceResult } from "./types";

/** Third-party metadata lookups (TMDB, Open Library, link previews: cached server-side; Google Places: never cached). */
export const lookupApi = {
  tmdb: (query: string, kind: "movie" | "tv") =>
    http.get<LookupResult[]>("/api/lookup/tmdb", { q: query, kind }),

  books: (query: string) => http.get<LookupResult[]>("/api/lookup/books", { q: query }),

  /** Which optional providers this server has a key for. */
  status: () => http.get<LookupStatus>("/api/lookup/status"),

  /** Google Places text search; every call is billed, so only on submit. */
  places: (query: string) => http.get<PlaceResult[]>("/api/lookup/places", { q: query }),

  /** og:title / og:image preview of a pasted URL; null when nothing usable was found. */
  link: (url: string) => http.get<LookupResult | null>("/api/lookup/link", { url }),

  watchProviders: (tmdbId: string, kind: "movie" | "tv") =>
    http.get<CountryWatch[]>("/api/lookup/watch-providers", { tmdbId, kind }),

  /** Where-to-watch for many titles at once, keyed by TMDB id. */
  watchProvidersBatch: (tmdbIds: string[], kind: "movie" | "tv") =>
    http.post<Record<string, CountryWatch[]>>("/api/lookup/watch-providers-batch", {
      tmdbIds,
      kind,
    }),
};
