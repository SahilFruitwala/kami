import type { IsoDay } from "@/lib/compass/dates";
import { http } from "./client";

/** What a reader did since their week began (`GET /api/reading-week`). */
export type ReadingWeek = {
  today: IsoDay;
  /** First day of the week, in the reader's timezone. */
  weekStart: IsoDay;
  /** Articles archived this week and still archived. */
  archived: number;
  /** Highlights made this week and still kept. */
  highlights: number;
  /** Different books further on than when the week began. */
  books: number;
  /**
   * Set only in the week KAMI began keeping these dates: articles archived and
   * books read before this day are missing from the counts.
   */
  countedFrom: IsoDay | null;
};

export const readingWeekApi = {
  get: (timezone: string) => http.get<ReadingWeek>("/api/reading-week", { timezone }),
};
