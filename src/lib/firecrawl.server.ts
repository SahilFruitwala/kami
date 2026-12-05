/**
 * Firecrawl client: page metadata for link previews when a site blocks a
 * plain fetch.
 *
 * Kept free of DB / framework imports so it can be unit-tested
 * (tests/firecrawl.test.mjs).
 */

import { PageReadError, parseRetryAfter } from "./page-read-error.ts";

const FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v2/scrape";
/** Reuse a Firecrawl-cached copy of the page up to this old (2 days). */
const DEFAULT_MAX_AGE_MS = 172_800_000;
/** Firecrawl scrapes can take a while (JS rendering). */
const TIMEOUT_MS = 90_000;

/** A Firecrawl failure, with a user-safe message and an HTTP status. */
export class FirecrawlError extends PageReadError {
  constructor(message: string, status?: number, retryAfterMs?: number) {
    super(message, status, retryAfterMs);
    this.name = "FirecrawlError";
  }
}

export { parseRetryAfter };

export function firecrawlApiKey(): string | null {
  return process.env.FIRECRAWL_API_KEY?.trim() || null;
}

/**
 * POST a JSON body to Firecrawl and return the parsed payload. Upstream
 * errors become `FirecrawlError`s with user-safe messages.
 */
async function firecrawlPost(url: string, body: unknown, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  const key = firecrawlApiKey();
  if (!key) throw new FirecrawlError("Firecrawl is not configured on this server.", 503);

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new FirecrawlError(
      timedOut ? "Firecrawl took too long to answer. Try again." : "Could not reach Firecrawl.",
      504,
    );
  }

  const payload: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    // Never echo upstream auth errors (they'd reveal key state to users).
    if (res.status === 401) {
      throw new FirecrawlError("Firecrawl rejected the server's API key.", 502);
    }
    // 403 is Firecrawl refusing the site (e.g. reddit.com), not the key.
    if (res.status === 403) {
      throw new FirecrawlError("Firecrawl can't read pages on this site.", 422);
    }
    if (res.status === 402) throw new FirecrawlError("Firecrawl credits are used up.", 502);
    if (res.status === 429) {
      throw new FirecrawlError(
        "Firecrawl is rate limiting — try again shortly.",
        429,
        parseRetryAfter(res.headers.get("retry-after")),
      );
    }
    const upstream =
      payload &&
      typeof payload === "object" &&
      typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : `Firecrawl request failed (${res.status}).`;
    throw new FirecrawlError(upstream.slice(0, 300), 502);
  }
  return payload;
}

type PageMetadata = {
  title?: string;
  imageUrl?: string;
  description?: string;
  siteName?: string;
};

/** Pull title / image / description out of a scrape response's `metadata`. */
function parseMetadataResponse(payload: unknown): PageMetadata {
  const data = (payload as { data?: { metadata?: Record<string, unknown> } } | null)?.data;
  const m = data?.metadata ?? {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return {
    title: str(m["og:title"]) ?? str(m.ogTitle) ?? str(m.title),
    imageUrl: str(m["og:image"]) ?? str(m.ogImage),
    description: str(m["og:description"]) ?? str(m.ogDescription) ?? str(m.description),
    siteName: str(m["og:site_name"]) ?? str(m.ogSiteName),
  };
}

/** Read a page's title / image / description through Firecrawl (JS-rendered, bot-friendly). */
export async function readPageMetadata(url: string): Promise<PageMetadata> {
  return parseMetadataResponse(
    await firecrawlPost(
      FIRECRAWL_SCRAPE_URL,
      { url, onlyMainContent: true, maxAge: DEFAULT_MAX_AGE_MS, formats: ["markdown"] },
      30_000,
    ),
  );
}
