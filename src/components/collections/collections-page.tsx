import { useEffect, useMemo, useRef } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ListOrdered } from "lucide-react";
import { NewCollectionForm } from "@/components/collections/new-collection-form.tsx";
import { GlossColumn, GlossHeader, GlossPage } from "@/components/gloss/index.ts";
import { indexById, viewCollection } from "@/lib/collections.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { useLibraryStore } from "@/lib/store.ts";

/** Every collection, with what each would have the reader read next. */
export function CollectionsPage() {
  const navigate = useNavigate();
  const titleRef = useRef<HTMLSpanElement>(null);
  // Arriving here, say after deleting a collection, starts at the title.
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), []);
  const collections = useLibraryStore((s) => s.collections);
  const library = useLibraryStore((s) => s.library);
  const settled = useLibraryStore((s) => s.libraryComplete);
  const views = useMemo(
    () =>
      collections.map((c) => ({
        ...c,
        view: viewCollection<LibraryItem>(c, indexById(library), settled),
      })),
    [collections, library, settled],
  );

  return (
    <GlossPage>
      <GlossHeader
        eyebrow={
          <Link to="/library" className="hover:text-ink">
            Library
          </Link>
        }
        icon={<ListOrdered aria-hidden="true" />}
        title={
          <span ref={titleRef} tabIndex={-1} className="outline-none">
            Collections
          </span>
        }
        description="Reading lists in the order you choose. Make one Up Next and it leads your Home."
      />
      <GlossColumn className="pt-6 pb-16">
        <NewCollectionForm
          onCreated={(id) => void navigate({ to: "/collections/$id", params: { id } })}
        />
        {views.length === 0 ? (
          <p className="mt-10 max-w-md font-display text-xl text-ink-soft italic">
            No collections yet. Start one for the weekend, a topic, or the three things you keep
            meaning to read.
          </p>
        ) : (
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            {views.map(({ id, name, isUpNext, view }) => {
              const next = view.next === "loading" ? null : view.next;
              return (
                <li key={id} className="min-w-0">
                  <Link
                    to="/collections/$id"
                    params={{ id }}
                    className="kami-sheet flex h-full min-w-0 flex-col gap-1 p-5 transition-shadow hover:shadow-[var(--g-shadow-lifted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 font-display text-[22px] leading-tight break-words text-ink">
                        {name}
                      </span>
                      {isUpNext ? <UpNextBadge /> : null}
                    </span>
                    <span className="font-sans text-[13px] text-ink-muted">
                      {view.rows.length === 0
                        ? "Empty"
                        : view.loading > 0
                          ? `${view.rows.length} ${view.rows.length === 1 ? "article" : "articles"}`
                          : view.unread.length === 0
                            ? "All read"
                            : `${view.unread.length} of ${view.rows.length} left to read`}
                    </span>
                    {next ? (
                      <span className="mt-2 truncate font-sans text-sm text-ink-soft">
                        Next: {next.title}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </GlossColumn>
    </GlossPage>
  );
}

function UpNextBadge() {
  return (
    <span className="mt-1 shrink-0 rounded-full bg-persimmon px-2.5 py-0.5 font-sans text-xs font-semibold text-white">
      Up Next
    </span>
  );
}
