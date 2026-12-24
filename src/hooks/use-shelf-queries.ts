import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lookupApi } from "@/lib/api/lookup";
import { sharedShelvesApi } from "@/lib/api/shared-shelves";
import {
  shelvesApi,
  type BookEdit,
  type BookProgress,
  type NewShelfItem,
  type PlaceEdit,
  type ShelfType,
} from "@/lib/api/shelves";
import type { ItemStatus } from "@/lib/schema";
import type { PlaceTab, ShelfTab } from "@/lib/shelves";
import { announceLinks } from "@/hooks/use-reading-links.ts";
import { invalidateShelves, queryKeys } from "@/lib/query-client";
import { toastError } from "@/lib/errors";
import type { BookCsvSource, GoodreadsBook } from "@/lib/goodreads";
import type { ImportMovie } from "@/lib/import/types";

export function useShelfCounts() {
  return useQuery({
    queryKey: queryKeys.shelves.counts(),
    queryFn: () => shelvesApi.counts(),
  });
}

export const SHELF_PAGE_SIZE = 12;

/**
 * Options for anything on a shared shelf: other people change it, so it is
 * fetched again on focus and every half minute (only while the page is showing).
 */
export const LIVE = { staleTime: 5_000, refetchOnWindowFocus: true, refetchInterval: 30_000 };

/** A page of your own shelf, or with `shelfId` of a shared one. */
export function useShelfItems(args: {
  type: ShelfTab;
  shelfId?: string;
  status?: ItemStatus;
  query: string;
  limit?: number;
}) {
  const limit = args.limit ?? SHELF_PAGE_SIZE;
  const { type, shelfId, status, query } = args;
  return useQuery({
    ...(shelfId ? LIVE : {}),
    queryKey: shelfId
      ? queryKeys.shelves.sharedItems(shelfId, { status, query, limit })
      : queryKeys.shelves.list({ type, status, query, limit }),
    queryFn: () =>
      shelfId
        ? sharedShelvesApi.items(shelfId, { status, query, limit })
        : shelvesApi.list(type, { status, query, limit, offset: 0 }),
    placeholderData: (prev) => prev,
  });
}

export function useShelfDetail(type: ShelfTab, id: string | null) {
  return useQuery({
    queryKey: queryKeys.shelves.detail(type, id ?? ""),
    queryFn: () => shelvesApi.get(type, id!),
    enabled: Boolean(id),
    // `LIVE` once it turns out to be on a shared shelf.
    staleTime: (q) => (q.state.data?.shelf ? LIVE.staleTime : 30_000),
    refetchOnWindowFocus: (q) => Boolean(q.state.data?.shelf),
    refetchInterval: (q) => (q.state.data?.shelf ? LIVE.refetchInterval : false),
  });
}

/**
 * Third-party lookups are now cached server-side (Upstash, hours–days), so
 * the client can hold them longer too: repeat hovers / reopens never hit
 * the network within a session.
 */
const LOOKUP_STALE_TIME = 10 * 60_000;
const LOOKUP_GC_TIME = 30 * 60_000;

export function useTmdbSearch(kind: "movie" | "tv", query: string, enabled: boolean) {
  const q = query.trim();
  return useQuery({
    queryKey: queryKeys.lookup.tmdb(kind, q),
    queryFn: () => lookupApi.tmdb(q, kind),
    enabled: enabled && q.length >= 2,
    staleTime: LOOKUP_STALE_TIME,
    gcTime: LOOKUP_GC_TIME,
  });
}

export function useBookSearch(query: string, enabled: boolean) {
  const q = query.trim();
  return useQuery({
    queryKey: queryKeys.lookup.books(q),
    queryFn: () => lookupApi.books(q),
    enabled: enabled && q.length >= 2,
    staleTime: LOOKUP_STALE_TIME,
    gcTime: LOOKUP_GC_TIME,
  });
}

/**
 * Whether the server can search Google Places. While unknown, `checking`;
 * on any failure the answer is no, and places are typed in by hand.
 */
export function usePlaceSearchAvailable(enabled: boolean) {
  const query = useQuery({
    queryKey: queryKeys.lookup.status(),
    queryFn: () => lookupApi.status(),
    enabled,
    staleTime: 30 * 60_000,
    retry: false,
  });
  return { available: query.data?.places ?? false, checking: query.isLoading };
}

