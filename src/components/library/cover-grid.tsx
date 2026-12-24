import { useMemo } from "react";
import { Check } from "lucide-react";
import { Cover, mins } from "@/components/home/today-desk.tsx";
import type { LibraryItem } from "@/lib/library-item.ts";
import { useWarmReader } from "@/hooks/use-warm-reader.ts";
import { cn } from "@/lib/utils.ts";

/** Front-loaded cascade: early covers spread out, later ones bunch up, capped at ~260ms. */
const delay = (i: number) => `${Math.round(Math.sqrt(Math.min(i, 16)) * 65)}ms`;

export type Selection = {
  picked: readonly string[];
  /** Already in the collection being added to: shown, but not up for picking. */
  taken: readonly string[];
  onToggle: (id: string) => void;
};

/**
 * Library as a wall of covers: titles readable at a glance, real hero images,
 * reading time underneath. Covers that are already on screen never replay
 * their entrance when filters change; only newcomers fade in.
 */
export function CoverGrid({
  items,
  onOpen,
  selection,
}: {
  items: LibraryItem[];
  onOpen: (item: LibraryItem) => void;
  /** Picking several: a tap picks a cover instead of opening it. */
  selection?: Selection;
}) {
  const warmReader = useWarmReader();
  const picked = useMemo(() => new Set(selection?.picked), [selection?.picked]);
  const taken = useMemo(() => new Set(selection?.taken), [selection?.taken]);
  return (
    <ul className="rd-lib-grid" role="list">
      {items.map((item, i) => (
        <li
          key={item.id}
          className="rd-lib-card rd-enter"
          style={{ "--enter-delay": delay(i) } as React.CSSProperties}
        >
          <button
            type="button"
            className="rd-lib-open relative aria-disabled:cursor-default aria-disabled:opacity-60"
            aria-pressed={selection ? picked.has(item.id) || taken.has(item.id) : undefined}
            aria-disabled={taken.has(item.id) || undefined}
            onClick={() => {
              if (!selection) onOpen(item);
              else if (!taken.has(item.id)) selection.onToggle(item.id);
            }}
            onPointerEnter={() => warmReader(item)}
            onFocus={() => warmReader(item)}
          >
            {selection ? (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-2 right-2 z-10 flex size-7 items-center justify-center rounded-full border-2 border-white shadow-[var(--shadow-raised)]",
                  picked.has(item.id) || taken.has(item.id)
                    ? "bg-persimmon text-white"
                    : "bg-black/35 text-transparent",
                )}
              >
                <Check className="size-4" strokeWidth={3} />
              </span>
            ) : null}
            <Cover item={item} />
            <h5>{item.title}</h5>
            <span className="rd-sub">
              <span>{item.author || item.siteName}</span>
              <span>
                {item.highlights.length ? `${item.highlights.length} ✎ · ` : ""}
                {mins(item.readingMinutes)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
