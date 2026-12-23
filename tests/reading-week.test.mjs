import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { archivedAgo, knownArchiveDate } from "../src/lib/archive-date.ts";
import { movedForward } from "../src/lib/book-progress.ts";
import { addDays, dayStart, localDay } from "../src/lib/compass/dates.ts";
import { countedFromNote, weekSentence } from "../src/lib/week-words.ts";

const iso = (zone, day) => dayStart(zone, day).toISOString();

describe("dayStart", () => {
  it("is local midnight, however far from UTC", () => {
    assert.equal(iso("UTC", "2026-03-09"), "2026-03-09T00:00:00.000Z");
    assert.equal(iso("Pacific/Kiritimati", "2026-03-09"), "2026-03-08T10:00:00.000Z");
    assert.equal(iso("Pacific/Pago_Pago", "2026-03-09"), "2026-03-09T11:00:00.000Z");
    assert.equal(iso("Asia/Kathmandu", "2026-03-09"), "2026-03-08T18:15:00.000Z");
  });

  it("follows DST, so a week can be 167 or 169 hours", () => {
    const hours = (zone, day) =>
      (dayStart(zone, addDays(day, 7)) - dayStart(zone, day)) / 3_600_000;
    assert.equal(iso("America/New_York", "2026-03-08"), "2026-03-08T05:00:00.000Z");
    assert.equal(iso("America/New_York", "2026-03-09"), "2026-03-09T04:00:00.000Z");
    assert.equal(hours("America/New_York", "2026-03-02"), 167);
    assert.equal(hours("America/New_York", "2026-10-26"), 169);
    assert.equal(hours("Australia/Lord_Howe", "2026-03-30"), 168.5);
  });

  it("begins at the first minute there is when midnight is skipped", () => {
    // Santiago's clocks go from 23:59 on the 5th to 01:00 on the 6th.
    assert.equal(iso("America/Santiago", "2026-09-06"), "2026-09-06T04:00:00.000Z");
  });

  it("splits the days exactly, in every zone, through a year", () => {
    for (const zone of ["America/Santiago", "Africa/Cairo", "America/Havana", "Asia/Kolkata"])
      for (let day = "2026-01-01"; day < "2027-01-01"; day = addDays(day, 1)) {
        const at = dayStart(zone, day);
        assert.equal(localDay(zone, at), day, `${zone} ${day}`);
        assert.equal(localDay(zone, new Date(at - 1)), addDays(day, -1), `${zone} before ${day}`);
      }
  });

  it("uses UTC for a zone nobody knows", () => {
    assert.equal(iso("Mars/Olympus", "2026-03-09"), "2026-03-09T00:00:00.000Z");
  });
});

describe("archivedAgo", () => {
  const now = Date.UTC(2026, 2, 9, 12);
  const saved = new Date(now - 3 * 86_400_000);
  const ago = (ms, s = saved) => now - archivedAgo(ms, s, now).getTime();

  it("is now for a client that says nothing", () => assert.equal(ago(undefined), 0));
  it("takes the age it is given", () => assert.equal(ago(3_600_000), 3_600_000));
  it("is never in the future, nor before the article was saved", () => {
    assert.equal(ago(-3_600_000), 0);
    assert.equal(ago(5 * 86_400_000), 3 * 86_400_000);
    assert.equal(ago(0, new Date(now + 86_400_000)), 0);
  });
  it("is never older than the outbox keeps", () => {
    assert.equal(ago(1e15, new Date(0)), 7 * 86_400_000);
  });
});

describe("knownArchiveDate", () => {
  const now = Date.UTC(2026, 2, 9);
  const of = (item) => knownArchiveDate(item, now)?.getTime() ?? null;
  it("keeps a real date and never makes one up", () => {
    assert.equal(of({ archived: true, archivedAt: now - 5 }), now - 5);
    assert.equal(of({ archived: true, archivedAt: now + 5 }), now);
    for (const archivedAt of [undefined, null, 0, -1])
      assert.equal(of({ archived: true, archivedAt }), null);
    assert.equal(of({ archived: false, archivedAt: now }), null);
  });
});

