import "@tanstack/react-start/server-only";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { JsonRow } from "@/lib/api/types";
import {
  CacheTTL,
  userFeatureKey,
  cached,
  hashKeyPart,
  normalizeCacheQuery,
} from "@/lib/cache.server.ts";
import { getDb } from "@/lib/db.server";
import {
  bookGenres,
  books,
  genres,
  lists,
  movieGenres,
  movies,
  places,
  restaurants,
  tvShowGenres,
  tvShows,
  user,
  watchedEpisodes,
  wishlistItems,
} from "@/lib/schema";

import { SHELF_TABS, type ShelfCard, type ShelfDetail, type ShelfTab } from "@/lib/shelves.ts";
import { findItemAccess, personalLists } from "@/lib/shelf-access.server.ts";
import { publicName, type ItemShelf } from "@/lib/shelf-sharing.ts";
import { shelfStatus, shelfType, tableForType } from "@/lib/shelves-db.server.ts";
import { notFound } from "@/server/http";

export const shelfTypeParams = z.object({ type: shelfType });
export const shelfItemParams = z.object({ type: shelfType, id: z.string().min(1).max(200) });

/** `GET /api/shelves/:type?status=&q=&limit=&offset=` */
export const shelfListQuery = z.object({
  status: shelfStatus.optional(),
  q: z.string().max(200).default(""),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).default(0),
});

type ShelfListArgs = z.output<typeof shelfListQuery> & { type: z.output<typeof shelfType> };

function toMs(v: Date | null): number | null {
  return v ? v.getTime() : null;
}

/** Dates → ISO strings up front, so fresh reads match cached (JSON) ones. */
function jsonRow<T extends Record<string, unknown>>(row: T): JsonRow<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out as JsonRow<T>;
}

export async function getShelfCounts(userId: string): Promise<Record<ShelfTab, number>> {
  // A COUNT query per shelf on every shelves render — a 60s per-user entry
  // absorbs remount bursts; writes invalidate it below.
  return cached(userFeatureKey(userId, "shelves", "counts"), CacheTTL.shelfReads, async () => {
    const db = await getDb();
    const counts = await Promise.all(
      SHELF_TABS.map(async (tab) => {
        const table = tableForType(tab);
        const [row] = await db
          .select({ value: count() })
          .from(table)
          .innerJoin(lists, eq(table.listId, lists.id))
          .where(personalLists(userId));
        return [tab, Number(row?.value ?? 0)] as const;
      }),
    );
    return Object.fromEntries(counts) as Record<ShelfTab, number>;
  });
}

type ShelfRow = {
  movie: typeof movies.$inferSelect;
  tv: typeof tvShows.$inferSelect;
  book: typeof books.$inferSelect;
  wishlist: typeof wishlistItems.$inferSelect;
  restaurant: typeof restaurants.$inferSelect;
  place: typeof places.$inferSelect;
};
type ShelfKind = keyof ShelfRow;
type CardExtras = Partial<Omit<ShelfCard, "id" | "type" | "title" | "imageUrl" | "status">>;

/**
 * What each shelf type adds to the shared card columns (id, title, image,
 * status, dates). Adding a shelf type means one entry here, not another
 * copy of the list query.
 */
const CARD_EXTRAS: { [K in ShelfKind]: (row: ShelfRow[K]) => CardExtras } = {
  movie: (r) => ({
    subtitle: r.releaseYear ? String(r.releaseYear) : null,
    overview: r.overview,
    year: r.releaseYear,
    tmdbId: r.tmdbId,
  }),
  tv: (r) => ({
    subtitle:
      r.episodesWatched != null && r.totalEpisodes != null
        ? `${r.episodesWatched}/${r.totalEpisodes} eps${r.lastEpisode ? ` · ${r.lastEpisode}` : ""}`
        : r.releaseYear
          ? String(r.releaseYear)
          : null,
    overview: r.overview,
    year: r.releaseYear,
    episodesWatched: r.episodesWatched,
    totalEpisodes: r.totalEpisodes,
    lastEpisode: r.lastEpisode,
    tmdbId: r.tmdbId,
  }),
  book: (r) => ({
    subtitle: r.author ?? null,
    overview: r.overview,
    year: r.publishYear,
    progressPercent: r.progressPercent,
  }),
  wishlist: (r) => ({
    subtitle: r.price ?? r.source ?? null,
    overview: r.description,
    link: r.link,
  }),
  restaurant: (r) => ({
    subtitle: [r.cuisine, r.price].filter(Boolean).join(" · ") || r.address,
  }),
  place: (r) => ({ subtitle: r.address ?? null }),
};

function toCard<K extends ShelfKind>(type: K, row: ShelfRow[ShelfKind]): ShelfCard {
  return {
    id: row.id,
    type,
    title: row.title,
    imageUrl: row.imageUrl,
    status: row.status,
    subtitle: null,
    overview: null,
    year: null,
    createdAt: row.createdAt ? row.createdAt.getTime() : Date.now(),
    completedAt: toMs(row.completedAt),
    episodesWatched: null,
    totalEpisodes: null,
    lastEpisode: null,
    progressPercent: null,
    // `tableForType(type)` returns this type's table, so the row matches `type`.
    ...CARD_EXTRAS[type](row as ShelfRow[K]),
  };
}

