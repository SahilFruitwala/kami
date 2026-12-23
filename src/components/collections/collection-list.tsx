import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, GripVertical, X } from "lucide-react";
import { mins } from "@/components/home/today-desk.tsx";
import { useDragOrder } from "@/hooks/use-drag-order.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { cn } from "@/lib/utils.ts";

type Row = { id: string; item: LibraryItem | null };

const CONTROL =
  "flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-paper-warm hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40 aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-muted";

/**
 * A collection in reading order. Drag by the handle (mouse or touch; the rest
 * of the row still scrolls the page), use the arrow buttons, or press the
 * arrow keys on the handle. Every move is announced, and focus stays on the
 * control that made it.
 */
export function CollectionList({
  rows,
  onMove,
  onRemove,
  onEmptied,
}: {
  rows: Row[];
  /** Put `id` after the first of `targets` that is still there; `null` is the top. */
  onMove: (id: string, targets: (string | null)[]) => void;
  onRemove: (item: LibraryItem) => void;
  /** The last article was taken out from here: its button is gone, so move focus. */
  onEmptied: () => void;
}) {
  const [said, setSaid] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  /** The control to focus once the list has re-rendered. */
  const refocus = useRef<{ id: string; control: string } | null>(null);
  const order = rows.map((row) => row.id);
  const titleOf = (id: string) => rows.find((row) => row.id === id)?.item?.title ?? "Article";

  /** Move to `index` in the list as shown. */
  function moveTo(id: string, index: number, shown: string[] = order) {
    const from = shown.indexOf(id);
    const to = Math.max(0, Math.min(shown.length - 1, index));
    if (from === -1) return;
    if (to === from) {
      setSaid(`${titleOf(id)} is already ${to === 0 ? "first" : "last"}.`);
      return;
    }
    const others = shown.filter((x) => x !== id);
    onMove(id, [...others.slice(0, to).reverse(), null]);
    setSaid(`${titleOf(id)} moved to position ${to + 1} of ${shown.length}.`);
  }

  const drag = useDragOrder({
    listRef,
    order,
    onDrop: (id, index, shown) => {
      refocus.current = { id, control: "handle" };
      moveTo(id, index, shown);
    },
    onCancel: () => setSaid("Move cancelled."),
  });

  useEffect(() => {
    const want = refocus.current;
    if (!want) return;
    refocus.current = null;
    const row = [...(listRef.current?.children ?? [])].find(
      (el) => (el as HTMLElement).dataset.id === want.id,
    );
    row?.querySelector<HTMLElement>(`[data-control="${want.control}"]`)?.focus();
  });

  function step(id: string, index: number, control: string) {
    refocus.current = { id, control };
    moveTo(id, index);
  }

  function remove(item: LibraryItem, index: number) {
    const neighbour = order[index + 1] ?? order[index - 1];
    onRemove(item);
    setSaid(`${item.title} taken out.`);
    if (neighbour) refocus.current = { id: neighbour, control: "remove" };
    else onEmptied();
  }

  function onHandleKey(e: KeyboardEvent, id: string, index: number) {
    const to = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      Home: 0,
      End: order.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    step(id, to, "handle");
  }

  return (
    <>
      <p id="reorder-help" className="sr-only">
        Drag, or press the up and down arrow keys to move. Home and End move to the top and bottom.
      </p>
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
      <ol ref={listRef} className="flex flex-col gap-2" aria-label="Articles in reading order">
        {rows.map(({ id, item }, index) => {
          const shift = drag.shiftOf(id);
          const lifted = drag.dragging === id;
          return (
            <li
              key={id}
              data-id={id}
              style={
                shift === null
                  ? undefined
                  : ({ transform: `translateY(${shift}px)` } as CSSProperties)
              }
              className={cn(
                "kami-sheet relative flex flex-wrap items-center gap-x-1 py-2 pr-2 pl-1 sm:flex-nowrap",
                drag.dragging &&
                  !lifted &&
                  "transition-transform duration-150 motion-reduce:transition-none",
                lifted && "z-10 shadow-[var(--g-shadow-lifted)] select-none",
              )}
            >
              {item ? (
                <>
                  <button
                    type="button"
                    data-control="handle"
                    aria-label={`Reorder ${item.title}`}
                    aria-describedby="reorder-help"
                    className={cn(
                      CONTROL,
                      "touch-none select-none",
                      lifted ? "cursor-grabbing" : "cursor-grab",
                    )}
                    onKeyDown={(e) => onHandleKey(e, id, index)}
                    {...drag.handleProps(id)}
                  >
                    <GripVertical className="size-4" aria-hidden="true" />
                  </button>
                  <Link
                    to="/read"
                    search={{ id }}
                    draggable={false}
                    className="group/title flex min-h-11 min-w-0 flex-1 basis-40 items-center gap-3 rounded-xl px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
                  >
                    <span
                      className="w-6 shrink-0 text-center font-display text-lg text-ink-muted italic tabular-nums"
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span
                        className={cn(
                          "line-clamp-2 font-display text-[17px] leading-snug break-words group-hover/title:text-persimmon",
                          item.archived ? "text-ink-muted" : "text-ink",
                        )}
                      >
                        {item.title}
                      </span>
                      <span className="mt-0.5 block truncate font-sans text-[13px] text-ink-muted">
                        {item.archived ? "Read · " : ""}
                        {[item.author || item.siteName, mins(item.readingMinutes)]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </Link>
                  <span className="ml-auto flex items-center">
                    <button
                      type="button"
                      data-control="up"
                      className={CONTROL}
                      aria-label={`Move ${item.title} up`}
                      aria-disabled={index === 0}
                      onClick={() => step(id, index - 1, "up")}
                    >
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-control="down"
                      className={CONTROL}
                      aria-label={`Move ${item.title} down`}
                      aria-disabled={index === rows.length - 1}
                      onClick={() => step(id, index + 1, "down")}
                    >
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-control="remove"
                      className={CONTROL}
                      aria-label={`Take ${item.title} out of this collection`}
                      onClick={() => remove(item, index)}
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </span>
                </>
              ) : (
                <span className="flex min-h-11 w-full items-center gap-3 px-3" role="status">
                  <span className="sr-only">Loading an article…</span>
                  <span
                    className="h-4 w-2/3 animate-pulse rounded-full bg-paper-warm"
                    aria-hidden="true"
                  />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