/** Positions this week, oldest first; the last is where the book is now. A number is a percent, a pair is [page, of]. */
const place = (p) =>
  Array.isArray(p)
    ? {
        page: p[0],
        percent: p[0] >= p[1] ? 100 : Math.min(99, Math.round((p[0] / p[1]) * 100)),
        total: p[1],
      }
    : { page: null, percent: p, total: null };
const moved = (steps, { status, old = [] } = {}) => {
  const now = place(steps.at(-1));
  return movedForward(
    {
      status: status ?? (now.percent >= 100 ? "done" : "in_progress"),
      currentPage: now.page,
      pageCount: now.total,
      progressPercent: now.percent,
      progressLog: [
        ...old.map((p, i) => ({ at: i, ...place(p) })),
        ...steps.slice(0, -1).map((p, i) => ({ at: 100 + i, ...place(p) })),
      ],
    },
    100,
  );
};

describe("movedForward", () => {
  it("counts a book that is further on, a finished one included", () => {
    assert.equal(moved([0, 20]), true);
    assert.equal(moved([20, 40, 60]), true);
    assert.equal(moved([60, 100]), true);
    assert.equal(
      moved([
        [300, 300 * 2],
        [303, 600],
      ]),
      true,
      "three pages, the same percent",
    );
  });

  it("ignores a book nobody touched this week", () => {
    assert.equal(moved([40]), false);
    assert.equal(moved([40], { old: [10, 20] }), false);
    assert.equal(
      movedForward(
        { status: "done", currentPage: null, progressPercent: 100, progressLog: null },
        0,
      ),
      false,
    );
  });

  it("ignores a typo put right and an update taken back", () => {
    assert.equal(moved([40, 90, 40]), false);
    assert.equal(moved([40, 30]), false);
    assert.equal(moved([40, 0, 40]), false);
    assert.equal(moved([40, 40]), false);
    assert.equal(moved([40, 90, 45]), true, "but what was read remains");
  });

  it("ignores a finish that was undone", () => {
    assert.equal(moved([60, 100, 0], { status: "to_try" }), false);
    assert.equal(moved([60, 100, 0, 60]), false);
    // "Reading" on a finished book leaves 100% standing in.
    assert.equal(moved([60, 100], { status: "in_progress" }), false);
    assert.equal(moved([100, 0, 100]), false, "nor a finished book marked again");
    assert.equal(moved([100, 80]), false);
  });

  it("counts reading a finished book again", () => {
    assert.equal(moved([100, 0, 30]), true);
    assert.equal(moved([100, 0], { status: "to_try" }), false);
  });

  it("ignores a change of units with no reading", () => {
    assert.equal(moved([[121, 300], 40]), false);
    assert.equal(moved([40, [120, 300]]), false);
  });
});

describe("movedForward, reading a finished book again", () => {
  it("still counts once it is finished again", () => {
    for (const again of [
      [0, 50],
      [0, 50, 250 / 3],
      [0, 50, 100, 0],
    ])
      assert.equal(moved([100, ...again, 100]), true, String(again));
    assert.equal(moved([100, 0, [50, 300], [250, 300], [300, 300]]), true);
  });

  it("ignores a finish undone and redone, and a step taken back between", () => {
    assert.equal(moved([100, 0, 100]), false);
    assert.equal(moved([100, 0, 50, 0, 100]), false);
    assert.equal(moved([100, 0, 50, 0], { status: "to_try" }), false);
    assert.equal(moved([100, 100]), false);
  });

  it("counts from a place saved straight onto it, which may only be a correction", () => {
    const [p20, p250, p300] = [20, 250, 300].map((p) => [p, 300]);
    assert.equal(moved([p300, p20]), false);
    assert.equal(moved([p300, p20, p250]), true);
    assert.equal(moved([p300, p20, p250, p300]), true);
    assert.equal(moved([p300, p250, p20]), false);
    assert.equal(moved([p300, p20, p300]), false, "the finish put back");
    assert.equal(moved([p300, p20, p250, p20]), false);
  });
});