/**
 * Google Places search for a submitted query. Each request is billed, so no
 * retry; results are dropped once off screen because Google's terms don't
 * allow keeping them.
 */
export function usePlaceSearch(query: string, enabled: boolean) {
  const q = query.trim();
  return useQuery({
    queryKey: queryKeys.lookup.places(q),
    queryFn: () => lookupApi.places(q),
    enabled: enabled && q.length >= 2,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

const linkPreviewQuery = (href: string) => ({
  queryKey: queryKeys.lookup.link(href),
  queryFn: () => lookupApi.link(href),
  staleTime: LOOKUP_STALE_TIME,
  gcTime: LOOKUP_GC_TIME,
});

export function useLinkPreview(url: string, enabled: boolean) {
  const href = url.trim();
  return useQuery({ ...linkPreviewQuery(href), enabled: enabled && href.length >= 4 });
}

/** Imperative link preview (on a button press), sharing `useLinkPreview`'s cache. */
export function useFetchLinkPreview() {
  const client = useQueryClient();
  return (url: string) => client.fetchQuery(linkPreviewQuery(url.trim()));
}

export function useAddShelfItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      type,
      shelfId,
      ...input
    }: NewShelfItem & { type: ShelfType; shelfId?: string }) =>
      shelfId ? sharedShelvesApi.add(shelfId, input) : shelvesApi.add(type, input),
    onSuccess: () => invalidateShelves(client),
  });
}

export function useFindShelfDuplicates() {
  return useMutation({
    mutationFn: (data: { type: ShelfTab; shelfId?: string; title: string; tmdbId?: string }) =>
      data.shelfId
        ? sharedShelvesApi.duplicates(data.shelfId, data.title, data.tmdbId)
        : shelvesApi.duplicates(data.type, data.title, data.tmdbId),
  });
}

export function useSetShelfItemStatus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: { type: ShelfTab; id: string; status: ItemStatus }) =>
      shelvesApi.setStatus(data.type, data.id, data.status),
    onSuccess: (res, vars) => {
      // Finishing something can complete a linked milestone, and a movie can tick a habit.
      if (vars.type === "book" || vars.type === "movie" || vars.type === "tv")
        announceLinks(client, vars.id, res.links);
      return invalidateShelves(client);
    },
  });
}

export function useDeleteShelfItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: { type: ShelfTab; id: string }) => shelvesApi.remove(data.type, data.id),
    onSuccess: () => {
      // Its links went with it, so habits stop listing it.
      void client.invalidateQueries({ queryKey: queryKeys.readingLinks.all });
      return invalidateShelves(client);
    },
  });
}

/** `shared`: the series is on a shared shelf, so others tick it too. */
export function useShowSeasons(itemId: string | null, shared = false) {
  return useQuery({
    queryKey: queryKeys.shelves.seasons(itemId ?? ""),
    queryFn: () => shelvesApi.tv.seasons(itemId!),
    enabled: Boolean(itemId),
    staleTime: 60 * 60_000,
    ...(shared ? LIVE : {}),
  });
}

const seasonEpisodesQuery = (itemId: string, season: number, shared = false) => ({
  queryKey: queryKeys.shelves.episodes(itemId, season),
  queryFn: () => shelvesApi.tv.episodes(itemId, season),
  staleTime: shared ? LIVE.staleTime : 60 * 60_000,
});

export function useSeasonEpisodes(itemId: string | null, season: number | null, shared = false) {
  return useQuery({
    ...(shared ? LIVE : {}),
    ...seasonEpisodesQuery(itemId ?? "", season ?? -1, shared),
    enabled: Boolean(itemId) && season != null,
  });
}

/** Imperative season episode list, sharing `useSeasonEpisodes`' cache. */
export function useFetchSeasonEpisodes() {
  const client = useQueryClient();
  return (itemId: string, season: number) => client.fetchQuery(seasonEpisodesQuery(itemId, season));
}

export function useToggleEpisode(itemId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: { season: number; number: number; watched: boolean }) =>
      shelvesApi.tv.toggleEpisode(itemId, data.season, data.number, data.watched),
    onError: (e) => toastError(e, "Couldn't update episodes."),
    onSuccess: (res) => {
      announceLinks(client, itemId, res.links);
      void invalidateShelves(client);
      void client.invalidateQueries({ queryKey: queryKeys.shelves.seasons(itemId) });
      void client.invalidateQueries({
        queryKey: queryKeys.shelves.episodesAll(itemId),
      });
    },
  });
}

