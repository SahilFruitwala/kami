/** Dates for `articles.archived_at`. Pure. */

/** The oldest a queued change can be: the outbox drops anything past this (`sync-queue.ts`). */
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;

/**
 * When an article being archived now was archived by the reader: `agoMs` before
 * this request, for a change made offline. Never in the future, older than the
 * outbox keeps, or before the article was saved; now when the client says nothing.
 */
export function archivedAgo(agoMs: number | undefined, savedAt: Date, now = Date.now()): Date {
  const age = Math.min(Math.max(agoMs ?? 0, 0), MAX_AGE_MS);
  return new Date(Math.min(now, Math.max(now - age, savedAt.getTime())));
}

/**
 * The archive date an item brings with it (a restored backup), or null when it
 * has none: when something was archived elsewhere is never guessed.
 */
export function knownArchiveDate(
  item: { archived: boolean; archivedAt?: number | null },
  now = Date.now(),
): Date | null {
  if (!item.archived || item.archivedAt == null || item.archivedAt <= 0) return null;
  return new Date(Math.min(item.archivedAt, now));
}
