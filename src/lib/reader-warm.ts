import { libraryApi } from "@/lib/api/library";
import type { LibraryItem } from "@/lib/library-item";

/**
 * Article-body prefetch for the reader. The lean library boot omits bodies,
 * so opening a work costs a round trip after the reader mounts. Hovering or
 * focusing a card starts that request early; the reader then picks up the
 * in-flight promise instead of asking again. Prefetched bodies stay out of
 * the store until the reader opens, so hovering never re-renders the list.
 */
const MAX_ENTRIES = 12;
const inflight = new Map<string, Promise<LibraryItem | null>>();

/** True for bodies the reader must load or upgrade (see `isStubBody` in routes/read). */
function needsBody(item: Pick<LibraryItem, "contentHtml">): boolean {
  return !item.contentHtml.trim() || item.contentHtml.includes("Saved as a link.");
}

/** Start loading an article body if the reader will need it. Safe to call often. */
export function prefetchArticleBody(item: Pick<LibraryItem, "id" | "contentHtml">): void {
  if (!needsBody(item) || inflight.has(item.id)) return;
  const request = libraryApi.items.get(item.id).catch(() => {
    // A failed prefetch must not poison the reader's own attempt.
    inflight.delete(item.id);
    return null;
  });
  inflight.set(item.id, request);
  while (inflight.size > MAX_ENTRIES) {
    const oldest = inflight.keys().next().value;
    if (oldest === undefined) break;
    inflight.delete(oldest);
  }
}

/** The article body from a prefetch if one is pending or done, else a fresh request. */
export function takeArticleBody(id: string): Promise<LibraryItem | null> {
  const pending = inflight.get(id);
  inflight.delete(id);
  if (!pending) return libraryApi.items.get(id);
  // A prefetch that failed resolves null: ask once more so errors surface as before.
  return pending.then((item) => item ?? libraryApi.items.get(id));
}
