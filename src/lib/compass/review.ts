/**
 * What the weekly review suggests looking at. Pure; the server finds the
 * books, articles and seasons, the browser works out the habits from its
 * snapshot.
 */
import type { CompassHabit } from "@/lib/api/compass";
import { weekDays, type IsoDay } from "./dates.ts";
import { isActive, metOn, scheduleOn, scheduledOn, weekStat, type LogMap } from "./engine.ts";

export type HabitToCheck = { habit: CompassHabit; done: number; target: number };

/**
 * Habits that fell short in the week under review: a scheduled day that has
 * passed without a check-in, or too few days left to reach a times-a-week
 * target. A week still on course is left alone, and so is today.
 */
export function habitsToCheck(
  habits: CompassHabit[],
  logs: LogMap,
  week: IsoDay,
  today: IsoDay,
): HabitToCheck[] {
  return habits.flatMap((habit) => {
    const { done, target } = weekStat(habit, logs, week);
    if (done >= target) return [];
    const open = weekDays(week).filter((d) => isActive(habit, d) && !metOn(habit, logs, d));
    const short =
      scheduleOn(habit, week).rule === "per_week"
        ? target - done > open.filter((d) => d >= today).length
        : open.some((d) => d < today && scheduledOn(scheduleOn(habit, d), d));
    return short ? [{ habit, done, target }] : [];
  });
}

type SeasonInfo = { season: number; episodes: number };
type UnfinishedSeason = { season: number; watched: number; total: number };

/**
 * The season you are partway through: the latest one with a tick (specials
 * aside), if episodes that have aired are still unwatched. `lastAired` is the
 * newest episode out, or null when that isn't known.
 */
export function unfinishedSeason(
  watchedBySeason: Map<number, number>,
  seasons: SeasonInfo[],
  lastAired: { season: number; number: number } | null,
): UnfinishedSeason | null {
  const started = [...watchedBySeason].filter(([s, n]) => s > 0 && n > 0).map(([s]) => s);
  if (!started.length) return null;
  const season = Math.max(...started);
  const total = seasons.find((s) => s.season === season)?.episodes ?? 0;
  const watched = watchedBySeason.get(season)!;
  const aired = lastAired?.season === season ? Math.min(total, lastAired.number) : total;
  return watched < aired ? { season, watched, total } : null;
}

/** "3 weeks ago", from whole days. */
export function agoLabel(days: number): string {
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 61) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30.44)} months ago`;
  return `${Math.floor(days / 365.25)} years ago`;
}
