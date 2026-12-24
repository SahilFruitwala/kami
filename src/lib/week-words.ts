import type { ReadingWeek } from "@/lib/api/reading-week";
import type { IsoDay } from "@/lib/compass/dates";

/** The words of "This week" on Home. Pure. */

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** "Monday". */
const weekdayName = (day: IsoDay) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { weekday: "long", timeZone: "UTC" });

/**
 * The week as one sentence, naming only what happened. A week with nothing in
 * it is described, never measured.
 */
export function weekSentence(week: ReadingWeek): string {
  const did = [
    week.archived ? `archived ${many(week.archived, "article", "articles")}` : "",
    week.highlights ? `added ${many(week.highlights, "highlight", "highlights")}` : "",
    week.books ? `read further in ${many(week.books, "book", "books")}` : "",
  ].filter(Boolean);
  if (did.length === 0) {
    // Something may be missing from the first week's counts: don't call it quiet.
    if (week.countedFrom) return "Nothing here yet.";
    return week.today === week.weekStart ? "A new week is just beginning." : "A quiet week so far.";
  }
  const last = did.pop()!;
  const list = did.length > 1 ? `${did.join(", ")}, and ${last}` : [...did, last].join(" and ");
  const since = week.today === week.weekStart ? "Today" : `Since ${weekdayName(week.weekStart)}`;
  return `${since} you ${list}.`;
}

/** Said once, in the week KAMI began keeping these dates. */
export const countedFromNote = (day: IsoDay) =>
  `Archived articles and books are counted from ${weekdayName(day)}, when KAMI began noting the dates.`;

/** Nothing this week, on an account with nothing in it: better to say nothing at all. */
export const nothingToTell = (week: ReadingWeek) =>
  !week.archived && !week.highlights && !week.books;
