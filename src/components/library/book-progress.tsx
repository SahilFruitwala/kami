import { useId, useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useAnnounceLinks } from "@/hooks/use-reading-links.ts";
import { useBookPageCountLookup, useSetBookProgress } from "@/hooks/use-shelf-queries.ts";
import {
  progressForm,
  progressToSave,
  settleDraft,
  type ProgressDraft,
} from "@/lib/book-progress-form.ts";
import { cn } from "@/lib/utils.ts";
import { toastError } from "@/lib/errors";

/**
 * Reading progress for one book — by page ("120 of 340") or by percent.
 * What is typed stays while the saved values change underneath (someone else on
 * a shared shelf, or a refetch); the rest follows them.
 */
export function BookProgress({
  id,
  currentPage,
  pageCount,
  percent,
}: {
  id: string;
  currentPage: number | null;
  pageCount: number | null;
  percent: number;
}) {
  const save = useSetBookProgress();
  const announceLinks = useAnnounceLinks(id);
  const lookup = useBookPageCountLookup(id, pageCount == null);
  const lookingUp = pageCount == null && lookup.isFetching;
  const fieldId = useId();
  const saved = { currentPage, pageCount, percent };
  const [draft, setDraft] = useState<ProgressDraft>({});
  const [error, setError] = useState("");
  const { mode, page, total, pct } = progressForm(saved, draft);
  // Typing also settles which way is being tracked, so the field can't be swapped out.
  const type = (typed: ProgressDraft) => setDraft((d) => ({ ...d, mode, ...typed }));

  const pageNum = Number.parseInt(page, 10);
  const totalNum = Number.parseInt(total, 10);
  const pctNum = Number.parseInt(pct, 10);
  const previewPercent =
    mode === "pages"
      ? Number.isFinite(pageNum) && totalNum > 0
        ? Math.min(100, Math.round((pageNum / totalNum) * 100))
        : percent
      : Number.isFinite(pctNum)
        ? Math.min(100, Math.max(0, pctNum))
        : percent;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const { data, error: problem } = progressToSave(saved, draft);
    setError(problem ?? "");
    if (!data) return;
    try {
      const res = await save.mutateAsync({ id, ...data });
      setDraft((now) => settleDraft(now, draft));
      announceLinks(res.links);
    } catch (err) {
      toastError(err, "Couldn't save progress.");
    }
  }

  const summary =
    currentPage != null && pageCount
      ? `Page ${currentPage} of ${pageCount}, ${percent}%`
      : percent > 0
        ? `${percent}%`
        : "Not started";

  return (
    <section aria-labelledby={`${fieldId}-heading`} className="kami-sheet p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${fieldId}-heading`} className="kami-label text-ink-muted">
          Progress
          <span className="ml-2 font-normal tracking-normal normal-case tabular-nums">
            {summary}
          </span>
        </h2>
        <div role="group" aria-label="Track progress by" className="flex gap-1">
          {(["pages", "percent"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => {
                type({ mode: m });
                setError("");
              }}
              className={cn(
                "min-h-8 rounded-lg px-2.5 font-sans text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hanko/40",
                mode === m
                  ? "bg-paper-warm font-semibold text-ink"
                  : "text-ink-muted hover:text-ink",
              )}
            >
              {m === "pages" ? "Pages" : "Percent"}
            </button>
          ))}
        </div>
      </div>

      <span
        className="mt-3 block h-1.5 w-full overflow-hidden rounded-full bg-paper-warm"
        aria-hidden="true"
      >
        <span
          className={cn(
            "block h-full rounded-full w-full origin-left transition-transform duration-300 ease-[var(--ease-out)] motion-reduce:transition-none",
            previewPercent >= 100 ? "bg-hanko" : "bg-bamboo",
          )}
          style={{ transform: `scaleX(${previewPercent / 100})` }}
        />
      </span>

      <form onSubmit={(e) => void onSubmit(e)} className="mt-4 flex flex-wrap items-end gap-3">
        {mode === "pages" ? (
          <div className="flex items-end gap-2 font-sans text-sm text-ink-muted">
            <label className="space-y-1">
              <span className="kami-label block">Page</span>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={totalNum > 0 ? totalNum : undefined}
                value={page}
                onChange={(e) => type({ page: e.target.value })}
                className="w-24 tabular-nums"
                autoComplete="off"
              />
            </label>
            <span className="pb-2.5">of</span>
            <label className="space-y-1">
              <span className="kami-label block">Total pages</span>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                value={total}
                onChange={(e) => type({ total: e.target.value })}
                placeholder={lookingUp ? "…" : undefined}
                aria-busy={lookingUp}
                className="w-24 tabular-nums"
                autoComplete="off"
              />
            </label>
          </div>
        ) : (
          <label className="space-y-1 font-sans text-sm text-ink-muted">
            <span className="kami-label block">Percent read</span>
            <span className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Number.isFinite(pctNum) ? pctNum : 0}
                onChange={(e) => type({ pct: e.target.value })}
                aria-label="Percent read"
                className="w-40 accent-[var(--color-hanko)]"
              />
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                value={pct}
                onChange={(e) => type({ pct: e.target.value })}
                className="w-20 tabular-nums"
                aria-label="Percent read, number"
                autoComplete="off"
              />
              <span>%</span>
            </span>
          </label>
        )}
        <Button
          type="submit"
          disabled={save.isPending}
          className="bg-hanko text-paper hover:bg-shu"
        >
          {save.isPending ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          ) : null}
          Save progress
        </Button>
      </form>
      {mode === "pages" && pageCount == null && !total && !lookingUp && lookup.isFetched ? (
        <p className="mt-2 font-sans text-xs text-ink-muted">
          Open Library doesn't list a page count for this book — enter it from your copy.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 font-sans text-xs text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
