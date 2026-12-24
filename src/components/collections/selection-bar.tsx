import { useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { AddToCollectionDialog } from "@/components/collections/add-to-collection-dialog.tsx";
import { addToCollection } from "@/lib/collection-actions.ts";
import type { Collection } from "@/lib/collections.ts";

/**
 * What to do with the articles picked in the library. Floats clear of the tab
 * bar and the mini player.
 */
export function SelectionBar({
  picked,
  collection,
  onDone,
}: {
  picked: string[];
  /** Adding to this one; without it, the reader chooses. */
  collection: Collection | null;
  /** Added, or cancelled. */
  onDone: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const none = picked.length === 0;

  // On the body: the page's entrance animation would otherwise pin it to the page, not the screen.
  return createPortal(
    <div className="gloss contents">
      <div
        role="region"
        aria-label="Selected articles"
        className="g-bar-in fixed inset-x-2 bottom-[max(4rem+env(safe-area-inset-bottom),var(--mini-bar-top)+0.5rem)] z-40 mx-auto flex max-w-lg items-center gap-2 rounded-2xl bg-surface/95 p-2 pl-4 shadow-[var(--shadow-raised)] backdrop-blur-xl lg:bottom-[max(1rem,var(--mini-bar-top)+0.5rem)]"
      >
        <p className="min-w-0 flex-1 font-sans text-sm text-ink" role="status">
          {none ? "Pick articles" : `${picked.length} selected`}
        </p>
        <button type="button" className="g-btn min-h-11 px-3 text-ink-soft" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="g-btn g-btn--ink min-h-11 disabled:opacity-40"
          disabled={none}
          onClick={() => {
            if (!collection) {
              setChoosing(true);
              return;
            }
            const added = addToCollection(collection.id, picked);
            if (added) toast.success(`Added ${added} ${added === 1 ? "article" : "articles"}`);
            onDone();
          }}
        >
          {collection ? "Add" : "Add to…"}
        </button>
      </div>
      <AddToCollectionDialog
        open={choosing}
        onOpenChange={setChoosing}
        articleIds={picked}
        onAdded={onDone}
      />
    </div>,
    document.body,
  );
}
