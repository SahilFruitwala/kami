import { useRef } from "react";
import { Check, Plus } from "lucide-react";
import { toast } from "sonner";
import { NewCollectionForm } from "@/components/collections/new-collection-form.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { addToCollection, removeFromCollection } from "@/lib/collection-actions.ts";
import { useLibraryStore } from "@/lib/store.ts";

const plural = (n: number) => `${n} ${n === 1 ? "article" : "articles"}`;

/**
 * Pick collections for one article (tap to add, tap again to take it out), or
 * one collection for several (`onAdded` then closes the selection).
 */
export function AddToCollectionDialog({
  open,
  onOpenChange,
  articleIds,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  articleIds: string[];
  onAdded?: (collectionId: string) => void;
}) {
  const collections = useLibraryStore((s) => s.collections);
  const single = articleIds.length === 1 ? articleIds[0]! : null;
  /** Taken out by mistake: tapping again returns the article to its place. */
  const putBack = useRef(new Map<string, () => void>());

  function pick(id: string, name: string, has: boolean) {
    if (single && !onAdded) {
      if (has) {
        putBack.current.set(id, removeFromCollection(id, single));
      } else {
        const restore = putBack.current.get(id);
        putBack.current.delete(id);
        if (restore) restore();
        else addToCollection(id, [single]);
      }
      return;
    }
    const added = addToCollection(id, articleIds);
    toast.success(added ? `Added ${plural(added)} to ${name}` : `Already in ${name}`);
    onOpenChange(false);
    onAdded?.(id);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        putBack.current.clear();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add to a collection</DialogTitle>
          <DialogDescription>
            {single && !onAdded
              ? "Tap a collection to add this article, or to take it out."
              : `${plural(articleIds.length)} selected.`}
          </DialogDescription>
        </DialogHeader>
        {collections.length > 0 ? (
          <ul className="-mx-2 flex max-h-[45dvh] flex-col overflow-y-auto overscroll-contain">
            {collections.map((c) => {
              const has = articleIds.every((id) => c.articleIds.includes(id));
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-pressed={has}
                    onClick={() => pick(c.id, c.name, has)}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left font-sans text-[15px] text-ink transition-colors hover:bg-paper-warm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40 focus-visible:ring-inset"
                  >
                    {has ? (
                      <Check className="size-4 shrink-0 text-persimmon" aria-hidden="true" />
                    ) : (
                      <Plus className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 break-words">{c.name}</span>
                    {c.isUpNext ? (
                      <span className="shrink-0 text-xs text-ink-muted">Up Next</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="font-display text-[17px] text-ink-soft">
            No collections yet. Name your first one.
          </p>
        )}
        <NewCollectionForm
          onCreated={(id) => {
            const added = addToCollection(id, articleIds);
            if (single && !onAdded) return;
            const name = useLibraryStore.getState().collections.find((c) => c.id === id)?.name;
            toast.success(`Added ${plural(added)} to ${name}`);
            onOpenChange(false);
            onAdded?.(id);
          }}
        />
        {single && !onAdded ? (
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
