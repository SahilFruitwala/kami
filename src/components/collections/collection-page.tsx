import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, House, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { CollectionList } from "@/components/collections/collection-list.tsx";
import { GlossColumn, GlossPage, GlossStats } from "@/components/gloss/index.ts";
import { mins } from "@/components/home/today-desk.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useCollection } from "@/hooks/use-collections.ts";
import {
  deleteCollection,
  moveInCollection,
  removeFromCollection,
  renameCollection,
  setUpNext,
} from "@/lib/collection-actions.ts";
import { COLLECTION_LIMITS } from "@/lib/collections.ts";
import { confirmAction } from "@/lib/confirm.ts";
import { loadMoreLibrary } from "@/lib/library-remote.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { useLibraryStore } from "@/lib/store.ts";

/** One collection: its order, and everything that can be done to it. */
export function CollectionPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const collection = useCollection(id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const addRef = useRef<HTMLAnchorElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState(false);

  // Arriving here (just created, or from the list) starts at the title, not on the page body.
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), [id]);

  if (!collection) {
    return (
      <GlossPage>
        <GlossColumn className="pt-14 pb-16">
          <h1 ref={headingRef} tabIndex={-1} className="g-h1 text-ink outline-none">
            Not here
          </h1>
          <p className="mt-4 font-display text-lg text-ink-soft">
            This collection may have been deleted. Its articles are still in your library.
          </p>
          <Link to="/collections" className="g-btn g-btn--ink mt-6 min-h-11">
            All collections
          </Link>
        </GlossColumn>
      </GlossPage>
    );
  }

  const { name, isUpNext } = collection.collection;
  const { rows, unread, loading, minutes } = collection;

  async function remove() {
    const ok = await confirmAction({
      title: `Delete “${name}”?`,
      description: isUpNext
        ? "The articles stay in your library. Home goes back to your newest saves."
        : "The articles stay in your library.",
      confirmLabel: "Delete collection",
    });
    if (!ok) return;
    await navigate({ to: "/collections" });
    deleteCollection(id);
    toast.success(`Deleted “${name}”`);
  }

  function takeOut(item: LibraryItem) {
    const putBack = removeFromCollection(id, item.id);
    toast.success("Taken out of this collection", {
      action: {
        label: "Undo",
        onClick: () => {
          putBack();
          // The button just pressed goes with its notice; carry on from the article.
          requestAnimationFrame(() => {
            const back = document.querySelector<HTMLElement>(
              `[data-id="${CSS.escape(item.id)}"] [data-control="remove"]`,
            );
            back?.focus();
            // As focus leaves the notices, they send it back to where it was before them.
            if (document.activeElement !== back) back?.focus();
          });
        },
      },
    });
  }

  const stopRenaming = () => {
    setRenaming(false);
    // The form is gone on the next frame; the button that opened it is back.
    requestAnimationFrame(() => renameRef.current?.focus());
  };

  return (
    <GlossPage>
      <GlossColumn className="pt-8 pb-2 sm:pt-12">
        <Link
          to="/collections"
          className="-ml-2 inline-flex min-h-11 items-center gap-2 rounded-full px-2 font-sans text-sm text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Collections
        </Link>
        {renaming ? (
          <RenameForm
            name={name}
            onCancel={stopRenaming}
            onSave={(next) => {
              renameCollection(id, next);
              stopRenaming();
            }}
          />
        ) : null}
        <h1
          ref={headingRef}
          tabIndex={-1}
          className={renaming ? "sr-only" : "g-h1 mt-2 break-words text-ink outline-none"}
        >
          {name}
        </h1>
        {rows.length > 0 ? (
          <div className="mt-4">
            <GlossStats
              parts={
                loading > 0
                  ? [{ value: rows.length, label: rows.length === 1 ? "article" : "articles" }]
                  : [
                      { value: unread.length, label: "to read" },
                      { value: rows.length - unread.length, label: "read" },
                      ...(unread.length ? [{ value: mins(minutes), label: "to go" }] : []),
                    ]
              }
            />
          </div>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={isUpNext}
            className="g-btn g-btn--ghost min-h-11"
            onClick={() => {
              setUpNext(id, !isUpNext);
              toast.success(
                isUpNext ? "Home shows your newest saves" : `“${name}” leads your Home`,
              );
            }}
          >
            {isUpNext ? (
              <Check className="size-4" aria-hidden="true" />
            ) : (
              <House className="size-4" aria-hidden="true" />
            )}
            Up Next
          </button>
          <Link
            ref={addRef}
            to="/library"
            search={{ collect: id }}
            className="g-btn g-btn--ghost min-h-11"
          >
            <Plus className="size-4" aria-hidden="true" />
            Add articles
          </Link>
          <button
            ref={renameRef}
            type="button"
            className="g-btn g-btn--ghost min-h-11"
            onClick={() => setRenaming(true)}
          >
            <Pencil className="size-4" aria-hidden="true" />
            Rename
          </button>
          <button
            type="button"
            className="g-btn g-btn--ghost min-h-11 hover:text-danger"
            onClick={() => void remove()}
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Delete
          </button>
        </div>
      </GlossColumn>

      <GlossColumn className="max-w-[860px] pt-6 pb-24 sm:mx-0 xl:ml-[max(0px,calc((100%-1200px)/2))]">
        {rows.length === 0 ? (
          <p className="max-w-md font-display text-xl text-ink-soft italic">
            Nothing in it yet. Add articles from your library, or from an article while you read it.
          </p>
        ) : (
          <>
            {loading === 0 && unread.length === 0 ? (
              <p className="mb-4 font-display text-lg text-ink-soft">
                You have read everything here.
                {isUpNext ? " Until there is more, Home shows your newest saves." : ""}
              </p>
            ) : null}
            {loading > 0 ? <StillLoading missing={loading} /> : null}
            <CollectionList
              rows={rows}
              onMove={(articleId, targets) => moveInCollection(id, articleId, targets)}
              onRemove={takeOut}
              onEmptied={() => addRef.current?.focus()}
            />
          </>
        )}
      </GlossColumn>
    </GlossPage>
  );
}

/** Older articles stopped arriving: offer another go, rather than rows that never fill. */
function StillLoading({ missing }: { missing: number }) {
  const stalled = useLibraryStore((s) => s.libraryStalled);
  const [busy, setBusy] = useState(false);
  if (!stalled) return null;
  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center gap-3 font-sans text-sm text-ink-muted"
    >
      {missing} {missing === 1 ? "article hasn't" : "articles haven't"} loaded yet.
      <button
        type="button"
        className="g-btn g-btn--ghost min-h-11"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            while (await loadMoreLibrary());
          } catch {
            toast.error("Still can't reach your library. Try again in a moment.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Loading…" : "Try again"}
      </button>
    </div>
  );
}

function RenameForm({
  name,
  onSave,
  onCancel,
}: {
  name: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(name);
  return (
    <form
      className="mt-3 flex max-w-xl flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) onSave(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <Input
        autoFocus
        aria-label="Collection name"
        value={draft}
        maxLength={COLLECTION_LIMITS.name}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        className="h-12 min-w-0 flex-1 basis-60 rounded-full bg-surface px-5 font-display text-xl"
      />
      <button type="submit" className="g-btn g-btn--ink min-h-11" disabled={!draft.trim()}>
        Save
      </button>
      <button type="button" className="g-btn g-btn--ghost min-h-11" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
