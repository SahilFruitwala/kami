import type {
  ItemStatus,
  books,
  movies,
  places,
  restaurants,
  tvShows,
  wishlistItems,
} from "@/lib/schema";
import type { JsonRow } from "@/lib/api/types";
import type { ItemShelf } from "@/lib/shelf-sharing.ts";

/** Client-safe shelf constants, paths, and row types (no server code). */

export const SHELF_TABS = ["movie", "tv", "book", "wishlist", "place", "restaurant"] as const;
export type ShelfTab = (typeof SHELF_TABS)[number];

/** The shelves for somewhere to go: typed in by hand, or found on Google Maps when a key is set. */
export type PlaceTab = Extract<ShelfTab, "place" | "restaurant">;

export function isPlaceTab(tab: ShelfTab): tab is PlaceTab {
  return tab === "place" || tab === "restaurant";
}

/** Canonical URL path for each shelf type (separate pages). */
const SHELF_PATHS = {
  movie: "/shelves/movies",
  tv: "/shelves/series",
  book: "/shelves/books",
  wishlist: "/shelves/wishlist",
  place: "/shelves/places",
  restaurant: "/shelves/restaurants",
} as const satisfies Record<ShelfTab, `/${string}`>;

type ShelfPath = (typeof SHELF_PATHS)[ShelfTab];

export function shelfPath(tab: ShelfTab): ShelfPath {
  return SHELF_PATHS[tab];
}

/**
 * Google Maps link to one place (the documented Maps URLs format). The place
 * ID decides what opens; `name` is only the fallback if it has gone stale.
 */
export function googleMapsPlaceUrl(name: string, placeId: string): string {
  const query = new URLSearchParams({ api: "1", query: name, query_place_id: placeId });
  return `https://www.google.com/maps/search/?${query}`;
}

/** Map a legacy `?tab=` value (or path segment) to a ShelfTab. */
export function shelfTabFromParam(v: unknown): ShelfTab | null {
  if (v === "movie" || v === "movies") return "movie";
  if (v === "tv" || v === "series") return "tv";
  if (v === "book" || v === "books") return "book";
  if (v === "wishlist") return "wishlist";
  if (v === "place" || v === "places") return "place";
  if (v === "restaurant" || v === "restaurants") return "restaurant";
  return null;
}

export type ShelfCard = {
  id: string;
  type: ShelfTab;
  title: string;
  imageUrl: string | null;
  status: ItemStatus;
  /** Second line: author / year / price / cuisine / address depending on type. */
  subtitle: string | null;
  overview: string | null;
  year: number | null;
  createdAt: number;
  completedAt: number | null;
  /** TV only. */
  episodesWatched: number | null;
  totalEpisodes: number | null;
  lastEpisode: string | null;
  /** Books only — 0–100. */
  progressPercent: number | null;
  /** Movies/TV only — feeds the where-to-watch filter. */
  tmdbId?: number | null;
  /** Wishlist only — the original product URL. */
  link?: string | null;
};

/** Folio detail as served by `GET /api/shelves/:type/:id` (dates are ISO strings). */
export type ShelfDetail = {
  /** The shared shelf it is on; null on a personal one. */
  shelf: ItemShelf | null;
} & (
  | { type: "movie"; item: JsonRow<typeof movies.$inferSelect>; genres: string[] }
  | {
      type: "tv";
      item: JsonRow<typeof tvShows.$inferSelect>;
      genres: string[];
      episodesTicked: number;
    }
  | { type: "book"; item: JsonRow<typeof books.$inferSelect>; genres: string[] }
  | { type: "wishlist"; item: JsonRow<typeof wishlistItems.$inferSelect> }
  | { type: "place"; item: JsonRow<typeof places.$inferSelect> }
  | { type: "restaurant"; item: JsonRow<typeof restaurants.$inferSelect> }
);
