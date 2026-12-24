import { readingDelta } from "./compass/reading.ts";

/** Whether a book moved forward, from the positions kept in `books.progress_log`. Pure. */

/** A place in a book. `total` is how many pages it had then; older marks don't say. */
type Place = { page: number | null; percent: number; total?: number | null };

/** Where the reader was just before a change, and when they made it (epoch ms). */
export type ProgressMark = Place & { at: number };

const isPages = (n: unknown) => n === null || Number.isFinite(n);

/** The log is JSON, so check each mark: one that can't be read is treated as absent. */
function isMark(m: unknown): m is ProgressMark {
  if (typeof m !== "object" || m === null) return false;
  const { at, page, percent, total } = m as Record<string, unknown>;
  return (
    Number.isInteger(at) &&
    Number.isFinite(percent) &&
    isPages(page) &&
    (total === undefined || isPages(total))
  );
}

/**
 * How much of the book is behind this place, 0 to 1. On the last page of an
 * unfinished book, the page was only cut down to a smaller page count: there,
 * the saved percent is what the reader entered.
 */
const share = (page: number, total: number, percent: number) =>
  page >= total && percent < 100 ? percent / 100 : page / total;

/**
 * Whether `to` is further on than `from`. When the page count changed between
 * them (another edition, or a count put right), page numbers don't compare, so
 * the share read does. That must differ by more than one percent and more than
 * a page of either edition, or finding the same place again could look like reading.
 */
function isFurther(from: Place, to: Place): boolean {
  if (from.page && from.total && to.page && to.total && from.total !== to.total) {
    if (from.page === to.page) return false;
    const slack = Math.max(0.01, 1 / from.total + 1 / to.total);
    const moved = share(to.page, to.total, to.percent) - share(from.page, from.total, from.percent);
    return moved > slack;
  }
  const position = (p: Place) => ({ currentPage: p.page, progressPercent: p.percent });
  return (readingDelta(position(from), position(to))?.delta ?? 0) > 0;
}

/**
 * For a book that was already finished: whether it was read again. Each stretch
 * between two finishes is judged by its ends. It starts at 0%, or at a place
 * saved straight onto the finished book. That first place may only correct the
 * finish, so it is where counting starts and never reading in itself.
 */
function readAgain(places: Place[]): boolean {
  let start: Place | null = null;
  let last: Place | null = null;
  for (const place of places) {
    if (place.percent >= 100) {
      if (start && last && isFurther(start, last)) return true;
      start = last = null;
    } else {
      start ??= place;
      last = place;
    }
  }
  return start !== null && last !== null && isFurther(start, last);
}

/**
 * Whether the book is further on now than it was at `since`. Comparing the two
 * ends, not adding up changes, is what keeps a typo put right, or a finish
 * undone, from counting as reading.
 *
 * Known limit: only what was saved since then is looked at, so a typo from
 * before it that is put right after it does count.
 */
export function movedForward(
  book: {
    status: string;
    currentPage: number | null;
    pageCount: number | null;
    progressPercent: number;
    /** Straight from the database, so anything at all. */
    progressLog: unknown;
  },
  since: number,
): boolean {
  const log: unknown[] = Array.isArray(book.progressLog) ? book.progressLog : [];
  const marks = log.filter(isMark).filter((m) => m.at >= since);
  const first = marks[0];
  if (!first) return false;
  const now = { page: book.currentPage, percent: book.progressPercent, total: book.pageCount };
  if (first.percent >= 100) return readAgain([...marks, now]);
  if (book.status === "done") return true;
  // A finish undone by hand keeps 100% as a stand-in until a real place is saved.
  return now.percent < 100 && isFurther(first, now);
}
