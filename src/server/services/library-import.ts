import "@tanstack/react-start/server-only";
import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { invalidateUserCache } from "@/lib/cache.server.ts";
import { getDb } from "@/lib/db.server";
import { importLinksBody } from "@/lib/api/schemas/library";
import type { ImportLinksResult } from "@/lib/api/types";
import { articles, folders } from "@/lib/schema";
import { uid } from "@/lib/id";
import {
  cleanFolderName,
  importTags,
  planFolders,
  prepareImportLinks,
  type ImportLinksInput,
} from "@/lib/import/plan.ts";
import { LIBRARY_LIMITS as L, articleIdFromUrl, type Highlight } from "@/lib/library-item";
import { sanitizeStoredHtml } from "@/lib/library-rows.server.ts";

export { importLinksBody };
export { importTags, planFolders, prepareImportLinks };

const LOOKUP_CHUNK = 500;
const INSERT_CHUNK = 200;

function importHighlights(link: ImportLinksInput, fallbackAt: number): Highlight[] {
  return (link.highlights ?? [])
    .map((h) => ({ ...h, text: h.text.trim().slice(0, L.highlightText) }))
    .filter((h) => h.text)
    .slice(0, L.highlights)
    .map((h) => ({
      id: uid(),
      text: h.text,
      note: (h.note ?? "").trim().slice(0, L.highlightNote),
      createdAt: h.createdAt ?? fallbackAt,
      ...(h.createdAt === undefined ? { undated: true as const } : {}),
      color: "vermilion" as const,
    }));
}

/** Addresses (url or canonical) of the user's saved articles among `hrefs`. */
async function savedAddresses(userId: string, hrefs: string[]): Promise<Set<string>> {
  const db = await getDb();
  const found = new Set<string>();
  for (let i = 0; i < hrefs.length; i += LOOKUP_CHUNK) {
    const chunk = hrefs.slice(i, i + LOOKUP_CHUNK);
    const rows = await db
      .select({ url: articles.url, canonicalUrl: articles.canonicalUrl })
      .from(articles)
      .where(
        and(
          eq(articles.userId, userId),
          or(inArray(articles.url, chunk), inArray(articles.canonicalUrl, chunk)),
        ),
      );
    for (const row of rows) {
      found.add(row.url);
      found.add(row.canonicalUrl);
    }
  }
  return found;
}

/**
 * Add links from a read-later export (Pocket, Instapaper, Matter, Omnivore) as
 * link-only stubs — or with the offline body a Matter zip carries. Never
 * extracts a page and never touches the `extract` budget: the reader upgrades
 * a stub when it is opened. A URL already saved is skipped untouched, so
 * tags, highlights and notes the user has since added are never overwritten.
 */
