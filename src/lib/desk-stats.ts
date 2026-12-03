import type { LibraryItem } from "@/lib/library-item.ts";

export type DeskStats = {
  total: number;
  inbox: number;
  archived: number;
  vaultCount: number;
  minutesToday: number;
};

/**
 * One pass over the library, cached per library snapshot and day. The side
 * rail and the page both read these, so they share a single computation.
 */
const cache = new WeakMap<LibraryItem[], { day: number; stats: DeskStats }>();

export function computeDeskStats(library: LibraryItem[], now = new Date()): DeskStats {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const startMs = start.getTime();
  const hit = cache.get(library);
  if (hit && hit.day === startMs) return hit.stats;
  let inbox = 0;
  let vaultCount = 0;
  let minutesToday = 0;
  for (const row of library) {
    if (!row.archived) inbox += 1;
    vaultCount += row.highlights?.length ?? 0;
    if (row.savedAt >= startMs) minutesToday += row.readingMinutes || 0;
  }
  const stats = {
    total: library.length,
    inbox,
    archived: library.length - inbox,
    vaultCount,
    minutesToday,
  };
  cache.set(library, { day: startMs, stats });
  return stats;
}
