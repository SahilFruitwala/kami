/**
 * Property tests for the Compass engine.
 *
 * Bug 61643d0: a 3×-a-week habit logged three days this week showed a streak
 * of 1, because times-a-week streaks counted weeks. Each check-in in a week
 * that hits its target now counts. The first property pins that down for any
 * schedule, history and week start; the rest are bounds every view relies on.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { withAutoLogs } from "../../src/lib/compass/auto.ts";
import { addDays, weekDays, weekStartOf } from "../../src/lib/compass/dates.ts";
import {
  consistency,
  goalProgress,
  isActive,
  metOn,
  streak,
  weekStat,
} from "../../src/lib/compass/engine.ts";
import { toLogMap } from "../../src/lib/compass/model.ts";

const BASE = "2026-01-05";

const arbRule = fc.oneof(
  fc.constant({ rule: "daily" }),
  fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 }).map((days) => ({
    rule: "days",
    days: days.sort(),
  })),
  fc.integer({ min: 1, max: 7 }).map((perWeek) => ({ rule: "per_week", perWeek })),
);

/** A habit, a log of check-ins over its life, today and the week start. */
const arbScenario = fc
  .record({
    startOffset: fc.integer({ min: 0, max: 300 }),
    age: fc.integer({ min: 0, max: 120 }),
    kind: fc.constantFrom("check", "count"),
    target: fc.integer({ min: 1, max: 3 }),
    rules: fc.array(fc.tuple(arbRule, fc.integer({ min: 0, max: 120 })), {
      minLength: 1,
      maxLength: 3,
    }),
    pauses: fc.array(fc.tuple(fc.integer({ min: 0, max: 120 }), fc.integer({ min: 0, max: 14 })), {
      maxLength: 2,
    }),
    pausedAfter: fc.option(fc.integer({ min: 0, max: 130 }), { nil: null }),
    logBits: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 121, maxLength: 121 }),
    weekStart: fc.constantFrom(0, 1),
  })
  .map((s) => {
    const createdOn = addDays(BASE, s.startOffset);
    const today = addDays(createdOn, s.age);
    const schedules = s.rules
      .map(([rule, at], i) => ({ ...rule, startsOn: addDays(createdOn, i === 0 ? 0 : at) }))
      .sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : 0));
    schedules[0] = { ...schedules[0], startsOn: createdOn };
    const habit = {
      id: "h",
      kind: s.kind,
      target: s.kind === "count" ? s.target : null,
      createdOn,
      pausedOn: s.pausedAfter === null ? null : addDays(createdOn, s.pausedAfter),
      pauses: s.pauses.map(([from, len]) => ({
        from: addDays(createdOn, from),
        to: addDays(createdOn, from + len),
      })),
      schedules,
    };
    const days = new Map();
    for (let i = 0; i <= s.age; i++)
      if (s.logBits[i]) days.set(addDays(createdOn, i), s.logBits[i]);
    return { habit, logs: new Map([["h", days]]), today, weekStart: s.weekStart };
  });

const daysUpTo = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

describe("Compass streaks", () => {
  it("count every check-in of a times-a-week habit once this week's target is met (61643d0)", () => {
    fc.assert(
      fc.property(arbScenario, ({ habit, logs, today, weekStart }) => {
        const thisWeek = weekStartOf(today, weekStart);
        const rule =
          habit.schedules.filter((s) => s.startsOn <= thisWeek).at(-1) ?? habit.schedules[0];
        const todayRule = habit.schedules.filter((s) => s.startsOn <= today).at(-1);
        fc.pre(rule.rule === "per_week" && todayRule.rule === "per_week");
        const stat = weekStat(habit, logs, thisWeek);
        fc.pre(stat.target > 0 && stat.done >= stat.target);
        const doneSoFar = weekDays(thisWeek).filter(
          (d) => d <= today && isActive(habit, d) && metOn(habit, logs, d),
        ).length;
        assert.ok(streak(habit, logs, today, weekStart).current >= doneSoFar);
      }),
      { numRuns: 300 },
    );
  });

  it("stay within bounds: 0 ≤ current ≤ best ≤ days met, passes within their allowance", () => {
    fc.assert(
      fc.property(arbScenario, ({ habit, logs, today, weekStart }) => {
        const s = streak(habit, logs, today, weekStart);
        const met = daysUpTo(habit.createdOn, today).filter((d) => metOn(habit, logs, d)).length;
        assert.ok(s.current >= 0 && s.current <= s.best && s.best <= met, JSON.stringify(s));
        assert.ok(s.passesLeft >= 0 && s.passesLeft <= s.passesTotal);
        if (s.lastPassOn !== null) assert.ok(s.lastPassOn <= today);
      }),
      { numRuns: 500 },
    );
  });

  it("never drop when one more day is checked off", () => {
    fc.assert(
      fc.property(arbScenario, fc.nat(120), ({ habit, logs, today, weekStart }, pick) => {
        const days = daysUpTo(habit.createdOn, today);
        const day = days[pick % days.length];
        const more = new Map([["h", new Map(logs.get("h")).set(day, habit.target ?? 1)]]);
        const before = streak(habit, logs, today, weekStart);
        const after = streak(habit, more, today, weekStart);
        assert.ok(after.best >= before.best, `best ${before.best} → ${after.best} on ${day}`);
        assert.ok(after.current >= before.current, `current ${before.current} → ${after.current}`);
      }),
      { numRuns: 500 },
    );
  });
});

