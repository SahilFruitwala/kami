import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db.server";

/**
 * Fixed-window, per-user rate limits backed by the `rate_limits` table
 * (migration 0003). Guards the endpoints that make outbound requests on the
 * user's behalf — article extraction, TMDB / Open Library / link-preview
 * lookups and the image proxy — so one account can't turn the server into an
 * open fetcher or burn third-party API quotas.
 *
 * One row per (bucket, user): the row is reset when a new window starts, so
 * the table stays bounded by users × buckets.
 */

const RATE_LIMITS = {
  /** Page extraction (single save, manual import, bulk save — cost per URL). */
  extract: { limit: 120, windowSeconds: 600 },
  /** Reading the text in an article's images (server CPU, about 30s at most a call). */
  ocr: { limit: 30, windowSeconds: 600 },
  /** Metadata lookups: TMDB search/providers/seasons, Open Library, link preview. */
  lookup: { limit: 240, windowSeconds: 60 },
  /** Google Places searches: billed per request, so far tighter than `lookup`. */
  places: { limit: 60, windowSeconds: 3600 },
  /** Authenticated image proxy (a shelf grid loads many covers at once). */
  image: { limit: 600, windowSeconds: 60 },
  /** Images the proxy newly copies into R2 on view (saves warm theirs without it). */
  imageStore: { limit: 300, windowSeconds: 3600 },
  /** Library AI calls: summaries, tags, suggestions (one model call each). */
  ai: { limit: 300, windowSeconds: 3600 },
  /** Create audio (each start can spend Deepgram credit on a whole article). */
  narration: { limit: 30, windowSeconds: 3600 },
  /** Rows added by read-later imports (no outbound fetches, so a generous budget; dry runs cost a tenth). */
  import: { limit: 20_000, windowSeconds: 3600 },
  /** EPUB downloads and sends to Kindle (each fetches images; a send uses the mail quota). */
  kindle: { limit: 40, windowSeconds: 3600 },
  /** Join codes looked up or used, right or wrong (joining from a link takes two). */
  join: { limit: 20, windowSeconds: 600 },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

/**
 * Buckets that spend paid third-party credits (model tokens, Deepgram, Google Places) or
 * our storage. If the limiter itself is down these fail *closed*: a database
 * blip must not become an unmetered window on someone else's bill. Everything
 * else fails open so normal reading/saving keeps working (a refused
 * `imageStore` still shows the image; it just isn't kept). `join` is here so
 * codes can't be guessed while the limiter is down.
 */
const FAIL_CLOSED: ReadonlySet<RateLimitBucket> = new Set([
  "ai",
  "narration",
  "places",
  "imageStore",
  "kindle",
  "join",
]);

export class RateLimitError extends Error {
  readonly status = 429;
  constructor(readonly retryAfterSeconds: number) {
    super("Too many requests — please wait a moment and try again.");
    this.name = "RateLimitError";
  }
}

/** Pure window math, exported for tests. */
export function windowStart(nowSeconds: number, windowSeconds: number): number {
  return Math.floor(nowSeconds / windowSeconds) * windowSeconds;
}

/**
 * Count `cost` requests against `bucket` for `userId`; throws
 * `RateLimitError` once the window's budget is exceeded. Database errors fail
 * open (logged) so a transient blip never blocks normal use — except for the
 * buckets in `FAIL_CLOSED`.
 */
export async function enforceRateLimit(
  userId: string,
  bucket: RateLimitBucket,
  cost = 1,
): Promise<void> {
  const { limit, windowSeconds } = RATE_LIMITS[bucket];
  const now = Math.floor(Date.now() / 1000);
  const start = windowStart(now, windowSeconds);
  const key = `${bucket}:${userId}`;

  let used: number;
  try {
    const db = await getDb();
    const result = await db.execute<{ count: number }>(sql`
      insert into rate_limits (key, count, window_start)
      values (${key}, ${cost}, ${start})
      on conflict (key) do update set
        count = case
          when rate_limits.window_start = excluded.window_start
            then rate_limits.count + excluded.count
          else excluded.count
        end,
        window_start = excluded.window_start
      returning count
    `);
    used = Number(result.rows[0]?.count ?? 0);
  } catch (err) {
    if (FAIL_CLOSED.has(bucket)) {
      console.error(`[rate-limit] check failed, refusing "${bucket}" request:`, err);
      throw new RateLimitError(60);
    }
    console.warn("[rate-limit] check failed, allowing request:", err);
    return;
  }

  if (used > limit) throw new RateLimitError(start + windowSeconds - now);
}
