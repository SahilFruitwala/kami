import { ApiError } from "@/lib/api/client";
import type { BulkSaveBody } from "@/lib/api/library";
import type { BulkSaveLinksResult } from "@/lib/api/types";
import { TOO_LONG } from "@/lib/bulk-reasons";
import { LIBRARY_LIMITS, type LibraryItem } from "@/lib/library-item";

/**
 * Saving many links: what to send, and what became of each one. No React, no
 * store, no toasts, so every outcome can be tested on its own. The screens read
 * it through `useBulkSave`.
 */

/** Links per request — extraction makes each call slower than a plain save, so
 *  large batches go out in chunks with progress between them. */
export const BULK_CHUNK = 10;

/** `title` is only for showing: the saved article gets the page's own. */
export type BulkLink = { url: string; title?: string };

export type BulkTarget = { folderId: string | null; tags: string[] };

export type BulkOutcome = BulkLink & {
  /**
   * - `saved`: with its text
   * - `unread`: saved as a link, as its text couldn't be read
   * - `already`: was in the library, left as it was
   * - `failed`: not saved
   */
  status: "saved" | "unread" | "already" | "failed";
  reason?: string;
  /** A failure that could go better next time. */
  retry?: boolean;
};

const UNSURE = "KAMI didn't say what became of this link. Retry to check.";
const UNREAD = "KAMI couldn't read the page's text.";

/** What one answered request says about each link it carried. */
export function outcomesOf(links: BulkLink[], result: BulkSaveLinksResult): BulkOutcome[] {
  const skipped = new Set(result.skipped);
  const errors = new Map(result.errors.map((e) => [e.url, e]));
  const unread = new Map((result.unread ?? []).map((u) => [u.url, u.reason]));
  // A server from before `unread` still returns the empty article.
  const empty = new Set(
    result.unread ? [] : result.saved.filter((i) => i.wordCount === 0).map((i) => i.url),
  );
  // Everything the answer names is accounted for. Of the rest, a saved article
  // may carry another address (after a redirect), so they count as saved only if
  // there is an article for each.
  const named = (l: BulkLink) => errors.has(l.url) || skipped.has(l.url) || unread.has(l.url);
  const silent = links.filter((l) => !named(l));
  const items = new Set(result.saved.flatMap((i) => [i.url, i.canonicalUrl]));
  const allThere = result.saved.length - unread.size >= silent.length;
  return links.map((link) => {
    const error = errors.get(link.url);
    if (error) {
      return { ...link, status: "failed", reason: error.error, retry: error.retry === true };
    }
    if (skipped.has(link.url)) return { ...link, status: "already" };
    const reason = unread.get(link.url) ?? (empty.has(hrefOf(link.url)) ? UNREAD : undefined);
    if (reason) return { ...link, status: "unread", reason };
    if (allThere || items.has(hrefOf(link.url))) return { ...link, status: "saved" };
    return { ...link, status: "failed", reason: UNSURE, retry: true };
  });
}

function hrefOf(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/** Why a whole request failed, and whether sending the next one makes sense. */
export function requestFailure(err: unknown, offline: boolean): { reason: string; stop: boolean } {
  if (offline) return { reason: "You're offline.", stop: true };
  if (!(err instanceof ApiError)) {
    return { reason: "The connection to KAMI dropped.", stop: false };
  }
  if (err.status === 401) return { reason: "You're signed out. Sign in, then retry.", stop: true };
  if (err.status === 429) {
    return { reason: "Too many links at once. Wait a few minutes, then retry.", stop: true };
  }
  // The server's own sentence about the folder.
  if (err.status === 404) return { reason: err.message, stop: true };
  if (err.status >= 500) return { reason: "KAMI had a problem saving this.", stop: false };
  return { reason: "KAMI didn't accept this request.", stop: false };
}

/**
 * Send the links chunk by chunk. A request that fails marks only its own links
 * as failed; the rest still go out, unless the reason would stop them too
 * (offline, signed out, over the limit). Then they are listed as failed without
 * being sent. Never throws.
 */
export async function runBulkSave(
  links: BulkLink[],
  target: BulkTarget,
  io: {
    send: (body: BulkSaveBody) => Promise<BulkSaveLinksResult>;
    isOffline: () => boolean;
    /** After each chunk. Returning false abandons the run (signed out). */
    onChunk: (outcomes: BulkOutcome[], saved: LibraryItem[]) => boolean;
  },
): Promise<void> {
  let stopped = "";
  for (let i = 0; i < links.length; i += BULK_CHUNK) {
    const chunk = links.slice(i, i + BULK_CHUNK);
    // A server from before per-link errors would refuse the whole chunk.
    const tooLong = chunk.filter((l) => l.url.length > LIBRARY_LIMITS.url);
    const sent = chunk.filter((l) => l.url.length <= LIBRARY_LIMITS.url);
    const outcomes: BulkOutcome[] = tooLong.map((l) => ({
      ...l,
      status: "failed",
      reason: TOO_LONG,
      retry: false,
    }));
    let saved: LibraryItem[] = [];
    if (sent.length > 0) {
      let reason = stopped;
      if (!reason) {
        try {
          const result = await io.send({
            urls: sent.map((l) => l.url),
            ...(target.folderId ? { folderId: target.folderId } : {}),
            ...(target.tags.length ? { tags: target.tags } : {}),
          });
          outcomes.push(...outcomesOf(sent, result));
          saved = result.saved;
        } catch (err) {
          const failure = requestFailure(err, io.isOffline());
          reason = failure.reason;
          if (failure.stop) stopped = reason;
        }
      }
      if (reason) {
        outcomes.push(
          ...sent.map((l): BulkOutcome => ({ ...l, status: "failed", reason, retry: true })),
        );
      }
    }
    if (!io.onChunk(outcomes, saved)) return;
  }
}

/** Put newer outcomes over older ones, link by link, keeping the order. */
export function mergeOutcomes(before: BulkOutcome[], after: BulkOutcome[]): BulkOutcome[] {
  const next = new Map(after.map((o) => [o.url, o]));
  const merged = before.map((o) => {
    const found = next.get(o.url);
    next.delete(o.url);
    return found ?? o;
  });
  return [...merged, ...next.values()];
}

export const retryable = (outcomes: BulkOutcome[]): BulkLink[] =>
  outcomes
    .filter((o) => o.status === "failed" && o.retry)
    .map(({ url, title }) => ({ url, title }));

/** Nothing left to tell the reader about. */
export const allSaved = (outcomes: BulkOutcome[]) => outcomes.every((o) => o.status === "saved");

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One line for the toast and the heading: "Saved 7 links, 2 not saved." */
export function summarize(outcomes: BulkOutcome[]): string {
  const of = (status: BulkOutcome["status"]) => outcomes.filter((o) => o.status === status).length;
  const saved = of("saved") + of("unread");
  const already = of("already");
  const failed = of("failed");
  const parts = [
    saved > 0 ? `Saved ${count(saved, "link")}` : "",
    already > 0 ? `${already} already in your library` : "",
    failed > 0 ? `${failed} not saved` : "",
  ].filter(Boolean);
  const line = parts.join(", ");
  return line ? `${line}.` : "Nothing to save.";
}
