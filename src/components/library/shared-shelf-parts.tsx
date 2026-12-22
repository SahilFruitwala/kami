import { useId, useState, type FormEvent } from "react";
import { LoaderCircle, Lock, Plus, Users } from "lucide-react";
import { GlossChip } from "@/components/gloss/index.ts";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useCreateSharedShelf } from "@/hooks/use-shared-shelves.ts";
import { errorMessage } from "@/lib/errors";
import { MAX_SHELF_NAME, type ItemShelf, type SharedShelfSummary } from "@/lib/shelf-sharing.ts";
import type { ShelfTab } from "@/lib/shelves.ts";

/** Your own shelf, the ones shared with you, and (if you may) a new one. */
export function ShelfSwitcher({
  ownName,
  shelves,
  current,
  canCreate,
  onPick,
  onCreate,
}: {
  ownName: string;
  shelves: SharedShelfSummary[];
  current: string | undefined;
  canCreate: boolean;
  onPick: (id: string | undefined) => void;
  onCreate: () => void;
}) {
  return (
    <div role="group" aria-label="Choose a shelf" className="mb-6 flex flex-wrap gap-2">
      <GlossChip
        active={!current}
        onClick={() => current && onPick(undefined)}
        icon={<Lock className="size-3" aria-hidden="true" />}
      >
        {ownName}
      </GlossChip>
      {shelves.map((s) => (
        <GlossChip
          key={s.id}
          active={s.id === current}
          onClick={() => s.id !== current && onPick(s.id)}
          icon={<Users className="size-3" aria-hidden="true" />}
        >
          <span className="max-w-[14rem] truncate">{s.name}</span>
          <span className="sr-only">, shared shelf</span>
        </GlossChip>
      ))}
      {canCreate ? (
        <button type="button" className="g-chip" onClick={onCreate}>
          <span className="g-chip-icon">
            <Plus className="size-3" aria-hidden="true" />
          </span>
          New shared shelf
        </button>
      ) : null}
    </div>
  );
}

/** On an item: which shared shelf it is on, and what that means. */
export function SharedItemNote({ shelf }: { shelf: ItemShelf }) {
  const by = shelf.addedBy;
  return (
    <p className="flex items-start gap-2 rounded-xl bg-paper-warm px-3 py-2 font-sans text-[13px] text-ink-soft">
      <Users className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        On the shared shelf <strong className="font-semibold text-ink">{shelf.name}</strong>
        {by ? `, added by ${by.isYou ? "you" : by.name}` : ""}. Everyone on it sees and changes the
        same notes and progress.
      </span>
    </p>
  );
}

export function NewSharedShelfDialog({
  open,
  type,
  unit,
  onClose,
  onCreated,
}: {
  open: boolean;
  type: ShelfTab;
  /** "movies", "books". */
  unit: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New shared shelf</DialogTitle>
          <DialogDescription>
            A separate shelf of {unit} for you and the people you invite. Everyone on it can add,
            change and remove things, and shares the same notes and progress. Your own shelf stays
            private.
          </DialogDescription>
        </DialogHeader>
        <NewShelfForm type={type} onCreated={onCreated} />
      </DialogContent>
    </Dialog>
  );
}

function NewShelfForm({ type, onCreated }: { type: ShelfTab; onCreated: (id: string) => void }) {
  const fieldId = useId();
  const [name, setName] = useState("");
  const create = useCreateSharedShelf();

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || create.isPending) return;
    create.mutate({ name: name.trim(), type }, { onSuccess: ({ id }) => onCreated(id) });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor={fieldId} className="font-sans text-xs font-semibold text-ink">
          Name
        </label>
        <Input
          id={fieldId}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_SHELF_NAME}
          placeholder="Movie night"
          autoComplete="off"
          required
        />
      </div>
      {create.isError ? (
        <p role="alert" className="font-sans text-sm font-medium text-hanko">
          {errorMessage(create.error, "Couldn't make that shelf.")}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          {create.isPending ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          ) : null}
          Make shelf
        </Button>
      </div>
    </form>
  );
}
