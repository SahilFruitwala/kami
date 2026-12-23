import { useId, useState } from "react";
import { Input } from "@/components/ui/input.tsx";
import { createCollection } from "@/lib/collection-actions.ts";
import { COLLECTION_LIMITS } from "@/lib/collections.ts";

/** Name a collection and make it. `onCreated` gets its id. */
export function NewCollectionForm({ onCreated }: { onCreated: (id: string) => void }) {
  const inputId = useId();
  const [name, setName] = useState("");
  return (
    <form
      className="flex w-full max-w-md items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const id = createCollection(name);
        if (!id) return;
        setName("");
        onCreated(id);
      }}
    >
      <label htmlFor={inputId} className="sr-only">
        New collection name
      </label>
      <Input
        id={inputId}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={COLLECTION_LIMITS.name}
        placeholder="New collection…"
        autoComplete="off"
        className="h-11 min-w-0 flex-1 rounded-full bg-surface px-4"
      />
      <button
        type="submit"
        className="g-btn g-btn--ink min-h-11 shrink-0 disabled:opacity-40"
        disabled={!name.trim()}
      >
        Create
      </button>
    </form>
  );
}
