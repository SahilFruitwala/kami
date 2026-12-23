import { Link } from "@tanstack/react-router";
import { enter, useLibraryLoading } from "@/components/home/today-desk.tsx";
import { useOpenReviewWeek } from "@/hooks/use-compass.ts";
import { useReadingWeek } from "@/hooks/use-reading-week.ts";
import { useLibraryStore } from "@/lib/store.ts";
import { countedFromNote, nothingToTell, weekSentence } from "@/lib/week-words.ts";

/**
 * "This week": a sentence at the foot of Home about what the reader did since
 * their week began. It waits for the desk above, which is still finding its
 * height, and holds its own space while counting, so nothing moves.
 */
export function ThisWeek() {
  const deskLoading = useLibraryLoading();
  const emptyLibrary = useLibraryStore((s) => s.library.length === 0);
  const { data: week, isError, fetchStatus, refetch } = useReadingWeek();
  const review = useOpenReviewWeek();

  if (deskLoading) return null;
  // Nothing saved and nothing done: the desk already says how to begin.
  if (emptyLibrary && (!week || nothingToTell(week))) return null;

  return (
    <section className="rd-week rd-enter" style={enter(320)} aria-labelledby="week-heading">
      <div className="rd-section-head">
        <h2 id="week-heading" className="rd-h2">
          This week
        </h2>
        {week && review ? (
          <Link to="/compass" hash="cp-review-title" className="rd-link">
            {review < week.weekStart ? "Last week's review" : "Weekly review"} →
          </Link>
        ) : null}
      </div>
      {week ? (
        <>
          <p className="rd-week-line">{weekSentence(week)}</p>
          {week.countedFrom ? (
            <p className="rd-week-note">{countedFromNote(week.countedFrom)}</p>
          ) : null}
        </>
      ) : isError ? (
        <p className="rd-week-line" role="status">
          This week couldn't be looked up.{" "}
          <button type="button" className="rd-week-retry" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      ) : fetchStatus === "paused" ? (
        <p className="rd-week-line">This will fill in when you're back online.</p>
      ) : (
        <div role="status">
          <span className="sr-only">Looking up your week…</span>
          <span className="rd-week-wait animate-pulse" aria-hidden="true" />
        </div>
      )}
    </section>
  );
}
