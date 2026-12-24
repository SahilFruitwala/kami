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
import type { DbOrTx } from "@/lib/shelves-db.server.ts";
import { tvShows, watchedEpisodes, type ActivityAction, type ItemStatus } from "@/lib/schema";
import { requireItem, type ItemAccess } from "@/lib/shelf-access.server.ts";
import { logItemActivity } from "@/lib/shelf-activity.server.ts";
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

/**
 * `watched` says which way it should end up, so two people tapping the same
 * episode on a shared shelf agree instead of undoing each other. Apps from
 * before it leave it out, and flip whatever is there.
 */
export const toggleEpisodeBody = z.object({
  season: seasonNumber,
  number: episodeNumber,
  watched: z.boolean().optional(),
});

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

/** A series on a shelf the user can use; 404 otherwise. */
async function requireShow(userId: string, itemId: string) {
  const access = await requireItem(userId, "tv", itemId);
  const db = await getDb();
  const [item] = await db.select().from(tvShows).where(eq(tvShows.id, itemId)).limit(1);
  if (!item) throw notFound("Item not found");
  return { db, item, access };
}

/**
 * What follows from a change to a series' ticks: a line in the shelf's
 * activity if it is shared, or else the user's own Compass links.
 */
async function afterEpisodes(
  userId: string,
  { access, item }: { access: ItemAccess; item: { id: string; title: string } },
  ticked: string[],
  finished: boolean,
  entry: { action: ActivityAction; detail?: string } | null,
): Promise<LinkOutcome> {
  await invalidateUserCache(userId, "shelves");
  if (!access.shared) return onEpisodesChanged(userId, item, ticked, finished);
  const db = await getDb();
  if (entry) await logItemActivity(db, userId, access, "tv", entry.action, entry.detail);
  if (finished) await logItemActivity(db, userId, access, "tv", "completed");
  return { applied: [], suggestions: [] };
}

const WATCHED_INSERT_CHUNK = 400;

function chunkRows<T>(rows: T[], size = WATCHED_INSERT_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/** Tick episodes, skipping any already ticked. Returns the ones that weren't. */
async function insertWatchedInChunks(
  db: DbOrTx,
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

type LockedShow = Pick<typeof tvShows.$inferSelect, "status" | "totalEpisodes" | "completedAt">;

/**
 * Change a show's ticks and bring its counters and status in line, as one step.
 * The show's row is held from before the ticks are touched, so of two people
 * at it at once the later one sees all of what the first did, and the show
 * never ends up "done" with nothing ticked. 404 if it was deleted meanwhile.
 *
 * Nothing in `change` may write activity: that needs the shelf's row, which
 * someone deleting the shelf holds while waiting for this one.
 */
async function changeTicks<T>(
  itemId: string,
  change: (tx: DbOrTx) => Promise<T>,
  opts: { done?: boolean } = {},
): Promise<{ result: T; was: ItemStatus; finished: boolean }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [show] = await tx
      .select({
        status: tvShows.status,
        totalEpisodes: tvShows.totalEpisodes,
        completedAt: tvShows.completedAt,
      })
      .from(tvShows)
      .where(eq(tvShows.id, itemId))
      .limit(1)
      .for("no key update");
    if (!show) throw notFound("Item not found");
    const result = await change(tx);
    const { finished } = await syncLocked(tx, itemId, show, opts.done ?? false);
    return { result, was: show.status, finished };
  });
}

/** Counters and status from the ticks. `done` says it is finished whatever they add up to. */
async function syncLocked(
  db: DbOrTx,
  itemId: string,
  show: LockedShow,
  done: boolean,
): Promise<{ finished: boolean }> {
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

  // Status follows the ticks: none → to try, some → in progress, all → done.
  // Ticking an episode on a dropped show picks it back up. A show marked done
  // with no known episode count stays done until its ticks are cleared.
  let status = show.status;
  if (done) status = "done";
  else if (rows.length === 0) status = "to_try";
  else if (show.totalEpisodes && rows.length >= show.totalEpisodes) status = "done";
  else if (!(status === "done" && !show.totalEpisodes)) status = "in_progress";

  await db
    .update(tvShows)
    .set({
      episodesWatched: rows.length,
      lastEpisode: last ? `S${last.season}E${last.number}` : null,
      status,
      completedAt: status === "done" ? (show.completedAt ?? new Date()) : null,
    })
    .where(eq(tvShows.id, itemId));
  return { finished: status === "done" && show.status !== "done" };
}