export async function importLinks(
  userId: string,
  data: z.output<typeof importLinksBody>,
): Promise<ImportLinksResult> {
  const { enforceRateLimit } = await import("@/lib/rate-limit.server.ts");
  await enforceRateLimit(
    userId,
    "import",
    data.dryRun ? Math.ceil(data.links.length / 10) : data.links.length,
  );

  const { ready, errors, repeated } = prepareImportLinks(data.links);
  const saved = await savedAddresses(
    userId,
    ready.map((r) => r.href),
  );
  const fresh = ready.filter((r) => !saved.has(r.href));
  const warnings: string[] = [];
  let skipped = repeated + (ready.length - fresh.length);

  if (data.dryRun || fresh.length === 0) {
    return { imported: data.dryRun ? fresh.length : 0, skipped, errors, warnings };
  }

  const db = await getDb();

  // Folders: reuse by name, create within the cap, file the overflow nowhere.
  const existingFolders = await db
    .select({ id: folders.id, name: folders.name })
    .from(folders)
    .where(eq(folders.userId, userId));
  const plan = planFolders(
    fresh.map((r) => r.link.folderName),
    existingFolders,
  );
  const folderIds = new Map(existingFolders.map((f) => [f.name.toLowerCase(), f.id]));
  if (plan.create.length > 0) {
    const created = plan.create.map((name) => ({ id: uid(), userId, name }));
    await db.insert(folders).values(created);
    for (const f of created) folderIds.set(f.name.toLowerCase(), f.id);
  }
  const folderFor = (name: string | undefined): string | null =>
    folderIds.get(cleanFolderName(name).toLowerCase()) ?? null;
  const unfiledCount = fresh.filter((r) =>
    plan.unfiled.has(cleanFolderName(r.link.folderName).toLowerCase()),
  ).length;
  if (unfiledCount > 0) {
    warnings.push(
      `${unfiledCount} ${unfiledCount === 1 ? "link" : "links"} left unfiled: the ${L.folders}-folder limit was reached.`,
    );
  }

  const { articleFromLinkOnly } = await import("@/lib/extract.server.ts");
  const { countWords, excerptOf, textFromHtml } = await import("@/lib/article-build.server.ts");
  const now = Date.now();
  const rows: (typeof articles.$inferInsert)[] = [];
  for (const { link, href, index } of fresh) {
    const stub = articleFromLinkOnly(href, link.title?.trim().slice(0, L.title));
    const savedAt = Math.min(link.savedAt ?? now - index, now);
    const body = link.contentHtml ? await sanitizeStoredHtml(link.contentHtml, href) : "";
    const text = body ? textFromHtml(body) : "";
    const words = countWords(text);
    const usesBody = words > 0;
    rows.push({
      id: articleIdFromUrl(href),
      userId,
      url: href,
      canonicalUrl: href,
      title: stub.title.slice(0, L.title),
      author: (link.author ?? "").trim().slice(0, L.author),
      siteName: stub.siteName.slice(0, L.siteName),
      source: "blog",
      wordCount: usesBody ? words : stub.wordCount,
      readingMinutes: usesBody ? Math.max(1, Math.round(words / 200)) : stub.readingMinutes,
      excerpt: usesBody ? excerptOf(text).slice(0, L.excerpt) : stub.excerpt,
      contentHtml: usesBody ? body : stub.contentHtml,
      heroImage: null,
      published: null,
      savedAt: new Date(savedAt),
      // These exports don't say when, so `archivedAt` stays unknown.
      archived: link.archived ?? false,
      favorited: link.favorited ?? false,
      note: "",
      folderId: folderFor(link.folderName),
      tags: importTags(link.tags),
      highlights: importHighlights(link, savedAt),
    });
  }

  let imported = 0;
  try {
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      imported += await insertRows(userId, rows.slice(i, i + INSERT_CHUNK));
    }
  } finally {
    if (imported > 0) await invalidateUserCache(userId, "library");
  }
  skipped += rows.length - imported;
  return { imported, skipped, errors, warnings };
}

/**
 * Insert a batch, tolerating conflicts: a URL saved by a concurrent request is
 * skipped, and an id owned by another account (ids derive from the URL) gets
 * one retry under a fresh id. Returns how many rows went in.
 */
async function insertRows(userId: string, rows: (typeof articles.$inferInsert)[]): Promise<number> {
  const db = await getDb();
  const insert = async (batch: typeof rows) =>
    db.insert(articles).values(batch).onConflictDoNothing().returning({ id: articles.id });

  const first = await insert(rows);
  const landed = new Set(first.map((r) => r.id));
  const missed = rows.filter((r) => !landed.has(r.id));
  if (missed.length === 0) return first.length;

  const present = await savedAddresses(
    userId,
    missed.map((r) => r.canonicalUrl),
  );
  const retry = missed
    .filter((r) => !present.has(r.canonicalUrl))
    .map((r) => ({ ...r, id: uid() }));
  if (retry.length === 0) return first.length;
  const second = await insert(retry);
  return first.length + second.length;
}
