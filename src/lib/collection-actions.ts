import { toast } from "sonner";
import {
  COLLECTION_LIMITS,
  anchorsAfter,
  cleanCollectionName,
  placesOf,
  type Collection,
} from "@/lib/collections.ts";
import type { ImportedCollection } from "@/lib/export.ts";
import { uid } from "@/lib/id.ts";
import { useLibraryStore } from "@/lib/store.ts";

/** What the collection screens do. Each shows at once and syncs through the library outbox. */

const change = (op: Parameters<ReturnType<typeof state>["changeCollections"]>[0]) =>
  state().changeCollections(op);

function state() {
  return useLibraryStore.getState();
}

const find = (id: string): Collection | undefined => state().collections.find((c) => c.id === id);

/** The new collection's id, or null when it couldn't be made. */
export function createCollection(rawName: string): string | null {
  const name = cleanCollectionName(rawName);
  if (!name) return null;
  if (state().collections.length >= COLLECTION_LIMITS.collections) {
    toast.error(`You can keep up to ${COLLECTION_LIMITS.collections} collections.`);
    return null;
  }
  const id = uid();
  change({ kind: "collectionCreate", collection: { id, name } });
  return id;
}

export function renameCollection(id: string, rawName: string): void {
  const name = cleanCollectionName(rawName);
  if (name && find(id)?.name !== name) change({ kind: "collectionPatch", id, patch: { name } });
}

export function setUpNext(id: string, upNext: boolean): void {
  change({ kind: "collectionPatch", id, patch: { upNext } });
}

export function deleteCollection(id: string): void {
  change({ kind: "collectionDelete", id });
}

/** Add articles at the end, in the order given. Returns how many were new to it. */
export function addToCollection(id: string, articleIds: string[]): number {
  const collection = find(id);
  if (!collection) return 0;
  const fresh = [...new Set(articleIds)].filter((a) => !collection.articleIds.includes(a));
  const fits = fresh.slice(0, Math.max(0, COLLECTION_LIMITS.items - collection.articleIds.length));
  if (fits.length < fresh.length) {
    toast.error(`A collection holds up to ${COLLECTION_LIMITS.items} articles.`);
  }
  if (fits.length) change({ kind: "collectionAdd", id, articleIds: fits });
  return fits.length;
}

/** Take an article out; the returned function puts it back where it was. */
export function removeFromCollection(id: string, articleId: string): () => void {
  const place = placesOf(state().collections, articleId).find((p) => p.collectionId === id);
  change({ kind: "collectionRemove", id, articleId });
  return () => {
    if (!place || !find(id)) return;
    change({ kind: "collectionAdd", id, articleIds: [articleId], after: place.after });
  };
}

/**
 * Put an article straight after the first of `targets` still in the collection
 * (`null` is the top), as the reader saw it when they let go.
 */
export function moveInCollection(id: string, articleId: string, targets: (string | null)[]): void {
  const order = find(id)?.articleIds;
  if (!order?.includes(articleId)) return;
  for (const target of targets) {
    const after = anchorsAfter(order, articleId, target);
    if (!after) continue;
    change({ kind: "collectionMove", id, articleId, after });
    return;
  }
}

/**
 * Collections from an export, once its articles are in the library. One that is
 * already here by name is added to, keeping the order it has; each stands in
 * for only one from the file, so two with the same name, or names that differ
 * only by case, stay two. Up Next is only set when the reader hasn't chosen one.
 */
export function importCollections(imported: ImportedCollection[]): void {
  const free = [...state().collections];
  const take = (matches: (c: Collection) => boolean) => {
    const at = free.findIndex(matches);
    return at === -1 ? undefined : free.splice(at, 1)[0].id;
  };
  const named = imported.map((row) => ({ ...row, name: cleanCollectionName(row.name) }));
  // Exact names first, or "weekend" could take the place "Weekend" had last time.
  const exact = named.map(({ name }) => take((c) => c.name === name));
  const ids = named.map(
    ({ name }, i) => exact[i] ?? take((c) => c.name.toLowerCase() === name.toLowerCase()),
  );
  named.forEach(({ name, isUpNext, articleIds }, i) => {
    const id = ids[i] ?? createCollection(name);
    if (!id) return;
    addToCollection(id, articleIds);
    if (isUpNext && !state().collections.some((c) => c.isUpNext)) setUpNext(id, true);
  });
}