export async function getShowSeasons(userId: string, itemId: string): Promise<ShowSeasons> {
  const data = { itemId };
  let shared = false;
  // Seasons mix shared TMDB structure with per-user ticks — cache the
  // merged result per user; episode mutations invalidate the prefix.
  // (The totalEpisodes self-heal below then runs at most once per TTL.)
  return cached(
    userFeatureKey(userId, "shelves", "seasons", data.itemId),
    CacheTTL.shelfReads,
    async () => {
      const { db, item, access } = await requireShow(userId, data.itemId);
      shared = access.shared;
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
    // Others change a shared shelf, and its access is checked every time.
    { skipCache: () => shared },
  );
}

export async function getSeasonEpisodes(
  userId: string,
  data: { itemId: string; season: number },
): Promise<EpisodeRow[]> {
  let shared = false;
  // Episode rows merge shared TMDB data with per-user ticks — same
  // per-user caching as seasons; ticks invalidate on toggle below.
  return cached(
    userFeatureKey(userId, "shelves", "episodes", data.itemId, String(data.season)),
    CacheTTL.shelfReads,
    async (): Promise<EpisodeRow[]> => {
      const { db, item, access } = await requireShow(userId, data.itemId);
      shared = access.shared;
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
    { skipCache: (rows) => shared || rows.length === 0 },
  );
}

const newTick = (itemId: string, season: number, number: number) => ({
  id: crypto.randomUUID(),
  itemId,
  season,
  number,
  watchedAt: new Date(),
});

export async function toggleEpisode(
  userId: string,
  data: { itemId: string; season: number; number: number; watched?: boolean },
): Promise<{ watched: boolean; links: LinkOutcome }> {
  const show = await requireShow(userId, data.itemId);
  const thisEpisode = and(
    eq(watchedEpisodes.itemId, data.itemId),
    eq(watchedEpisodes.season, data.season),
    eq(watchedEpisodes.number, data.number),
  );

  const { result, finished } = await changeTicks(data.itemId, async (tx) => {
    let watched = data.watched;
    if (watched === undefined) {
      const existing = await tx
        .select({ id: watchedEpisodes.id })
        .from(watchedEpisodes)
        .where(thisEpisode)
        .limit(1);
      watched = existing.length === 0;
    }
    if (watched) {
      const ticked = await insertWatchedInChunks(tx, [
        newTick(data.itemId, data.season, data.number),
      ]);
      return { watched, ticked, changed: ticked.length > 0 };
    }
    const gone = await tx
      .delete(watchedEpisodes)
      .where(thisEpisode)
      .returning({ id: watchedEpisodes.id });
    return { watched, ticked: [], changed: gone.length > 0 };
  });

  const { watched, ticked, changed } = result;
  const entry = changed
    ? ({
        action: watched ? "watched" : "unwatched",
        detail: `S${data.season}E${data.number}`,
      } as const)
    : null;
  return { watched, links: await afterEpisodes(userId, show, ticked, finished, entry) };
}

export async function setSeasonWatched(
  userId: string,
  data: { itemId: string; season: number; numbers: number[]; watched: boolean },
): Promise<{ links: LinkOutcome }> {
  const show = await requireShow(userId, data.itemId);
  if (data.numbers.length === 0) return { links: { applied: [], suggestions: [] } };

  const { result, finished } = await changeTicks(data.itemId, async (tx) => {
    if (data.watched) {
      const numbers = [...new Set(data.numbers)];
      const ticked = await insertWatchedInChunks(
        tx,
        numbers.map((number) => newTick(data.itemId, data.season, number)),
      );
      return { ticked, changed: ticked.length > 0 };
    }
    const gone = await tx
      .delete(watchedEpisodes)
      .where(
        and(
          eq(watchedEpisodes.itemId, data.itemId),
          eq(watchedEpisodes.season, data.season),
          inArray(watchedEpisodes.number, data.numbers),
        ),
      )
      .returning({ id: watchedEpisodes.id });
    return { ticked: [], changed: gone.length > 0 };
  });

  const action = data.watched ? "watched" : "unwatched";
  const detail = data.season === 0 ? "Specials" : `Season ${data.season}`;
  const entry = result.changed ? ({ action, detail } as const) : null;
  return { links: await afterEpisodes(userId, show, result.ticked, finished, entry) };
}

/** Mark every TMDB episode watched, or clear all ticks. Also sets show status. */
export async function setShowWatched(
  userId: string,
  data: { itemId: string; watched: boolean },
): Promise<{ links: LinkOutcome }> {
  const target = await requireShow(userId, data.itemId);

  if (!data.watched) {
    // With no ticks left this also puts the series back to "to try".
    const { was } = await changeTicks(data.itemId, (tx) =>
      tx.delete(watchedEpisodes).where(eq(watchedEpisodes.itemId, data.itemId)),
    );
    const entry = was !== "to_try" ? ({ action: "reverted" } as const) : null;
    return { links: await afterEpisodes(userId, target, [], false, entry) };
  }

  // Ask TMDB before holding anything.
  const all = await everyEpisode(target.item.tmdbId);
  const { result: ticked, finished } = await changeTicks(
    data.itemId,
    (tx) =>
      insertWatchedInChunks(
        tx,
        all.map((e) => newTick(data.itemId, e.season, e.number)),
      ),
    { done: true },
  );
  // A show with no episode list has nothing for a habit to count, but it is still finished.
  return { links: await afterEpisodes(userId, target, ticked, finished, null) };
}

/** Every episode TMDB lists for a show, once each. Empty when it knows none. */
async function everyEpisode(tmdbId: number | null): Promise<{ season: number; number: number }[]> {
  const show = tmdbId != null ? await tmdbShow(String(tmdbId)) : null;
  if (!show?.seasons) return [];
  const seasons = await Promise.all(
    show.seasons.map((s) =>
      tmdbFetch<{ episodes?: TmdbEpisode[] }>(`tv/${tmdbId}/season/${s.season_number}`),
    ),
  );
  const found = new Map<string, { season: number; number: number }>();
  show.seasons.forEach((s, i) => {
    for (const e of seasons[i]?.episodes ?? [])
      found.set(`${s.season_number}:${e.episode_number}`, {
        season: s.season_number,
        number: e.episode_number,
      });
  });
  return [...found.values()];
}
