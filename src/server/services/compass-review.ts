import "@tanstack/react-start/server-only";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, max, sql } from "drizzle-orm";
import type { ReviewPack } from "@/lib/api/compass";
import { localDay } from "@/lib/compass/dates";
import { unfinishedSeason } from "@/lib/compass/review";
import { getDb, type AppDb } from "@/lib/db.server";
import { articles, books, lists, tvShows, watchedEpisodes } from "@/lib/schema";
import { personalLists } from "@/lib/shelf-access.server.ts";
import { clockFor } from "@/server/services/compass";
import { tmdbShow } from "@/server/services/episodes";

/**
 * The weekly review's reading and watching: a few things that have been
 * waiting. Read-only, and only ever a suggestion; nothing here is sent
 * anywhere. (Habits come from the Compass snapshot, in the browser.)
 */

/** Each list stays short enough to read at a glance. */
const EACH = 3;
/** Series looked up to find `EACH` with an unfinished season. */
const SHOWS_CHECKED = 6;
/** TMDB is a nicety here: a slow answer leaves the series out rather than the review waiting. */
const TMDB_WAIT_MS = 4_000;

export async function getReviewPack(userId: string): Promise<ReviewPack> {
  const db = await getDb();
  const { timezone } = await clockFor(db, userId);
  const day = (at: Date) => localDay(timezone, at);

  const [paused, inbox, seasons] = await Promise.all([
    db
      .select({ id: books.id, title: books.title, pausedAt: books.pausedAt })
      .from(books)
      .innerJoin(lists, eq(books.listId, lists.id))
      .where(and(personalLists(userId), eq(books.status, "abandoned")))
      // Longest known pause first; books with no date after them.
      .orderBy(sql`${books.pausedAt} asc nulls last`, asc(books.createdAt))
      .limit(EACH),
    db
      .select({ id: articles.id, title: articles.title, savedAt: articles.savedAt })
      .from(articles)
      .where(and(eq(articles.userId, userId), eq(articles.archived, false)))
      .orderBy(asc(articles.savedAt), asc(articles.id))
      .limit(EACH),
    unfinishedSeasons(db, userId),
  ]);

  return {
    paused: paused.map((b) => ({
      id: b.id,
      title: b.title,
      pausedOn: b.pausedAt ? day(b.pausedAt) : null,
    })),
    inbox: inbox.map((a) => ({ id: a.id, title: a.title, savedOn: day(a.savedAt) })),
    seasons,
  };
}

/** Series being watched with a season left partway, most recently watched first. */
async function unfinishedSeasons(db: AppDb, userId: string): Promise<ReviewPack["seasons"]> {
  const lastWatched = max(watchedEpisodes.watchedAt);
  const shows = await db
    .select({ id: tvShows.id, title: tvShows.title, tmdbId: tvShows.tmdbId })
    .from(tvShows)
    .innerJoin(lists, eq(tvShows.listId, lists.id))
    .innerJoin(watchedEpisodes, eq(watchedEpisodes.itemId, tvShows.id))
    .where(
      and(
        personalLists(userId),
        eq(tvShows.status, "in_progress"),
        isNotNull(tvShows.tmdbId),
        gt(watchedEpisodes.season, 0),
      ),
    )
    .groupBy(tvShows.id)
    .orderBy(desc(lastWatched))
    .limit(SHOWS_CHECKED);
  if (shows.length === 0) return [];

  const ticks = await db
    .select({ showId: watchedEpisodes.itemId, season: watchedEpisodes.season, n: count() })
    .from(watchedEpisodes)
    .where(
      inArray(
        watchedEpisodes.itemId,
        shows.map((s) => s.id),
      ),
    )
    .groupBy(watchedEpisodes.itemId, watchedEpisodes.season);

  const found = await Promise.all(
    shows.map(async (show) => {
      const info = await within(TMDB_WAIT_MS, tmdbShow(String(show.tmdbId)));
      if (!info?.seasons) return [];
      const last = info.last_episode_to_air;
      const left = unfinishedSeason(
        new Map(ticks.filter((t) => t.showId === show.id).map((t) => [t.season, Number(t.n)])),
        info.seasons.map((s) => ({ season: s.season_number, episodes: s.episode_count ?? 0 })),
        last ? { season: last.season_number, number: last.episode_number } : null,
      );
      return left ? [{ showId: show.id, title: show.title, ...left }] : [];
    }),
  );
  return found.flat().slice(0, EACH);
}

/** The value, or null when it fails or takes longer than `ms`. */
async function within<T>(ms: number, value: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([value.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}
