import type { z } from "zod";
import type { importLinksBody } from "@/lib/api/schemas/library";
import type { importMoviesBody } from "@/lib/api/schemas/shelves";
import type { LookupResult } from "@/lib/api/types";
import { LIBRARY_LIMITS as L, normalizeTag } from "@/lib/library-item";
import { normalizeTitle } from "@/lib/normalize-title.ts";
import { assertPublicHttpUrl } from "@/lib/safe-url.ts";

/**
 * Pure planning steps of the import bridges, split from the services so they
 * run (and are tested) without a database: address normalization, folder
 * allocation, tag clamping, and the TMDB match / skip decisions.
 */

export type ImportLinksInput = z.output<typeof importLinksBody>["links"][number];
type MovieImportRow = z.output<typeof importMoviesBody>["movies"][number];

const tmdbIdOf = (hit: LookupResult): number | null => {
  const n = Number.parseInt(hit.metadata.tmdbId ?? "", 10);
  return Number.isFinite(n) ? n : null;
};

/**
 * Normalize every address and split off the unsaveable ones. Addresses that
 * repeat inside the request (same normalized URL) keep their first row.
 */
export function prepareImportLinks(links: ImportLinksInput[]) {
  const ready: { link: ImportLinksInput; href: string; index: number }[] = [];
  const errors: { url: string; error: string }[] = [];
  const seen = new Set<string>();
  let repeated = 0;
  links.forEach((link, index) => {
    let href: string;
    try {
      href = assertPublicHttpUrl(link.url).href;
    } catch (err) {
      errors.push({
        url: link.url.slice(0, 200),
        error: err instanceof Error ? err.message : "That URL can't be saved.",
      });
      return;
    }
    if (seen.has(href)) {
      repeated += 1;
      return;
    }
    seen.add(href);
    ready.push({ link, href, index });
  });
  return { ready, errors, repeated };
}

/** A folder name as it will be stored: single-spaced and within the name limit. */
export const cleanFolderName = (raw: string | undefined) =>
  raw?.trim().replace(/\s+/g, " ").slice(0, L.folderName).trim() ?? "";

/**
 * Which folder names to create and which to leave unfiled, given the folders
 * the user already has and the account cap. Names match case-insensitively
 * (as `addLibraryFolder` does) and are cut to the folder-name limit.
 */
export function planFolders(
  wanted: (string | undefined)[],
  existing: { name: string }[],
  limit: number = L.folders,
) {
  const known = new Set(existing.map((f) => f.name.toLowerCase()));
  const create: string[] = [];
  const unfiled = new Set<string>();
  let room = Math.max(0, limit - existing.length);
  for (const raw of wanted) {
    const name = cleanFolderName(raw);
    if (!name) continue;
    const key = name.toLowerCase();
    if (known.has(key) || unfiled.has(key)) continue;
    if (room > 0) {
      room -= 1;
      known.add(key);
      create.push(name);
    } else unfiled.add(key);
  }
  return { create, unfiled };
}

/** The clamped tag list: trimmed, de-duplicated case-insensitively, capped. */
export function importTags(tags: string[] | undefined): string[] {
  const out = new Map<string, string>();
  for (const raw of tags ?? []) {
    const tag = normalizeTag(raw);
    if (tag && !out.has(tag.toLowerCase())) out.set(tag.toLowerCase(), tag);
  }
  return [...out.values()].slice(0, L.tags);
}

/**
 * Pick the TMDB hit for a film named `title` (released `year`), or null.
 * Prefers the release year (an exact title among those first); otherwise an
 * exact normalized title, nearest to `year` when several share it. Anything
 * else is "unmatched" rather than a guess.
 */
export function pickTmdbMovie(
  results: LookupResult[],
  title: string,
  year?: number,
): LookupResult | null {
  const wanted = normalizeTitle(title);
  const exact = (r: LookupResult) => normalizeTitle(r.title) === wanted;
  const yearOf = (r: LookupResult) => Number.parseInt(r.metadata.year ?? "", 10);

  if (year) {
    // A same-year hit with a different title is only trusted when the titles
    // overlap or TMDB ranked it first — fuzzy search otherwise surfaces
    // unrelated films from that year.
    const close = (r: LookupResult) => {
      const got = normalizeTitle(r.title);
      return got.length > 0 && (got.includes(wanted) || wanted.includes(got));
    };
    const sameYear = results.filter((r) => yearOf(r) === year);
    const hit =
      sameYear.find(exact) ??
      sameYear.find(close) ??
      (results[0] && yearOf(results[0]) === year ? results[0] : undefined);
    if (hit) return hit;
  }
  const named = results.filter(exact);
  if (year && named.length > 1) {
    const gap = (r: LookupResult) =>
      Number.isFinite(yearOf(r)) ? Math.abs(yearOf(r) - year) : Number.POSITIVE_INFINITY;
    return [...named].sort((a, b) => gap(a) - gap(b))[0] ?? null;
  }
  return named[0] ?? null;
}

/** Most TMDB searches in flight at once; a request stays well inside the lookup rate limit. */
const MATCH_CONCURRENCY = 4;

/** Movies already on the shelf, by the two keys the unique indexes use. */
export type ShelvedMovies = { titles: Set<string>; tmdbIds: Set<number> };

/**
 * Decide, for each film, whether it is already shelved, matches TMDB, or is
 * unmatched. Pure apart from `match` (TMDB), so it runs offline in tests.
 * Titles/ids already shelved are skipped without a search where possible, and
 * nothing here ever changes an existing row — status and rating stay put.
 */
export async function resolveMovieImport(
  rows: MovieImportRow[],
  shelved: ShelvedMovies,
  match: (title: string, year?: number) => Promise<LookupResult | null>,
) {
  // Same title+year twice in one request: keep the first.
  const seenInRequest = new Set<string>();
  const queue: MovieImportRow[] = [];
  let skipped = 0;
  for (const row of rows) {
    const key = `${normalizeTitle(row.title)}\u0000${row.year ?? ""}`;
    if (seenInRequest.has(key) || shelved.titles.has(normalizeTitle(row.title))) {
      skipped += 1;
      continue;
    }
    seenInRequest.add(key);
    queue.push(row);
  }

  const hits: (LookupResult | null)[] = new Array(queue.length).fill(null);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(MATCH_CONCURRENCY, queue.length) }, async () => {
      while (cursor < queue.length) {
        const slot = cursor++;
        const row = queue[slot]!;
        hits[slot] = await match(row.title, row.year);
      }
    }),
  );

  const matched: { row: MovieImportRow; hit: LookupResult; tmdbId: number | null }[] = [];
  const unmatched: { title: string; year?: number }[] = [];
  const claimedIds = new Set(shelved.tmdbIds);
  const claimedTitles = new Set(shelved.titles);
  queue.forEach((row, i) => {
    const hit = hits[i];
    if (!hit) {
      unmatched.push({ title: row.title, year: row.year });
      return;
    }
    const tmdbId = tmdbIdOf(hit);
    const title = normalizeTitle(hit.title);
    if ((tmdbId != null && claimedIds.has(tmdbId)) || claimedTitles.has(title)) {
      skipped += 1;
      return;
    }
    if (tmdbId != null) claimedIds.add(tmdbId);
    claimedTitles.add(title);
    matched.push({ row, hit, tmdbId });
  });
  return { matched, skipped, unmatched, searched: queue.length };
}
