import type { LibraryItemPatch, LibraryTagOp } from "@/lib/api/library";
import {
  applyCollectionOp,
  dropArticle,
  type Anchors,
  type Collection,
  type CollectionOp,
} from "@/lib/collections";
import type { Folder, LibraryItem } from "@/lib/library-item";

/** Library writes as data, so the outbox can be saved and replayed after a reload. */
export type LibraryOp =
  | { kind: "upsert"; item: LibraryItem }
  /** `at`: when the reader made the change, for one that is dated (archiving). */
  | { kind: "patch"; id: string; patch: LibraryItemPatch; at?: number }
  | { kind: "remove"; id: string }
  | { kind: "tags"; op: LibraryTagOp }
  | { kind: "folderAdd"; folder: Folder }
  | { kind: "folderRename"; id: string; name: string }
  | { kind: "folderRemove"; id: string }
  | CollectionOp;

export function isCollectionOp(op: LibraryOp): op is CollectionOp {
  return op.kind.startsWith("collection");
}

/** The same op with its article ids passed through `rename`; the op itself when none changed. */
export function renameArticles(op: CollectionOp, rename: (id: string) => string): CollectionOp {
  if (articlesIn(op).every((id) => rename(id) === id)) return op;
  const anchors = (after: Anchors) => after.map((id) => (id === null ? null : rename(id)));
  switch (op.kind) {
    case "collectionAdd":
      return {
        ...op,
        articleIds: op.articleIds.map(rename),
        ...(op.after ? { after: anchors(op.after) } : {}),
      };
    case "collectionMove":
      return { ...op, articleId: rename(op.articleId), after: anchors(op.after) };
    case "collectionRemove":
      return { ...op, articleId: rename(op.articleId) };
    case "collectionReplace":
      return { ...op, from: rename(op.from), to: rename(op.to) };
    default:
      return op;
  }
}

/** Every article an op names. */
export function articlesIn(op: CollectionOp): string[] {
  const named = (after: Anchors = []) => after.filter((id) => id !== null);
  switch (op.kind) {
    case "collectionAdd":
      return [...op.articleIds, ...named(op.after)];
    case "collectionMove":
      return [op.articleId, ...named(op.after)];
    case "collectionRemove":
      return [op.articleId];
    case "collectionReplace":
      return [op.from, op.to];
    default:
      return [];
  }
}

/**
 * The server's collections, with changes this device made that it may not have
 * had yet. Safe to apply to collections that already have them.
 */
export function replayOnCollections(
  collections: Collection[],
  ops: readonly LibraryOp[],
): Collection[] {
  let next = collections;
  for (const op of ops) {
    if (op.kind === "remove") next = dropArticle(next, op.id);
    else if (isCollectionOp(op)) next = applyCollectionOp(next, op);
  }
  return next;
}