describe("movedForward, when the number of pages changes", () => {
  it("ignores the same place in another edition, however it rounds", () => {
    for (const from of [24, 90, 150, 300, 301, 640])
      for (const to of [30, 150, 288, 300, 600, 911].filter((n) => n !== from))
        for (let page = 1; page < from; page++)
          for (const round of [Math.floor, Math.round, Math.ceil]) {
            const same = Math.min(to - 1, Math.max(1, round((page / from) * to)));
            assert.equal(
              moved([
                [page, from],
                [same, to],
              ]),
              false,
              `${page}/${from} ${same}/${to}`,
            );
          }
  });

  it("ignores a corrected page count", () => {
    assert.equal(
      moved([
        [150, 3000],
        [150, 300],
      ]),
      false,
    );
    assert.equal(
      moved([
        [150, 300],
        [150, 200],
      ]),
      false,
    );
  });

  it("counts reading, in either direction", () => {
    assert.equal(
      moved([
        [300, 600],
        [200, 300],
      ]),
      true,
    );
    assert.equal(
      moved([
        [150, 300],
        [330, 600],
      ]),
      true,
    );
    assert.equal(
      moved([
        [150, 300],
        [200, 600],
      ]),
      false,
    );
    assert.equal(
      moved([
        [0, 300],
        [2, 600],
      ]),
      true,
    );
  });

  it("compares pages for a mark that has no page count", () => {
    const from = (extra) =>
      movedForward(
        {
          status: "in_progress",
          currentPage: 160,
          pageCount: 600,
          progressPercent: 27,
          progressLog: [{ at: 1, page: 150, percent: 50, ...extra }],
        },
        0,
      );
    assert.equal(from({}), true);
    assert.equal(from({ total: 300 }), false);
  });

  it("doesn't take a page cut short by a smaller count for progress", () => {
    const cut = { status: "in_progress", currentPage: 30, pageCount: 30, progressPercent: 83 };
    const progressLog = [{ at: 1, page: 250, percent: 83, total: 300 }];
    assert.equal(movedForward({ ...cut, progressLog }, 0), false);
  });
});

it("movedForward treats marks it can't read as absent", () => {
  const book = { status: "in_progress", currentPage: 20, pageCount: 300, progressPercent: 7 };
  const good = { at: 5, page: 10, percent: 3, total: 300 };
  const bad = [
    null,
    "x",
    3,
    [],
    {},
    { at: "5", page: 1, percent: 1 },
    { at: 5.5, page: 1, percent: 1 },
    { at: 5, page: "1", percent: 1 },
    { at: 5, page: 1 },
    { at: 5, page: 1, percent: null },
    { at: 5, page: 1, percent: 1, total: "9" },
  ];
  for (const progressLog of [null, undefined, {}, "x", 4, good, bad, ...bad.map((m) => [m])])
    assert.equal(movedForward({ ...book, progressLog }, 0), false, JSON.stringify(progressLog));
  assert.equal(movedForward({ ...book, progressLog: [...bad, good] }, 0), true);
});

describe("weekSentence", () => {
  const week = (w) =>
    weekSentence({
      today: "2026-03-12",
      weekStart: "2026-03-09",
      archived: 0,
      highlights: 0,
      books: 0,
      countedFrom: null,
      ...w,
    });

  it("names only what happened", () => {
    assert.equal(week({ archived: 1 }), "Since Monday you archived 1 article.");
    assert.equal(
      week({ highlights: 2, books: 1 }),
      "Since Monday you added 2 highlights and read further in 1 book.",
    );
    assert.equal(
      week({ archived: 3, highlights: 1, books: 2 }),
      "Since Monday you archived 3 articles, added 1 highlight, and read further in 2 books.",
    );
  });

  it("is gentle about a week with nothing in it", () => {
    assert.equal(week({}), "A quiet week so far.");
    assert.equal(week({ today: "2026-03-09" }), "A new week is just beginning.");
    assert.equal(week({ countedFrom: "2026-03-11" }), "Nothing here yet.");
  });

  it("says since when, in the reader's own week", () => {
    assert.equal(week({ books: 1, today: "2026-03-09" }), "Today you read further in 1 book.");
    assert.match(week({ books: 1, weekStart: "2026-03-08" }), /^Since Sunday/);
  });

  it("says when counting began", () =>
    assert.match(countedFromNote("2026-03-11"), /from Wednesday/));
});
