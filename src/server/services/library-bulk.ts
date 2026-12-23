import "@tanstack/react-start/server-only";
import { and, eq, or } from "drizzle-orm";
import type { z } from "zod";
import type { bulkSaveBody } from "@/lib/api/schemas/library";
import type { BulkSaveLinksResult } from "@/lib/api/types";
import { invalidateUserCache } from "@/lib/cache.server.ts";
import { getDb } from "@/lib/db.server";
import { articles } from "@/lib/schema";
import type { Article, ExtractResult } from "@/lib/article-types";
import { uid } from "@/lib/id";
import { NOT_REACHED, OUT_OF_TIME, TOO_LONG, unreadReason } from "@/lib/bulk-reasons";
import {
  LIBRARY_LIMITS,
  articleToItem,
  cleanTags,
  clampLibraryItem,
  type LibraryItem,
} from "@/lib/library-item";
import { ownedFolderId } from "@/lib/library-rows.server.ts";
import { notFound } from "@/server/http";

/** Bulk extraction budgets: per-URL soft timeout, worker concurrency, and an
 *  overall deadline after which remaining URLs fall back to empty stubs (the
 *  reader upgrades those on open). Keeps bulk responsive without risking the
 *  function timeout for large batches of slow pages. */
const BULK_EXTRACT_CONCURRENCY = 5;
const BULK_PER_URL_MS = 8000;
const BULK_DEADLINE_MS = 25000;

/** Race a promise against a timeout; resolves to `late` then, and null on rejection. */
function bulkSettled<T, L>(promise: Promise<T>, ms: number, late: L): Promise<T | L | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(late), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/**
 * Bulk save links with titles fetched up front: each URL is extracted (bounded
 * concurrency + budgets) so library cards show the real title/excerpt/cover
 * immediately. URLs that fail, time out, or fall past the deadline are stored
 * as empty-body stubs — the reader lazy-extracts those on open — and listed in
 * `unread` with the reason. Dedupes against the caller's existing library by
 * URL; an article already there keeps its own folder and tags. Sending the same
 * links again is safe: what the first request saved comes back in `skipped`.
 */
