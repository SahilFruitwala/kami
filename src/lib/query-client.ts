import { QueryClient } from "@tanstack/react-query";
import type { ItemStatus } from "@/lib/schema";
import type { ShelfTab } from "@/lib/shelves.ts";

/**
 * Shared React Query client. Shelves lists/lookups are the primary consumers;
 * the article library stays on zustand (optimistic writes + offline outbox).
 */
function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}

let browserClient: QueryClient | null = null;

/** One client per browser tab; fresh instance on the server for SSR. */
export function getAppQueryClient() {
  if (typeof window === "undefined") return createAppQueryClient();
  if (!browserClient) browserClient = createAppQueryClient();
  return browserClient;
}

export const queryKeys = {
  compass: {
    all: ["compass"] as const,
    /** Deliberately not under `all`: a check-in shouldn't look everything up again. */
    reviewPack: ["compass-review-pack"] as const,
  },
  readingLinks: {
    all: ["reading-links"] as const,
    source: (type: string, id: string) => [...queryKeys.readingLinks.all, type, id] as const,
    habit: (id: string) => [...queryKeys.readingLinks.all, "habit", id] as const,
    suggestions: (id: string) => [...queryKeys.readingLinks.all, "suggestions", id] as const,
  },
  /** What the last update did for linked habits; deliberately not under readingLinks, so refetching links never clears it. */
  readingLinkNotices: {
    source: (id: string) => ["reading-link-notices", id] as const,
  },
  narration: {
    all: ["narration"] as const,
    allowance: () => [...queryKeys.narration.all, "allowance"] as const,
    article: (articleId: string) => [...queryKeys.narration.all, "article", articleId] as const,
  },
  kindle: {
    all: ["kindle"] as const,
  },
  library: {
    all: ["library"] as const,
    /** The one-time library boot for a signed-in user (see useLibraryBoot). */
    boot: (userId: string) => [...queryKeys.library.all, "boot", userId] as const,
  },
  ai: {
    all: ["ai"] as const,
    status: () => [...queryKeys.ai.all, "status"] as const,
    summary: (articleId: string) => [...queryKeys.ai.all, "summary", articleId] as const,
  },
  shelves: {
    all: ["shelves"] as const,
    counts: () => [...queryKeys.shelves.all, "counts"] as const,
    /**
     * "This week" on Home. Under shelves so every shelf write refreshes its books;
     * library writes refresh it from `library-remote.ts`.
     */
    week: (userId?: string) =>
      [...queryKeys.shelves.all, "week", ...(userId ? [userId] : [])] as const,
    list: (args: { type: ShelfTab; status?: ItemStatus; query: string; limit: number }) =>
      [
        ...queryKeys.shelves.all,
        "list",
        args.type,
        args.status ?? "all",
        args.query,
        args.limit,
      ] as const,
    detail: (type: ShelfTab, id: string) => [...queryKeys.shelves.all, "detail", type, id] as const,
    seasons: (itemId: string) => [...queryKeys.shelves.all, "seasons", itemId] as const,
    /** Every season's episode list for one show (invalidation prefix). */
    episodesAll: (itemId: string) => [...queryKeys.shelves.all, "episodes", itemId] as const,
    episodes: (itemId: string, season: number) =>
      [...queryKeys.shelves.all, "episodes", itemId, season] as const,
    /** Every shared shelf you belong to. */
    shared: () => [...queryKeys.shelves.all, "shared"] as const,
    sharedShelf: (id: string) => [...queryKeys.shelves.all, "shared-shelf", id] as const,
    sharedItems: (id: string, args: { status?: ItemStatus; query: string; limit: number }) =>
      [
        ...queryKeys.shelves.sharedShelf(id),
        "items",
        args.status ?? "all",
        args.query,
        args.limit,
      ] as const,
    sharedActivity: (id: string, limit: number) =>
      [...queryKeys.shelves.sharedShelf(id), "activity", limit] as const,
    invite: (code: string) => [...queryKeys.shelves.all, "invite", code] as const,
    pageCount: (bookId: string) => [...queryKeys.shelves.all, "page-count", bookId] as const,
  },
  lookup: {
    all: ["lookup"] as const,
    tmdb: (kind: "movie" | "tv", query: string) =>
      [...queryKeys.lookup.all, "tmdb", kind, query] as const,
    books: (query: string) => [...queryKeys.lookup.all, "books", query] as const,
    status: () => [...queryKeys.lookup.all, "status"] as const,
    places: (query: string) => [...queryKeys.lookup.all, "places", query] as const,
    link: (url: string) => [...queryKeys.lookup.all, "link", url] as const,
    watchProviders: (kind: "movie" | "tv", tmdbId: string) =>
      [...queryKeys.lookup.all, "watch-providers", kind, tmdbId] as const,
    watchProvidersBatch: (kind: "movie" | "tv", tmdbIds: string[]) =>
      [...queryKeys.lookup.all, "watch-providers-batch", kind, tmdbIds.join(",")] as const,
  },
} as const;

/** Everything under these belongs to one person: shelves, Compass, the links between them, Kindle settings. */
const PERSONAL_QUERIES = [
  queryKeys.shelves.all,
  queryKeys.compass.all,
  queryKeys.compass.reviewPack,
  queryKeys.readingLinks.all,
  ["reading-link-notices"],
  ["book-overview"],
  queryKeys.kindle.all,
] as const;

/**
 * Forget one person's shelves and Compass, so the next one to use this browser
 * never sees them. Queries on screen start again from nothing.
 */
export function forgetPersonalQueries(client: QueryClient) {
  for (const queryKey of PERSONAL_QUERIES) {
    client.removeQueries({ queryKey, type: "inactive" });
    void client.resetQueries({ queryKey });
  }
}

/** Invalidate every shelves list/count after an add (⌘K or Add dialog). */
export function invalidateShelves(client: QueryClient) {
  return client.invalidateQueries({ queryKey: queryKeys.shelves.all });
}
