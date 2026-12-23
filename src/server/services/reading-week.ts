import "@tanstack/react-start/server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { ReadingWeek } from "@/lib/api/reading-week";
import { movedForward } from "@/lib/book-progress.ts";
import { CacheTTL, cached, userFeatureKey } from "@/lib/cache.server.ts";
import { addDays, dayStart, isValidTimeZone, localDay, weekStartOf } from "@/lib/compass/dates";
import { getDb, type AppDb } from "@/lib/db.server";
import { articles, books, lists, user } from "@/lib/schema";
import { personalLists } from "@/lib/shelf-access.server.ts";
import { clockFor } from "@/server/services/compass";

/** `GET /api/reading-week?timezone=` */
export const readingWeekQuery = z.object({ timezone: z.string().optional() });

/**
 * What this reader did since their week began, for "This week" on Home. The
 * week starts on the day Compass is set to. `timezone` is the browser's, which
 * Compass also saves as soon as it opens; without a usable one, the saved one.
 *
 * Known limits: a progress typo from last week put right this week counts as
 * reading, and a highlight is dated by the clock of the device it was made on.
 */
export async function getReadingWeek(
  userId: string,
  query: z.output<typeof readingWeekQuery>,
  now = new Date(),
): Promise<ReadingWeek> {
  const db = await getDb();
  const clock = await clockFor(db, userId);
  const timezone =
    query.timezone && isValidTimeZone(query.timezone) ? query.timezone : clock.timezone;
  const today = localDay(timezone, now);
  const weekStart = weekStartOf(today, clock.weekStart);
  const from = dayStart(timezone, weekStart);
  const to = dayStart(timezone, addDays(weekStart, 7));

  // Two entries, so writing to the library or the shelves drops the half it changes.
  const key = `${from.getTime()}-${to.getTime()}`;
  const [library, moved] = await Promise.all([
    cached(userFeatureKey(userId, "library", "week", key), CacheTTL.library, () =>
      libraryWeek(db, userId, from, to),
    ),
    cached(userFeatureKey(userId, "shelves", "week", key), CacheTTL.shelfReads, () =>
      booksMovedForward(db, userId, from),
    ),
  ]);

  const { joinedAt, ...counts } = library;
  const datesBegan = await archiveDatesBegan(db);
  const missedDays =
    datesBegan !== null && datesBegan > from.getTime() && joinedAt < datesBegan
      ? localDay(timezone, new Date(datesBegan))
      : null;
  return { today, weekStart, ...counts, books: moved, countedFrom: missedDays };
}

async function libraryWeek(db: AppDb, userId: string, from: Date, to: Date) {
  const range = JSON.stringify({ from: from.getTime(), to: to.getTime() });
  const [row] = await db
    .select({
      archived: sql<number>`count(*) filter (
        where ${articles.archived} and ${articles.archivedAt} >= ${from} and ${articles.archivedAt} < ${to}
      )::int`,
      // Highlights live inside their article. An imported one with no date of its own is left out.
      highlights: sql<number>`coalesce(sum(jsonb_array_length(jsonb_path_query_array(
        ${articles.highlights},
        '$[*] ? (@.createdAt >= $from && @.createdAt < $to && !(@.undated == true))',
        ${range}::jsonb
      ))), 0)::int`,
      joinedAt: sql<number>`(
        select extract(epoch from ${user.createdAt}) * 1000 from ${user} where ${user.id} = ${userId}
      )::float8`,
    })
    .from(articles)
    .where(eq(articles.userId, userId));
  return row!;
}

/** Different books, on this reader's own shelves, that are further on than when the week began. */
async function booksMovedForward(db: AppDb, userId: string, from: Date): Promise<number> {
  const since = from.getTime();
  const rows = await db
    .select({
      status: books.status,
      currentPage: books.currentPage,
      pageCount: books.pageCount,
      progressPercent: books.progressPercent,
      progressLog: books.progressLog,
    })
    .from(books)
    .innerJoin(lists, eq(books.listId, lists.id))
    .where(
      and(
        personalLists(userId),
        // Most books haven't been touched this week. A path never fails on odd JSON; a cast would.
        sql`jsonb_path_exists(${books.progressLog}, '$[*] ? (@.at >= $since)', jsonb_build_object('since', ${since}::bigint), true)`,
      ),
    );
  return rows.filter((book) => movedForward(book, since)).length;
}

let datesBegan: number | undefined;

/**
 * When this deployment began keeping the dates counted here, or null if that
 * can't be told. In that one week, what came earlier is missing, and Home says so.
 */
async function archiveDatesBegan(db: AppDb): Promise<number | null> {
  if (datesBegan !== undefined) return datesBegan;
  try {
    const { rows } = await db.execute<{ at: number }>(
      sql`select (extract(epoch from applied_at) * 1000)::float8 as at
          from _migrations where name = '0035_reading_stats.sql'`,
    );
    if (!rows[0]) return null;
    datesBegan = rows[0].at;
    return datesBegan;
  } catch (err) {
    console.warn("[reading-week] no migration record:", err);
    return null;
  }
}
