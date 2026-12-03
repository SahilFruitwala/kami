import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeDeskStats } from "@/lib/desk-stats";

const now = new Date(2026, 5, 15, 14, 0, 0);
const today = new Date(2026, 5, 15, 9, 0, 0).getTime();
const lastWeek = new Date(2026, 5, 8, 9, 0, 0).getTime();

describe("computeDeskStats", () => {
  it("counts inbox, archive, highlights and today's minutes in one pass", () => {
    const library = [
      { savedAt: today, archived: false, readingMinutes: 5, highlights: [{}, {}] },
      { savedAt: today, archived: true, readingMinutes: 3, highlights: [] },
      { savedAt: lastWeek, archived: false, readingMinutes: 20 },
    ];
    assert.deepEqual(computeDeskStats(library, now), {
      total: 3,
      inbox: 2,
      archived: 1,
      vaultCount: 2,
      minutesToday: 8,
    });
  });

  it("reuses the result for the same snapshot and day, and recomputes on a new day", () => {
    const library = [{ savedAt: today, archived: false, readingMinutes: 4 }];
    const first = computeDeskStats(library, now);
    assert.equal(computeDeskStats(library, now), first);
    const tomorrow = new Date(2026, 5, 16, 9, 0, 0);
    assert.equal(computeDeskStats(library, tomorrow).minutesToday, 0);
  });
});