/** A page of cards from the shelves matching `onShelf`, newest first. */
export async function shelfCards(
  onShelf: SQL | undefined,
  data: ShelfListArgs,
): Promise<ShelfCard[]> {
  const db = await getDb();
  const table = tableForType(data.type);
  const q = data.q.trim();
  const pattern = `%${q}%`;
  const search = !q
    ? undefined
    : data.type === "book"
      ? or(ilike(books.title, pattern), ilike(books.author, pattern))
      : data.type === "restaurant"
        ? or(
            ilike(restaurants.title, pattern),
            ilike(restaurants.cuisine, pattern),
            ilike(restaurants.address, pattern),
          )
        : data.type === "place"
          ? or(ilike(places.title, pattern), ilike(places.address, pattern))
          : ilike(table.title, pattern);
  const rows = await db
    .select({ item: table })
    .from(table)
    .innerJoin(lists, eq(table.listId, lists.id))
    .where(and(onShelf, data.status ? eq(table.status, data.status) : undefined, search))
    .orderBy(desc(table.createdAt))
    .limit(data.limit)
    .offset(data.offset);
  return rows.map(({ item }) => toCard(data.type, item));
}

/** The user's own shelf of one type. Shared shelves have their own list (`shared-shelves.ts`). */
export async function listShelfItems(userId: string, data: ShelfListArgs): Promise<ShelfCard[]> {
  // Filtered shelf lists are re-queried on every tab switch / keystroke.
  // Cache per user + filter for 60s; shelf writes invalidate the prefix.
  return cached(
    userFeatureKey(
      userId,
      "shelves",
      "list",
      data.type,
      data.status ?? "all",
      hashKeyPart(`${normalizeCacheQuery(data.q)}:${data.limit}:${data.offset}`),
    ),
    CacheTTL.shelfReads,
    () => shelfCards(personalLists(userId), data),
  );
}

/** Genre names of a movie, series or book. */
async function genresOf(type: "movie" | "tv" | "book", id: string): Promise<string[]> {
  const db = await getDb();
  const [link, itemId] =
    type === "movie"
      ? ([movieGenres, movieGenres.movieId] as const)
      : type === "tv"
        ? ([tvShowGenres, tvShowGenres.tvShowId] as const)
        : ([bookGenres, bookGenres.bookId] as const);
  const rows = await db
    .select({ name: genres.name })
    .from(link)
    .innerJoin(genres, eq(link.genreId, genres.id))
    .where(eq(itemId, id));
  return rows.map((r) => r.name);
}

/** Folio detail for one item on a shelf the user can use; 404 otherwise. */
export async function getShelfItem(
  userId: string,
  data: z.output<typeof shelfItemParams>,
): Promise<ShelfDetail> {
  const detail = await cached(
    // Detail opens repeat the same 2-3 queries; cache per user + item.
    // Episode ticks and status changes invalidate the user prefix.
    userFeatureKey(userId, "shelves", "detail", data.type, data.id),
    CacheTTL.shelfReads,
    async (): Promise<ShelfDetail | null> => {
      const access = await findItemAccess(userId, data.type, data.id);
      if (!access) return null;
      const db = await getDb();
      const table = tableForType(data.type);
      const [row] = await db.select().from(table).where(eq(table.id, data.id)).limit(1);
      if (!row) return null;

      let shelf: ItemShelf | null = null;
      // The progress log only feeds "This week"; no page shows it.
      let item = data.type === "book" ? ({ ...row, progressLog: null } as typeof row) : row;
      if (access.shared) {
        const [by] = row.addedBy
          ? await db.select({ name: user.name }).from(user).where(eq(user.id, row.addedBy)).limit(1)
          : [];
        shelf = {
          id: access.listId,
          name: access.listName,
          role: access.role,
          addedBy: by ? { name: publicName(by.name), isYou: row.addedBy === userId } : null,
        };
        // Account ids stay on the server.
        item = { ...item, addedBy: null };
      }

      switch (data.type) {
        case "movie":
        case "book":
          return {
            type: data.type,
            item: jsonRow(item),
            genres: await genresOf(data.type, data.id),
            shelf,
            // `tableForType(type)` returns this type's table, so the row matches `type`.
          } as ShelfDetail;
        case "tv": {
          const [{ value: ticked }] = await db
            .select({ value: count() })
            .from(watchedEpisodes)
            .where(eq(watchedEpisodes.itemId, data.id));
          return {
            type: "tv",
            item: jsonRow(item as ShelfRow["tv"]),
            genres: await genresOf("tv", data.id),
            episodesTicked: Number(ticked ?? 0),
            shelf,
          };
        }
        default:
          return { type: data.type, item: jsonRow(item), shelf } as ShelfDetail;
      }
    },
    // What a shared shelf shows depends on everyone on it, and on still being let in.
    { skipCache: (detail) => detail === null || detail.shelf !== null },
  );
  if (!detail) throw notFound("Item not found");
  return detail;
}
