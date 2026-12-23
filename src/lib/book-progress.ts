import { readingDelta, type BookPosition } from "./compass/reading.ts";

/** Whether a book moved forward, from the positions kept in `books.progress_log`. Pure. */

/** Where the reader was just before a change, and when they made it (epoch ms). */
export type ProgressMark = { at: number; page: number | null; percent: number };

const position = (m: ProgressMark): BookPosition => ({
  currentPage: m.page,
  progressPercent: m.percent,
});

/**
 * Whether the book is further on now than it was at `since`. Comparing the two
 * ends, not adding up changes, is what keeps a typo put right, or a finish
 * undone, from counting as reading.
 */
export function movedForward(
  book: BookPosition & { status: string; progressLog: readonly ProgressMark[] | null },
  since: number,
): boolean {
  const marks = (book.progressLog ?? []).filter((m) => m.at >= since);
  const first = marks[0];
  if (!first) return false;
  if (book.status === "done") return first.percent < 100;
  // A finish undone by hand keeps 100% as a stand-in until a real place is saved.
  if (book.progressPercent >= 100) return false;
  // Read before and begun again: what counts is the distance from the new start.
  const restart = first.percent >= 100 ? marks.find((m) => m.percent === 0) : undefined;
  return (readingDelta(position(restart ?? first), book)?.delta ?? 0) > 0;
}
