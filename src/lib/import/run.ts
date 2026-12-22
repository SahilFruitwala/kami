import { ApiError } from "@/lib/api/client";
import type { ImportLinksResult, ImportMoviesResult } from "@/lib/api/types";
import type { ImportLink, ImportMovie } from "./types.ts";

/** Rows per commit request: small enough to show progress and stay inside a function timeout. */
export const LINK_COMMIT_CHUNK = 500;
/** Rows per dry-run request (reads only). */
export const LINK_PREVIEW_CHUNK = 2000;
/** Films per request: each is a TMDB search, and lookups are limited to 240 a minute. */
export const MOVIE_CHUNK = 100;
/** Keep request bodies (Matter zips carry article HTML) well under host body limits. */
const MAX_BODY_BYTES = 3_000_000;

/** Split links into requests of at most `rows` rows and ~3 MB of article HTML. */
export function chunkLinks(links: ImportLink[], rows: number): ImportLink[][] {
  const chunks: ImportLink[][] = [];
  let current: ImportLink[] = [];
  let bytes = 0;
  for (const link of links) {
    const size = (link.contentHtml?.length ?? 0) + 500;
    if (current.length > 0 && (current.length >= rows || bytes + size > MAX_BODY_BYTES)) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(link);
    bytes += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export type LinkTotals = {
  imported: number;
  skipped: number;
  errors: number;
  warnings: string[];
};

/** Run `send` over the chunks in order, summing the results; `onProgress` gets rows done so far. */
export async function runLinkImport(
  links: ImportLink[],
  opts: {
    dryRun: boolean;
    send: (chunk: ImportLink[], dryRun: boolean) => Promise<ImportLinksResult>;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<LinkTotals> {
  const totals: LinkTotals = { imported: 0, skipped: 0, errors: 0, warnings: [] };
  let done = 0;
  for (const chunk of chunkLinks(links, opts.dryRun ? LINK_PREVIEW_CHUNK : LINK_COMMIT_CHUNK)) {
    const res = await opts.send(chunk, opts.dryRun);
    totals.imported += res.imported;
    totals.skipped += res.skipped;
    totals.errors += res.errors.length;
    for (const w of res.warnings ?? []) if (!totals.warnings.includes(w)) totals.warnings.push(w);
    done += chunk.length;
    opts.onProgress?.(done, links.length);
  }
  return totals;
}

export type MovieTotals = { imported: number; skipped: number; unmatched: number };

const RATE_LIMIT_RETRIES = 6;
const RATE_LIMIT_WAIT_MS = 20_000;

/**
 * Run films through the import endpoint in chunks. A 429 (TMDB lookup budget
 * spent) pauses and retries the same chunk, so a big list just takes a while.
 */
export async function runMovieImport(
  movies: ImportMovie[],
  opts: {
    dryRun: boolean;
    send: (chunk: ImportMovie[], dryRun: boolean) => Promise<ImportMoviesResult>;
    onProgress?: (done: number, total: number) => void;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<MovieTotals> {
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const totals: MovieTotals = { imported: 0, skipped: 0, unmatched: 0 };
  let done = 0;
  for (let i = 0; i < movies.length; i += MOVIE_CHUNK) {
    const chunk = movies.slice(i, i + MOVIE_CHUNK);
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await opts.send(chunk, opts.dryRun);
        totals.imported += res.imported;
        totals.skipped += res.skipped;
        totals.unmatched += res.unmatched;
        break;
      } catch (err) {
        const limited = err instanceof ApiError && err.status === 429;
        if (!limited || attempt >= RATE_LIMIT_RETRIES) throw err;
        await sleep(RATE_LIMIT_WAIT_MS);
      }
    }
    done += chunk.length;
    opts.onProgress?.(done, movies.length);
  }
  return totals;
}
