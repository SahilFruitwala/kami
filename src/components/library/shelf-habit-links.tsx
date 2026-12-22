import { Link2Off } from "lucide-react";
import { createPortal } from "react-dom";
import {
  describeNotice,
  useCreateLink,
  useLinkNotices,
  useLinkSuggestions,
  useRemoveLink,
  useSetLinkMode,
  useSourceLinks,
} from "@/hooks/use-reading-links.ts";
import { useCompass } from "@/hooks/use-compass.ts";
import type { LinkMode, LinkSourceType, ReadingLink } from "@/lib/api/reading-links";
import { cn } from "@/lib/utils.ts";

type ShelfSource = Exclude<LinkSourceType, "folder">;

/** How each shelf talks about the update that counts, and about finishing. */
const WORDS: Record<ShelfSource, { noun: string; update: string; finish: string }> = {
  book: { noun: "book", update: "you update this book", finish: "you finish this book" },
  tv: { noun: "series", update: "you tick an episode", finish: "you finish this series" },
  movie: { noun: "movie", update: "you watch this movie", finish: "you watch this movie" },
};

const MODES: { mode: Exclude<LinkMode, "off">; label: string; hint: (when: string) => string }[] = [
  { mode: "ask", label: "Ask me", hint: (when) => `Offers to count it when ${when}` },
  { mode: "auto", label: "Automatic", hint: (when) => `Counts it when ${when}, with Undo` },
];

const quiet =
  "min-h-8 rounded-lg px-2.5 font-sans text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hanko/40";

