import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agoLabel, habitsToCheck, unfinishedSeason } from "../src/lib/compass/review.ts";

// Monday 2026-01-05 → Sunday 2026-01-11.
const WEEK = "2026-01-05";
const FRI = "2026-01-09";
const SUN = "2026-01-11";
const NEXT_TUE = "2026-01-13";
const habit = (rule, extra = {}) => ({
  id: "h",
  kind: "check",
  target: null,
  createdOn: "2025-12-01",
  pausedOn: null,
  pauses: [],
  schedules: [{ ...rule, startsOn: "2025-12-01" }],
  ...extra,
});
/** Check-ins on the given days of January 2026. */
const check = (h, days, today) =>
  habitsToCheck(
    [h],
    new Map([["h", new Map(days.map((d) => [`2026-01-${String(d).padStart(2, "0")}`, 1]))]]),
    WEEK,
    today,
  ).map(({ done, target }) => `${done}/${target}`);

describe("habitsToCheck", () => {
  const daily = habit({ rule: "daily" });
  const thrice = habit({ rule: "per_week", perWeek: 3 });

  it("leaves a daily habit alone while every day so far is ticked, today aside", () => {
    assert.deepEqual(check(daily, [5, 6, 7, 8], FRI), []);
  });

  it("lists a daily habit with a day missed", () => {
    assert.deepEqual(check(daily, [5, 7, 8], FRI), ["3/7"]);
    assert.deepEqual(check(daily, [5, 6, 7, 8, 9, 10], NEXT_TUE), ["6/7"]);
  });

  it("only counts scheduled days as missed", () => {
    const mwf = habit({ rule: "days", days: [0, 2, 4] });
    assert.deepEqual(check(mwf, [5, 7], FRI), []);
    assert.deepEqual(check(mwf, [5], FRI), ["1/3"]);
  });

  it("lists a times-a-week habit only once its target is out of reach", () => {
    assert.deepEqual(check(thrice, [], FRI), []);
    assert.deepEqual(check(thrice, [6], SUN), ["1/3"]);
    assert.deepEqual(check(thrice, [6, 7], SUN), []);
    assert.deepEqual(check(thrice, [6, 7], NEXT_TUE), ["2/3"]);
    assert.deepEqual(check(thrice, [6, 7, 8], NEXT_TUE), []);
  });

  it("ignores paused habits and days before a habit began", () => {
    assert.deepEqual(check({ ...daily, pausedOn: "2026-01-01" }, [], NEXT_TUE), []);
    assert.deepEqual(check({ ...daily, createdOn: FRI }, [9, 10, 11], NEXT_TUE), []);
  });
});

describe("unfinishedSeason", () => {
  const seasons = [
    { season: 0, episodes: 4 },
    { season: 1, episodes: 9 },
    { season: 2, episodes: 10 },
  ];
  const at = (watched, last = null) =>
    unfinishedSeason(
      new Map(Object.entries(watched).map(([s, n]) => [Number(s), n])),
      seasons,
      last,
    );

  it("is the latest season with something watched", () => {
    assert.deepEqual(at({ 1: 9, 2: 3 }), { season: 2, watched: 3, total: 10 });
    assert.deepEqual(at({ 1: 4 }), { season: 1, watched: 4, total: 9 });
  });

  it("is nothing between seasons, for specials alone, or before starting", () => {
    assert.equal(at({ 1: 9 }), null);
    assert.equal(at({ 0: 1 }), null);
    assert.equal(at({}), null);
  });

  it("waits for episodes to air", () => {
    assert.equal(at({ 2: 6 }, { season: 2, number: 6 }), null);
    assert.deepEqual(at({ 2: 5 }, { season: 2, number: 6 }), { season: 2, watched: 5, total: 10 });
  });

  it("is nothing for a season TMDB doesn't list", () => {
    assert.equal(at({ 7: 2 }), null);
  });
});

describe("agoLabel", () => {
  it("rounds down to the largest sensible unit", () => {
    const of = [-1, 0, 1, 13, 14, 60, 61, 400, 729, 800].map(agoLabel);
    assert.deepEqual(of, [
      "today",
      "today",
      "yesterday",
      "13 days ago",
      "2 weeks ago",
      "8 weeks ago",
      "2 months ago",
      "13 months ago",
      "23 months ago",
      "2 years ago",
    ]);
  });
});
