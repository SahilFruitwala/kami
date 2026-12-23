import type { BookProgress } from "@/lib/api/shelves";

/** What the book has saved; it can change under an open form. */
export type SavedProgress = {
  currentPage: number | null;
  pageCount: number | null;
  percent: number;
};

type Fields = { mode: "pages" | "percent"; page: string; total: string; pct: string };

/** Only what has been typed or picked since the last save. The rest follows the saved values. */
export type ProgressDraft = Partial<Fields>;

const text = (n: number | null) => (n != null ? String(n) : "");

/** What the form shows. */
export function progressForm(saved: SavedProgress, draft: ProgressDraft): Fields {
  return {
    mode: draft.mode ?? (saved.pageCount ? "pages" : "percent"),
    page: draft.page ?? text(saved.currentPage),
    total: draft.total ?? text(saved.pageCount),
    pct: draft.pct ?? String(saved.percent),
  };
}

/** The request for what the form shows, or what is wrong with it. */
export function progressToSave(
  saved: SavedProgress,
  draft: ProgressDraft,
): { data: BookProgress; error?: undefined } | { error: string; data?: undefined } {
  const form = progressForm(saved, draft);
  if (form.mode === "percent") {
    const percent = Number.parseInt(form.pct, 10);
    if (!(percent >= 0 && percent <= 100)) return { error: "Enter a percent from 0 to 100." };
    return { data: { mode: "percent", percent } };
  }
  const currentPage = Number.parseInt(form.page, 10);
  const total = Number.parseInt(form.total, 10);
  if (!(total > 0)) return { error: "Enter how many pages the book has." };
  if (!(currentPage >= 0)) return { error: "Enter the page you're on." };
  if (currentPage > total) return { error: `The book only has ${total} pages.` };
  // A count nobody typed here isn't sent: someone may have corrected it since.
  const typed = draft.total !== undefined && total !== saved.pageCount;
  return { data: { mode: "pages", currentPage, ...(typed ? { pageCount: total } : {}) } };
}

/** After `sent` is saved: drop it, but keep anything typed since. */
export function settleDraft(draft: ProgressDraft, sent: ProgressDraft): ProgressDraft {
  return Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => value !== sent[key as keyof Fields]),
  );
}