/** One thing this can count toward: a habit, or a milestone. */
function TargetRow({
  source,
  when,
  label,
  sub,
  link,
  linking,
  onLink,
  onMode,
  onUnlink,
}: {
  source: ShelfSource;
  /** What sets it off: "you tick an episode". */
  when: string;
  label: string;
  sub?: string;
  link: ReadingLink | undefined;
  linking: boolean;
  onLink: () => void;
  onMode: (mode: LinkMode) => void;
  onUnlink: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2">
      <span className="min-w-0 font-sans text-sm text-ink">
        {label}
        {sub ? <span className="ml-2 text-xs text-ink-muted">{sub}</span> : null}
      </span>
      {link ? (
        <span className="flex items-center gap-1">
          <span role="group" aria-label={`When ${when}, for ${label}`} className="flex gap-1">
            {MODES.map((m) => (
              <button
                key={m.mode}
                type="button"
                title={m.hint(when)}
                aria-pressed={link.mode === m.mode}
                onClick={() => onMode(m.mode)}
                className={cn(
                  quiet,
                  link.mode === m.mode
                    ? "bg-paper-warm font-semibold text-ink"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                {m.label}
              </button>
            ))}
          </span>
          <button
            type="button"
            aria-label={`Stop counting this ${WORDS[source].noun} toward ${label}`}
            title="Unlink (days already counted stay)"
            onClick={onUnlink}
            className="grid size-8 place-items-center rounded-lg text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hanko/40"
          >
            <Link2Off className="size-4" aria-hidden="true" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          disabled={linking}
          onClick={onLink}
          className={cn(quiet, "text-ink-muted hover:text-ink")}
        >
          Link
        </button>
      )}
    </li>
  );
}

/**
 * Lets you choose which Compass habits and milestones a book, series or movie
 * counts toward. Optional: without links it never touches anything, and a
 * habit you tick by hand stays ticked either way.
 */
export function ShelfHabitLinks({
  type,
  id,
  floatNotices = false,
}: {
  type: ShelfSource;
  id: string;
  /**
   * Keep notices at the bottom of the screen until they are answered. For a
   * series: ticks happen up in a long episode list, which must not jump under
   * your finger when a notice arrives, nor leave it out of sight.
   */
  floatNotices?: boolean;
}) {
  const words = WORDS[type];
  const compass = useCompass();
  const links = useSourceLinks(type, id);
  const create = useCreateLink();
  const setMode = useSetLinkMode();
  const remove = useRemoveLink();
  const { notices, accept, undo, dismiss } = useLinkNotices(id);
  const offers = useLinkSuggestions(id, type === "book");

  // Only done / not-done habits can be linked for now, and only unfinished milestones.
  const habits = (compass.data?.habits ?? []).filter((h) => h.kind === "check");
  const milestones = (compass.data?.goals ?? []).flatMap((g) =>
    g.milestones.filter((m) => !m.done).map((m) => ({ id: m.id, title: m.title, goal: g.name })),
  );
  // An answered milestone leaves the list; its Undo has to stay.
  if (habits.length === 0 && milestones.length === 0 && notices.length === 0) return null;
  const byTarget = new Map((links.data ?? []).map((l) => [`${l.targetType}:${l.targetId}`, l]));

  const rowFor = (
    targetType: "habit" | "milestone",
    targetId: string,
    label: string,
    sub?: string,
  ) => {
    const link = byTarget.get(`${targetType}:${targetId}`);
    return (
      <TargetRow
        key={`${targetType}:${targetId}`}
        source={type}
        when={targetType === "habit" ? words.update : words.finish}
        label={label}
        sub={sub}
        link={link}
        linking={create.isPending}
        onLink={() => create.mutate({ sourceType: type, sourceId: id, targetType, targetId })}
        onMode={(mode) => link && setMode.mutate({ id: link.id, mode })}
        onUnlink={() => link && remove.mutate(link.id)}
      />
    );
  };

  const pill =
    "flex flex-wrap items-center justify-between gap-2 rounded-xl bg-paper-warm px-3 py-2 font-sans text-sm text-ink";

  const noticeList =
    notices.length > 0 ? (
      <ul
        role="status"
        className={cn(
          "space-y-2",
          floatNotices
            ? "fixed inset-x-4 bottom-[max(5rem+env(safe-area-inset-bottom),var(--mini-bar-top)+0.5rem)] z-30 lg:right-6 lg:bottom-20 lg:left-auto lg:w-[26rem] [&>li]:shadow-[var(--g-shadow-lifted)]"
            : "mt-3",
        )}
      >
        {notices.map((n) => (
          <li
            key={
              n.event.kind === "habit" ? `${n.event.linkId}:${n.event.day}` : `${n.event.linkId}:m`
            }
            className={pill}
          >
            <span>{describeNotice(n)}</span>
            <span className="flex gap-1">
              <button
                type="button"
                onClick={() => void (n.kind === "applied" ? undo(n.event) : accept(n.event))}
                className={cn(quiet, "font-semibold hover:text-hanko")}
              >
                {n.kind === "applied" ? "Undo" : "Yes"}
              </button>
              <button
                type="button"
                onClick={() => dismiss(n.event)}
                className={cn(quiet, "text-ink-muted hover:text-ink")}
              >
                {n.kind === "applied" ? "OK" : "Not now"}
              </button>
            </span>
          </li>
        ))}
      </ul>
    ) : null;

  const section = (
    <section aria-labelledby={`links-${id}`} className="kami-sheet p-4 sm:p-5">
      <h2 id={`links-${id}`} className="kami-label text-ink-muted">
        Counts toward
        <span className="ml-2 font-normal tracking-normal normal-case">
          optional, you can always tick a habit yourself
        </span>
      </h2>
      {floatNotices ? null : noticeList}
      {offers.suggestions.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {offers.suggestions.map((s) => (
            <li key={s.habitId} className={pill}>
              <span>
                Count this toward “{s.habitName}”, like <i>{s.fromTitle}</i>?
              </span>
              <span className="flex gap-1">
                <button
                  type="button"
                  disabled={create.isPending}
                  onClick={() =>
                    create.mutate({
                      sourceType: "book",
                      sourceId: id,
                      targetType: "habit",
                      targetId: s.habitId,
                      mode: s.mode,
                    })
                  }
                  className={cn(quiet, "font-semibold hover:text-hanko")}
                >
                  Link
                </button>
                <button
                  type="button"
                  onClick={() => offers.dismiss(s.habitId)}
                  className={cn(quiet, "text-ink-muted hover:text-ink")}
                >
                  Not now
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {habits.length > 0 ? (
        <ul className="mt-3 space-y-2">{habits.map((h) => rowFor("habit", h.id, h.name))}</ul>
      ) : null}
      {milestones.length > 0 ? (
        <>
          <h3 className="kami-label mt-4 text-ink-muted">
            Milestones
            <span className="ml-2 font-normal tracking-normal normal-case">
              marked done when {words.finish}
            </span>
          </h3>
          <ul className="mt-2 space-y-2">
            {milestones.map((m) => rowFor("milestone", m.id, m.title, m.goal))}
          </ul>
        </>
      ) : null}
    </section>
  );
  return floatNotices ? (
    <>
      {section}
      {noticeList ? createPortal(noticeList, document.body) : null}
    </>
  ) : (
    section
  );
}