export function useSetSeasonWatched(itemId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: { season: number; numbers: number[]; watched: boolean }) =>
      shelvesApi.tv.setSeasonWatched(itemId, data.season, data.numbers, data.watched),
    onError: (e) => toastError(e, "Couldn't update episodes."),
    onSuccess: (res) => {
      announceLinks(client, itemId, res.links);
      void invalidateShelves(client);
      void client.invalidateQueries({ queryKey: queryKeys.shelves.seasons(itemId) });
      void client.invalidateQueries({
        queryKey: queryKeys.shelves.episodesAll(itemId),
      });
    },
  });
}

export function useSetShowWatched() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: { itemId: string; watched: boolean }) =>
      shelvesApi.tv.setWatched(data.itemId, data.watched),
    onSuccess: (res, vars) => {
      announceLinks(client, vars.itemId, res.links);
      void invalidateShelves(client);
      void client.invalidateQueries({ queryKey: queryKeys.shelves.seasons(vars.itemId) });
      void client.invalidateQueries({
        queryKey: queryKeys.shelves.episodesAll(vars.itemId),
      });
    },
  });
}

export function useSetBookProgress() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...progress }: BookProgress & { id: string }) =>
      shelvesApi.books.setProgress(id, progress),
    onSuccess: () => invalidateShelves(client),
  });
}

/**
 * One-time Open Library lookup for a book with no page count. A hit is saved
 * server-side, then shelves refetch so the progress form picks it up.
 */
export function useBookPageCountLookup(id: string, enabled: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: queryKeys.shelves.pageCount(id),
    queryFn: async () => {
      const res = await shelvesApi.books.fillPageCount(id);
      if (res.pageCount) await invalidateShelves(client);
      return res;
    },
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/** Edit a book's title, author, year, synopsis and page count. */
export function useUpdateBook() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: { id: string; fields: BookEdit }) =>
      shelvesApi.books.update(data.id, data.fields),
    onSuccess: () => invalidateShelves(client),
  });
}

/** Edit a place's or restaurant's record. */
export function useUpdatePlace() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: { type: PlaceTab; id: string; fields: PlaceEdit }) =>
      shelvesApi.places.update(data.type, data.id, data.fields),
    onSuccess: () => invalidateShelves(client),
  });
}

/**
 * Lazy synopsis for a book that has none: Open Library is asked once, the
 * answer is saved server-side, then shelves refetch to show it.
 */
export function useBookOverviewLookup(id: string, enabled: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["book-overview", id],
    queryFn: async () => {
      const res = await shelvesApi.books.fillOverview(id);
      if (res.overview) await invalidateShelves(client);
      return res;
    },
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/** Where a title streams / rents, per country (TMDB via the server). */
export function useWatchProviders(kind: "movie" | "tv", tmdbId: string) {
  return useQuery({
    queryKey: queryKeys.lookup.watchProviders(kind, tmdbId),
    queryFn: () => lookupApi.watchProviders(tmdbId, kind),
    staleTime: 12 * 60 * 60_000,
  });
}

/** Where-to-watch for a whole shelf page, for filtering by service. */
export function useWatchProvidersBatch(kind: "movie" | "tv", tmdbIds: string[], enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.lookup.watchProvidersBatch(kind, tmdbIds),
    queryFn: () => lookupApi.watchProvidersBatch(tmdbIds, kind),
    enabled: enabled && tmdbIds.length > 0,
    staleTime: 12 * 60 * 60_000,
    placeholderData: keepPreviousData,
  });
}

/** Bulk-add books parsed from a Goodreads / StoryGraph export. */
export function useImportBooks() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { source: BookCsvSource; books: GoodreadsBook[] }) =>
      shelvesApi.books.importBooks(args.source, args.books),
    onSuccess: () => void invalidateShelves(client),
  });
}

/** Bulk-add films parsed from a Letterboxd export (or, with `dryRun`, count what would land). */
export function useImportMovies() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { movies: ImportMovie[]; dryRun?: boolean }) =>
      shelvesApi.movies.importMovies(args.movies, { dryRun: args.dryRun }),
    onSuccess: (_result, args) => {
      if (!args.dryRun) void invalidateShelves(client);
    },
  });
}