export async function bulkSaveLinks(
  userId: string,
  data: z.output<typeof bulkSaveBody>,
  /** Reads one page; tests pass their own so they stay off the network. */
  extract?: (url: string) => Promise<ExtractResult>,
): Promise<BulkSaveLinksResult> {
  const { assertPublicHttpUrl } = await import("@/lib/safe-url.ts");
  const read = extract ?? (await import("@/lib/extract.server.ts")).extractArticleFromUrl;
  const db = await getDb();
  const saved: LibraryItem[] = [];
  const skipped: string[] = [];
  const errors: BulkSaveLinksResult["errors"] = [];
  const unread: NonNullable<BulkSaveLinksResult["unread"]> = [];

  // Before anything is fetched or stored: better to say so than to file fifty
  // articles nowhere.
  const folderId = await ownedFolderId(db, userId, data.folderId ?? null);
  if (data.folderId && !folderId) {
    throw notFound("That folder isn't in your library any more. Choose another one.");
  }
  const tags = cleanTags(data.tags ?? []);

  // Phase 1 — validate + dedupe + skip already-saved (cheap sequential queries).
  type Pending = { raw: string; href: string; host: string; index: number };
  const seen = new Set<string>();
  const pending: Pending[] = [];
  const urls = data.urls.filter((u) => u.trim());
  const now = Date.now();
  for (let idx = 0; idx < urls.length; idx += 1) {
    const raw = urls[idx]!;
    let pageUrl: URL;
    try {
      if (raw.trim().length > LIBRARY_LIMITS.url) throw new Error(TOO_LONG);
      pageUrl = assertPublicHttpUrl(raw);
    } catch (err) {
      errors.push({ url: raw, error: err instanceof Error ? err.message : "Invalid URL." });
      continue;
    }
    const href = pageUrl.href;
    const repeated = seen.has(href);
    seen.add(href);
    const existing = repeated
      ? []
      : await db
          .select({ id: articles.id })
          .from(articles)
          .where(
            and(
              eq(articles.userId, userId),
              or(eq(articles.url, href), eq(articles.canonicalUrl, href)),
            ),
          )
          .limit(1);
    if (repeated || existing[0]) {
      skipped.push(raw);
      continue;
    }
    pending.push({ raw, href, host: pageUrl.hostname.replace(/^www\./, ""), index: idx });
  }

  // Each URL costs one extraction against the user's budget.
  if (pending.length > 0) {
    const { enforceRateLimit } = await import("@/lib/rate-limit.server.ts");
    await enforceRateLimit(userId, "extract", pending.length);
  }

  // Phase 2 — extract clean copies with bounded concurrency. Past the
  // overall deadline, remaining URLs keep null (stub fallback below).
  const found: Array<Article | null> = new Array(pending.length).fill(null);
  const reasons: string[] = new Array(pending.length).fill(OUT_OF_TIME);
  const deadline = Date.now() + BULK_DEADLINE_MS;
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < pending.length) {
      const slot = cursor;
      cursor += 1;
      const job = pending[slot]!;
      if (Date.now() > deadline) return;
      const result = await bulkSettled(read(job.href), BULK_PER_URL_MS, "late" as const);
      if (result === "late") continue;
      if (result?.ok) found[slot] = result.article;
      else reasons[slot] = result ? unreadReason(result.error) : NOT_REACHED;
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(BULK_EXTRACT_CONCURRENCY, pending.length) }, () => worker()),
  );

  /** The stored row, or null when the article turned out to be there already. */
  async function insertNew(item: LibraryItem): Promise<LibraryItem | null> {
    // Conflict-tolerant: a URL whose canonical form was already saved (or that
    // two inputs resolved to) is skipped instead of aborting the batch with a
    // unique violation after earlier rows were committed. An id owned by
    // another user gets a fresh id and one retry.
    for (const id of [item.id, uid()]) {
      const inserted = await db
        .insert(articles)
        .values({
          id,
          userId,
          url: item.url,
          canonicalUrl: item.canonicalUrl,
          title: item.title,
          author: item.author,
          siteName: item.siteName,
          source: item.source,
          wordCount: item.wordCount,
          readingMinutes: item.readingMinutes,
          excerpt: item.excerpt,
          contentHtml: item.contentHtml,
          heroImage: item.heroImage,
          published: item.published,
          savedAt: new Date(item.savedAt),
          archived: false,
          favorited: false,
          note: "",
          folderId: item.folderId,
          tags: item.tags,
          highlights: [],
        })
        .onConflictDoNothing()
        .returning({ id: articles.id });
      if (inserted[0]) return { ...item, id };
      const dup = await db
        .select({ id: articles.id })
        .from(articles)
        .where(
          and(
            eq(articles.userId, userId),
            or(eq(articles.canonicalUrl, item.canonicalUrl), eq(articles.url, item.url)),
          ),
        )
        .limit(1);
      if (dup[0]) return null;
    }
    throw new Error("No free id for the new article.");
  }

  // Phase 3 — insert rows sequentially. Invalidate in `finally` so rows
  // committed before an unexpected error still show up on next read.
  try {
    for (let slot = 0; slot < pending.length; slot += 1) {
      const job = pending[slot]!;
      const article: Article = found[slot] ?? {
        url: job.href,
        canonicalUrl: job.href,
        title: job.host,
        author: "",
        siteName: job.host,
        published: null,
        excerpt: "",
        contentHtml: "",
        wordCount: 0,
        readingMinutes: 1,
        source: "blog",
        heroImage: null,
      };
      // Same clamp as the single upsert, so extractor output always fits the row.
      const item = clampLibraryItem(
        articleToItem(
          { ...article, title: article.title.trim() || job.host },
          { savedAt: now - job.index },
        ),
      );
      let row: LibraryItem | null = null;
      try {
        row = await insertNew({ ...item, folderId, tags });
      } catch (err) {
        // One bad row must not hide what happened to the others.
        console.error("[bulk] insert failed:", err);
        errors.push({ url: job.raw, error: "KAMI couldn't store this one.", retry: true });
        continue;
      }
      if (!row) {
        skipped.push(job.raw);
        continue;
      }
      if (!found[slot]) unread.push({ url: job.raw, reason: reasons[slot]! });
      // Strip bodies from the response — the client row hydrates the body from
      // the DB when the work is opened, keeping bulk payloads small.
      saved.push({ ...row, contentHtml: "" });
    }
  } finally {
    if (saved.length > 0) await invalidateUserCache(userId, "library");
  }
  return { saved, skipped, errors, unread };
}
