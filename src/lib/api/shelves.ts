import type { z } from "zod";
import type {
  addShelfItemFields,
  bookEditBody,
  bookProgressBody,
  placeEditBody,
  shelfType,
} from "./schemas/shelves";
import type { BookCsvSource, GoodreadsBook } from "@/lib/goodreads";
import type { ItemStatus } from "@/lib/schema";
import type { PlaceTab, ShelfCard, ShelfDetail, ShelfTab } from "@/lib/shelves";
import { http, orNull, seg } from "./client";
import type { LinkOutcome } from "./reading-links";
import type { ImportMovie } from "@/lib/import/types";
import type { EpisodeRow, ImportMoviesResult, ShelfDuplicate, ShowSeasons } from "./types";

/** Every shelf kind the API accepts. */
export type ShelfType = z.output<typeof shelfType>;

export type NewShelfItem = z.input<typeof addShelfItemFields>;

export type BookProgress = z.input<typeof bookProgressBody>;

export type BookEdit = z.input<typeof bookEditBody>;

export type PlaceEdit = z.input<typeof placeEditBody>;

const shelf = (type: ShelfType) => `/api/shelves/${seg(type)}`;
const item = (type: ShelfType, id: string) => `${shelf(type)}/${seg(id)}`;
const book = (id: string) => `/api/shelves/book/${seg(id)}`;
const show = (id: string) => `/api/shelves/tv/${seg(id)}`;

export const shelvesApi = {
  counts: () => http.get<Record<ShelfTab, number>>("/api/shelves/counts"),

  list: (
    type: ShelfType,
    opts: { status?: ItemStatus; query?: string; limit?: number; offset?: number } = {},
  ) =>
    http.get<ShelfCard[]>(shelf(type), {
      status: opts.status,
      q: opts.query || undefined,
      limit: opts.limit,
      offset: opts.offset,
    }),

  /** Folio detail, or null when missing / not yours. */
  get: (type: ShelfType, id: string) => orNull(http.get<ShelfDetail>(item(type, id))),

  add: (type: ShelfType, input: NewShelfItem) =>
    http.post<{ id: string; listId: string; type: ShelfType; status: ItemStatus }>(
      shelf(type),
      input,
    ),

  duplicates: (type: ShelfType, title: string, tmdbId?: string) =>
    http.get<ShelfDuplicate[]>(`${shelf(type)}/duplicates`, { title, tmdbId }),

  setStatus: (type: ShelfType, id: string, status: ItemStatus) =>
    http.patch<{ id: string; type: ShelfType; status: ItemStatus; links?: LinkOutcome }>(
      item(type, id),
      { status },
    ),

  remove: (type: ShelfType, id: string) => http.delete<{ deleted: boolean }>(item(type, id)),

  books: {
    setProgress: (id: string, progress: BookProgress) =>
      http.put<{ status: ItemStatus; percent: number; links: LinkOutcome }>(
        `${book(id)}/progress`,
        progress,
      ),

    /** Edit a book's record: title, author, year, synopsis, page count. */
    update: (id: string, fields: BookEdit) =>
      http.patch<{ id: string; type: ShelfType }>(item("book", id), fields),

    /** Fill a missing synopsis from Open Library (saved, so it is looked up once). */
    fillOverview: (id: string) => http.post<{ overview: string | null }>(`${book(id)}/overview`),

    /** Fill a missing page count from Open Library. */
    fillPageCount: (id: string) =>
      http.post<{ pageCount: number | null }>(`${book(id)}/page-count`),

    /** Bulk-add books from a parsed Goodreads / StoryGraph export; skips ones already shelved. */
    importBooks: (source: BookCsvSource, books: GoodreadsBook[]) =>
      http.post<{ imported: number; skipped: number }>("/api/shelves/book/import", {
        source,
        books,
      }),
  },

  places: {
    /** Edit a place or restaurant: name, address, notes, link, image and so on. */
    update: (type: PlaceTab, id: string, fields: PlaceEdit) =>
      http.patch<{ id: string; type: PlaceTab }>(item(type, id), fields),
  },

  movies: {
    /** Bulk-add films from a Letterboxd export (matched on TMDB); `dryRun` matches without writing. */
    importMovies: (movies: ImportMovie[], opts: { dryRun?: boolean } = {}) =>
      http.post<ImportMoviesResult>("/api/shelves/movie/import", {
        movies,
        dryRun: opts.dryRun,
      }),
  },

  tv: {
    seasons: (id: string) => http.get<ShowSeasons>(`${show(id)}/seasons`),

    episodes: (id: string, season: number) =>
      http.get<EpisodeRow[]>(`${show(id)}/seasons/${seg(season)}`),

    /** `watched` is how it should end up, not "flip it": someone else may have ticked it already. */
    toggleEpisode: (id: string, season: number, number: number, watched: boolean) =>
      http.post<{ watched: boolean; links: LinkOutcome }>(`${show(id)}/episodes/toggle`, {
        season,
        number,
        watched,
      }),

    setSeasonWatched: (id: string, season: number, numbers: number[], watched: boolean) =>
      http.put<{ links: LinkOutcome }>(`${show(id)}/seasons/${seg(season)}`, { numbers, watched }),

    /** Tick every TMDB episode (or clear all) and set the show's status. */
    setWatched: (id: string, watched: boolean) =>
      http.put<{ links: LinkOutcome }>(`${show(id)}/watched`, { watched }),
  },
};