describe("Automatic check-ins", () => {
  const arbUnits = fc.constantFrom("pages", "percent", "articles", "episodes", "movies");
  /** Check-ins by hand, plus days a few links (books, folders, series, movies) counted. */
  const arbLinked = fc
    .tuple(
      arbScenario.filter((s) => s.habit.kind === "check"),
      fc.array(
        fc.record({
          linkId: fc.constantFrom("a", "b", "c"),
          back: fc.nat(120),
          unit: arbUnits,
          amount: fc.integer({ min: 1, max: 40 }),
          counted: fc.boolean(),
        }),
        { maxLength: 40 },
      ),
    )
    .map(([s, raw]) => ({
      ...s,
      manual: [...s.logs.get("h")].map(([day]) => ({ habitId: "h", day, value: 1 })),
      contributions: raw
        .map(({ back, ...c }) => ({
          ...c,
          habitId: "h",
          day: addDays(s.today, -back),
          label: null,
        }))
        .filter((c) => c.day >= s.habit.createdOn),
    }));
  const streakOf = (logs, s) => streak(s.habit, toLogMap(logs), s.today, s.weekStart);

  it("never replace a manual one, and never count a day twice", () => {
    fc.assert(
      fc.property(arbLinked, (s) => {
        const merged = withAutoLogs(s.manual, s.contributions, [s.habit]);
        assert.deepEqual(merged.slice(0, s.manual.length), s.manual);
        assert.equal(new Set(merged.map((l) => l.day)).size, merged.length);
        assert.ok(merged.every((l) => l.value === 1));
      }),
      { numRuns: 300 },
    );
  });

  it("count toward a streak exactly like a tick by hand, and taking them back restores it", () => {
    fc.assert(
      fc.property(arbLinked, (s) => {
        const merged = withAutoLogs(s.manual, s.contributions, [s.habit]);
        const days = new Set([
          ...s.manual.map((l) => l.day),
          ...s.contributions.filter((c) => c.counted).map((c) => c.day),
        ]);
        const byHand = [...days].map((day) => ({ habitId: "h", day, value: 1 }));
        assert.deepEqual(streakOf(merged, s), streakOf(byHand, s));
        assert.ok(streakOf(merged, s).current >= streakOf(s.manual, s).current);
        assert.deepEqual(streakOf(withAutoLogs(s.manual, [], [s.habit]), s), streakOf(s.manual, s));
      }),
      { numRuns: 300 },
    );
  });
});

describe("Compass ratios", () => {
  it("keep week stats, consistency and goal progress within their ranges", () => {
    fc.assert(
      fc.property(arbScenario, ({ habit, logs, today, weekStart }) => {
        const weeks = [];
        for (let w = weekStartOf(habit.createdOn, weekStart); w <= today; w = addDays(w, 7)) {
          const { done, target } = weekStat(habit, logs, w);
          assert.ok(done >= 0 && done <= 7 && target >= 0 && target <= 7);
          weeks.push(w);
        }
        const c = consistency(habit, logs, weeks, today);
        assert.ok(c === null || (c >= 0 && c <= 1));
      }),
      { numRuns: 300 },
    );
    fc.assert(
      fc.property(
        fc.array(fc.record({ weight: fc.constantFrom("S", "M", "L"), done: fc.boolean() })),
        (ms) => {
          const p = goalProgress(ms);
          if (!ms.length) assert.equal(p, null);
          else assert.ok(p >= 0 && p <= 1);
        },
      ),
    );
  });
});
