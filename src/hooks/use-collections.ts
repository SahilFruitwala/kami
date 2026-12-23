import { useMemo } from "react";
import { indexById, upNextOf, viewCollection, type Collection } from "@/lib/collections.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { useLibraryStore } from "@/lib/store.ts";

function useView(collection: Collection | null, settled: boolean) {
  const library = useLibraryStore((s) => s.library);
  return useMemo(() => {
    if (!collection) return null;
    const view = viewCollection<LibraryItem>(collection, indexById(library), settled);
    const minutes = view.unread.reduce((n, item) => n + (item.readingMinutes || 0), 0);
    return { collection, minutes, ...view };
  }, [collection, library, settled]);
}

/** One collection against the loaded library; null when there is no such collection. */
export function useCollection(id: string) {
  const collection = useLibraryStore((s) => s.collections.find((c) => c.id === id) ?? null);
  const settled = useLibraryStore((s) => s.libraryComplete);
  return useView(collection, settled);
}

/** The Up Next collection while it has something left to read, else null. */
export function useUpNext() {
  const collection = useLibraryStore((s) => upNextOf(s.collections));
  // Older pages that failed to arrive must not keep Home waiting.
  const settled = useLibraryStore((s) => s.libraryComplete || s.libraryStalled);
  const view = useView(collection, settled);
  return view?.next ? view : null;
}
