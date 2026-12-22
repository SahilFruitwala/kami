import "@tanstack/react-start/server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { LinkOutcome } from "@/lib/api/reading-links";
import type { EpisodeRow, SeasonRow, ShowSeasons } from "@/lib/api/types";
import {
  CacheTTL,
  cacheKey,
  userFeatureKey,
  cached,
  invalidateUserCache,
} from "@/lib/cache.server.ts";
import { getDb } from "@/lib/db.server";
import { listMembers, tvShows, watchedEpisodes } from "@/lib/schema";
import { notFound } from "@/server/http";
import { episodeKey, onEpisodesChanged } from "@/server/services/reading-links";

/**
 * TV episode tracking — Postgres port of `shelf/src/server/episodes.ts`.
 * Season/episode structure comes from TMDB; ticks live in `watched_episodes`.
 */

const seasonNumber = z.coerce.number().int().min(0).max(10_000);
const episodeNumber = z.number().int().min(0).max(100_000);

export const showParams = z.object({ id: z.string().min(1).max(200) });
export const seasonParams = showParams.extend({ season: seasonNumber });

export const toggleEpisodeBody = z.object({ season: seasonNumber, number: episodeNumber });

export const seasonWatchedBody = z.object({
  numbers: z.array(episodeNumber).max(2000),
  watched: z.boolean(),
});

export const showWatchedBody = z.object({ watched: z.boolean() });

type TmdbSeasonSummary = {
  season_number: number;
  name?: string;
  episode_count?: number;
};

type TmdbEpisode = {
  season_number: number;
  episode_number: number;
  name?: string;
  air_date?: string | null;
};

const TMDB_TTL_MS = 6 * 60 * 60 * 1000;
const TMDB_CACHE_MAX = 500;
const tmdbCache = new Map<string, { at: number; value: unknown }>();

