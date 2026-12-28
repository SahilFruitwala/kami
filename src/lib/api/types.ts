/**
 * Request/response contracts shared by `/api/*` route handlers
 * (`src/server/services`) and the browser client (`src/lib/api/*`).
 *
 * Keep this file free of runtime dependencies on server code — it ships to
 * the browser. Types only, plus a few plain constants both sides need.
 */
import type { Collection } from "@/lib/collections";
import type { Folder, LibraryItem } from "@/lib/library-item";

/* ---------- Library ---------- */

export type LibrarySnapshot = {
  library: LibraryItem[];
  folders: Folder[];
  /** Missing from exports and copies made before collections existed. */
  collections?: Collection[];
};

/** Keyset cursor into the `saved_at DESC, id DESC` library ordering. */
export type LibraryCursor = { savedAt: number; id: string };

export type LibraryPage = {
  library: LibraryItem[];
  /** Full folder list on the first page; empty on follow-ups. */
  folders: Folder[];
  /** Null when the end of the library is reached. */
  nextCursor: LibraryCursor | null;
  /** Total article count — computed on the first page only. */
  total: number | null;
  /** Every collection on the first page; missing on follow-ups. */
  collections?: Collection[];
  /**
   * First page only: the next few unread articles of Up Next that this page
   * doesn't have, so Home can lead with an old article straight away.
   */
  queued?: LibraryItem[];
};

/** Unread Up Next articles Home shows: the lead and the list beside it. */
export const HOME_QUEUE = 5;

/** Rows per boot page: enough for an instant first paint, small to serialize. */
export const LIBRARY_BOOT_LIMIT = 100;

/**
 * `POST /api/library/save` — one URL fetched, extracted and stored on the
 * server. `existed` is true when the URL was already in the library (the
 * stored row is returned untouched).
 */
export type SaveUrlResult =
  { ok: true; item: LibraryItem; existed: boolean } | { ok: false; error: string };

/**
 * `POST /api/library/bulk`. `url` values are the addresses as sent. The optional
 * fields were added later: a server from before then leaves them out.
 */
export type BulkSaveLinksResult = {
  saved: LibraryItem[];
  /** Already in the library, and left as they were. */
  skipped: string[];
  /** Not saved. `retry` when sending the same address again could work. */
  errors: { url: string; error: string; retry?: boolean }[];
  /** Saved (so in `saved` too), but only as a link: the page's text couldn't be read. */
  unread?: { url: string; reason: string }[];
};

export type ImportLinksResult = {
  /** Rows added (with `dryRun`: rows that would be). */
  imported: number;
  /** Already in the library, or repeated within the request. Left untouched. */
  skipped: number;
  /** Rows that can't be saved (invalid, private or non-http addresses). */
  errors: { url: string; error: string }[];
  /** Soft problems that didn't stop a row (e.g. folder cap reached). */
  warnings: string[];
};

/* ---------- Shelves ---------- */

export type ImportMoviesResult = {
  /** Films added (with `dryRun`: films that would be). */
  imported: number;
  /** Already on the shelf, or repeated within the request. Left untouched. */
  skipped: number;
  /** Films TMDB couldn't place; not imported. */
  unmatched: number;
  /** Up to 25 of the unmatched titles, for display. */
  unmatchedTitles: string[];
};

export type ShelfDuplicate = { id: string; title: string; status: string };

export type EpisodeRow = {
  season: number;
  number: number;
  title: string;
  airDate: string | null;
  watched: boolean;
};

export type SeasonRow = {
  season: number;
  name: string;
  episodeCount: number;
  watchedCount: number;
};

export type ShowSeasons = {
  seasons: SeasonRow[];
  hasTmdb: boolean;
  watchedTotal: number;
  unmatched: number;
};

/* ---------- Lookups ---------- */

export type LookupResult = {
  title: string;
  imageUrl?: string;
  link?: string;
  metadata: Record<string, string>;
};

/** Lookup providers that need a server key; the UI hides the ones that are off. */
export type LookupStatus = { places: boolean };

/**
 * One Google Places hit. Shown while adding and never stored: Google lets apps
 * keep only the place ID (see `searchPlaces`).
 */
export type PlaceResult = {
  placeId: string;
  name: string;
  address: string | null;
  /** "Ramen restaurant", "Museum". */
  kind: string | null;
  /** Third-party data providers Google requires to be credited. */
  attributions: { provider: string; uri: string | null }[];
};

export type WatchProvider = {
  name: string;
  logo?: string;
};

export type CountryWatch = {
  code: string;
  name: string;
  streaming: WatchProvider[];
  rent: WatchProvider[];
  link?: string;
};

/* ---------- Serialization ---------- */

/** Shape of a DB row after a JSON round-trip: `Date` columns arrive as ISO strings. */
export type JsonRow<T> = {
  [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K];
};

/** `added` text, found `none`, `already` done, or `partial`: some images still to go. */
export type ImageTextResult = {
  item: LibraryItem;
  status: "added" | "none" | "already" | "partial";
};