async function tmdbFetch<T>(path: string): Promise<T | null> {
  const token = process.env.TMDB_API_TOKEN;
  if (!token) return null;

  const hit = tmdbCache.get(path);
  if (hit && Date.now() - hit.at < TMDB_TTL_MS) return hit.value as T;

  // L1 above absorbs repeats inside a warm instance; Upstash is the shared
  // L2 so every serverless instance benefits. Failures (null) are never
  // cached — they usually mean an upstream blip, not "no such season".
  const value = await cached(
    cacheKey("lookup", "tmdb", ...path.split("/").filter(Boolean)),
    CacheTTL.tmdbSearch,
    async (): Promise<T | null> => {
      const res = await fetch(`https://api.themoviedb.org/3/${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    },
    { skipCache: (v) => v === null },
  );

  if (value !== null) {
    if (tmdbCache.size >= TMDB_CACHE_MAX) {
      const oldest = tmdbCache.keys().next().value;
      if (oldest !== undefined) tmdbCache.delete(oldest);
    }
    tmdbCache.set(path, { at: Date.now(), value });
  }
  return value;
}

/** A show's seasons and how far it has aired, from TMDB. Null when TMDB can't say. */
export function tmdbShow(tmdbId: string) {
  return tmdbFetch<{
    seasons?: TmdbSeasonSummary[];
    last_episode_to_air?: { season_number: number; episode_number: number } | null;
  }>(`tv/${tmdbId}`);
}

/** Owner-scoped show fetch — missing row and “not yours” look the same. */
async function requireShow(userId: string, itemId: string) {
  const db = await getDb();
  const rows = await db
    .select({ item: tvShows })
    .from(tvShows)
    .innerJoin(
      listMembers,
      and(eq(listMembers.listId, tvShows.listId), eq(listMembers.userId, userId)),
    )
    .where(eq(tvShows.id, itemId))
    .limit(1);
  const item = rows[0]?.item;
  if (!item) throw notFound("Item not found");
  return { db, item };
}

const WATCHED_INSERT_CHUNK = 400;

function chunkRows<T>(rows: T[], size = WATCHED_INSERT_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/** Tick episodes, skipping any already ticked. Returns the ones that weren't. */
async function insertWatchedInChunks(
  db: Awaited<ReturnType<typeof getDb>>,
  rows: (typeof watchedEpisodes.$inferInsert)[],
): Promise<string[]> {
  const ticked: string[] = [];
  for (const chunk of chunkRows(rows)) {
    const made = await db
      .insert(watchedEpisodes)
      .values(chunk)
      .onConflictDoNothing()
      .returning({ season: watchedEpisodes.season, number: watchedEpisodes.number });
    ticked.push(...made.map((e) => episodeKey(e.season, e.number)));
  }
  return ticked;
}

/** Bring a show's counters and status in line with its ticks. Says whether that just finished it. */
async function syncShowProgress(itemId: string): Promise<{ finished: boolean }> {
  const db = await getDb();
  const rows = await db
    .select({ season: watchedEpisodes.season, number: watchedEpisodes.number })
    .from(watchedEpisodes)
    .where(eq(watchedEpisodes.itemId, itemId));

  const last = rows.reduce<{ season: number; number: number } | null>((acc, r) => {
    if (!acc || r.season > acc.season || (r.season === acc.season && r.number > acc.number)) {
      return r;
    }
    return acc;
  }, null);

  const [show] = await db
    .select({
      status: tvShows.status,
      totalEpisodes: tvShows.totalEpisodes,
      completedAt: tvShows.completedAt,
    })
    .from(tvShows)
    .where(eq(tvShows.id, itemId))
    .limit(1);

  // Status follows the ticks: none → to try, some → in progress, all → done.
  // Ticking an episode on a dropped show picks it back up. A show marked done
  // with no known episode count stays done until its ticks are cleared.
  let status = show?.status ?? "to_try";
  if (rows.length === 0) status = "to_try";
  else if (show?.totalEpisodes && rows.length >= show.totalEpisodes) status = "done";
  else if (!(status === "done" && !show?.totalEpisodes)) status = "in_progress";

  await db
    .update(tvShows)
    .set({
      episodesWatched: rows.length,
      lastEpisode: last ? `S${last.season}E${last.number}` : null,
      status,
      completedAt: status === "done" ? (show?.completedAt ?? new Date()) : null,
    })
    .where(eq(tvShows.id, itemId));
  return { finished: status === "done" && show?.status !== "done" };
}

export async function getShowSeasons(userId: string, itemId: string): Promise<ShowSeasons> {
  const data = { itemId };
  // Seasons mix shared TMDB structure with per-user ticks — cache the
  // merged result per user; episode mutations invalidate the prefix.
  // (The totalEpisodes self-heal below then runs at most once per TTL.)
  return cached(
    userFeatureKey(userId, "shelves", "seasons", data.itemId),
    CacheTTL.shelfReads,
    async () => {
      const { db, item } = await requireShow(userId, data.itemId);
      const empty = {
        seasons: [] as SeasonRow[],
        hasTmdb: false,
        watchedTotal: 0,
        unmatched: 0,
      };

      const tmdbId = item.tmdbId != null ? String(item.tmdbId) : "";
      if (!tmdbId) return empty;

      const show = await tmdbShow(tmdbId);
      if (!show?.seasons) return empty;

      const watched = await db
        .select({ season: watchedEpisodes.season })
        .from(watchedEpisodes)
        .where(eq(watchedEpisodes.itemId, data.itemId));

      const watchedBySeason = new Map<number, number>();
      for (const w of watched) {
        watchedBySeason.set(w.season, (watchedBySeason.get(w.season) ?? 0) + 1);
      }

      const seasons: SeasonRow[] = show.seasons.map((s) => ({
        season: s.season_number,
        name: s.name?.trim() || `Season ${s.season_number}`,
        episodeCount: s.episode_count ?? 0,
        watchedCount: watchedBySeason.get(s.season_number) ?? 0,
      }));

      const totalEpisodes = seasons.reduce((n, s) => n + s.episodeCount, 0);
      if (item.totalEpisodes !== totalEpisodes && totalEpisodes > 0) {
        await db.update(tvShows).set({ totalEpisodes }).where(eq(tvShows.id, data.itemId));
      }

      const placed = seasons.reduce((n, s) => n + s.watchedCount, 0);
      return {
        seasons,
        hasTmdb: true,
        watchedTotal: watched.length,
        unmatched: watched.length - placed,
      };
    },
  );
}

export async function getSeasonEpisodes(
  userId: string,
  data: { itemId: string; season: number },
): Promise<EpisodeRow[]> {
  // Episode rows merge shared TMDB data with per-user ticks — same
  // per-user caching as seasons; ticks invalidate on toggle below.
  return cached(
    userFeatureKey(userId, "shelves", "episodes", data.itemId, String(data.season)),
    CacheTTL.shelfReads,
    async (): Promise<EpisodeRow[]> => {
      const { db, item } = await requireShow(userId, data.itemId);
      const tmdbId = item.tmdbId != null ? String(item.tmdbId) : "";
      if (!tmdbId) return [];

      const [season, watched] = await Promise.all([
        tmdbFetch<{ episodes?: TmdbEpisode[] }>(`tv/${tmdbId}/season/${data.season}`),
        db
          .select({ number: watchedEpisodes.number })
          .from(watchedEpisodes)
          .where(
            and(eq(watchedEpisodes.itemId, data.itemId), eq(watchedEpisodes.season, data.season)),
          ),
      ]);
      if (!season?.episodes) return [];

      const seen = new Set(watched.map((w) => w.number));
      return season.episodes.map((e) => ({
        season: e.season_number,
        number: e.episode_number,
        title: e.name?.trim() || `Episode ${e.episode_number}`,
        airDate: e.air_date ?? null,
        watched: seen.has(e.episode_number),
      }));
    },
    { skipCache: (rows) => rows.length === 0 },
  );
}

export async function toggleEpisode(
  userId: string,
  data: { itemId: string; season: number; number: number },
): Promise<{ watched: boolean; links: LinkOutcome }> {
  const { db, item } = await requireShow(userId, data.itemId);

  const existing = await db
    .select({ id: watchedEpisodes.id })
    .from(watchedEpisodes)
    .where(
      and(
        eq(watchedEpisodes.itemId, data.itemId),
        eq(watchedEpisodes.season, data.season),
        eq(watchedEpisodes.number, data.number),
      ),
    )
    .limit(1);

  if (existing[0]) {
    await db.delete(watchedEpisodes).where(eq(watchedEpisodes.id, existing[0].id));
    await syncShowProgress(data.itemId);
    await invalidateUserCache(userId, "shelves");
    return { watched: false, links: await onEpisodesChanged(userId, item, [], false) };
  }

  const ticked = await insertWatchedInChunks(db, [
    {
      id: crypto.randomUUID(),
      itemId: data.itemId,
      season: data.season,
      number: data.number,
      watchedAt: new Date(),
    },
  ]);

  const { finished } = await syncShowProgress(data.itemId);
  await invalidateUserCache(userId, "shelves");
  return { watched: true, links: await onEpisodesChanged(userId, item, ticked, finished) };
}

export async function setSeasonWatched(
  userId: string,
  data: { itemId: string; season: number; numbers: number[]; watched: boolean },
): Promise<{ links: LinkOutcome }> {
  const { db, item } = await requireShow(userId, data.itemId);
  if (data.numbers.length === 0) return { links: { applied: [], suggestions: [] } };

  let ticked: string[] = [];
  if (data.watched) {
    const existing = await db
      .select({ number: watchedEpisodes.number })
      .from(watchedEpisodes)
      .where(and(eq(watchedEpisodes.itemId, data.itemId), eq(watchedEpisodes.season, data.season)));
    const seen = new Set(existing.map((e) => e.number));
    const missing = data.numbers.filter((n) => !seen.has(n));
    ticked = await insertWatchedInChunks(
      db,
      missing.map((number) => ({
        id: crypto.randomUUID(),
        itemId: data.itemId,
        season: data.season,
        number,
        watchedAt: new Date(),
      })),
    );
  } else {
    await db
      .delete(watchedEpisodes)
      .where(
        and(
          eq(watchedEpisodes.itemId, data.itemId),
          eq(watchedEpisodes.season, data.season),
          inArray(watchedEpisodes.number, data.numbers),
        ),
      );
  }

  const { finished } = await syncShowProgress(data.itemId);
  await invalidateUserCache(userId, "shelves");
  return { links: await onEpisodesChanged(userId, item, ticked, finished) };
}

/** Mark every TMDB episode watched, or clear all ticks. Also sets show status. */
export async function setShowWatched(
  userId: string,
  data: { itemId: string; watched: boolean },
): Promise<{ links: LinkOutcome }> {
  const { db, item } = await requireShow(userId, data.itemId);

  if (!data.watched) {
    await db.delete(watchedEpisodes).where(eq(watchedEpisodes.itemId, data.itemId));
    await syncShowProgress(data.itemId);
    await db
      .update(tvShows)
      .set({ status: "to_try", completedAt: null })
      .where(eq(tvShows.id, data.itemId));
    await invalidateUserCache(userId, "shelves");
    return { links: await onEpisodesChanged(userId, item, [], false) };
  }

  let ticked: string[] = [];
  const tmdbId = item.tmdbId != null ? String(item.tmdbId) : "";
  if (tmdbId) {
    const show = await tmdbShow(tmdbId);
    if (show?.seasons) {
      const seasonEpisodes = await Promise.all(
        show.seasons.map((s) =>
          tmdbFetch<{ episodes?: TmdbEpisode[] }>(`tv/${tmdbId}/season/${s.season_number}`),
        ),
      );
      const existing = await db
        .select({ season: watchedEpisodes.season, number: watchedEpisodes.number })
        .from(watchedEpisodes)
        .where(eq(watchedEpisodes.itemId, data.itemId));
      const seen = new Set(existing.map((e) => `${e.season}:${e.number}`));
      const toInsert: (typeof watchedEpisodes.$inferInsert)[] = [];
      show.seasons.forEach((s, i) => {
        for (const e of seasonEpisodes[i]?.episodes ?? []) {
          const key = `${s.season_number}:${e.episode_number}`;
          if (seen.has(key)) continue;
          seen.add(key);
          toInsert.push({
            id: crypto.randomUUID(),
            itemId: data.itemId,
            season: s.season_number,
            number: e.episode_number,
            watchedAt: new Date(),
          });
        }
      });
      ticked = await insertWatchedInChunks(db, toInsert);
      await syncShowProgress(data.itemId);
    }
  }

  await db
    .update(tvShows)
    .set({ status: "done", completedAt: new Date() })
    .where(eq(tvShows.id, data.itemId));
  await invalidateUserCache(userId, "shelves");
  // A show with no episode list has nothing for a habit to count, but it is still finished.
  return { links: await onEpisodesChanged(userId, item, ticked, item.status !== "done") };
}
