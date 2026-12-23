import type { LibraryItemPatch, LibraryTagOp } from "@/lib/api/library";
import {
  applyCollectionOp,
  dropArticle,
  type Collection,
  type CollectionOp,
} from "@/lib/collections";
import { applyHighlightOps, applyTagOps } from "@/lib/item-ops";
import type { Folder, Highlight, LibraryItem } from "@/lib/library-item";

/** Library writes as data, so the outbox can be saved and replayed after a reload. */
export type LibraryOp =
  | { kind: "upsert"; item: LibraryItem }
  | { kind: "patch"; id: string; patch: LibraryItemPatch }
  | { kind: "remove"; id: string }
  | { kind: "tags"; op: LibraryTagOp }
  | { kind: "folderAdd"; folder: Folder }
  | { kind: "folderRename"; id: string; name: string }
  | { kind: "folderRemove"; id: string }
  | CollectionOp;

export function isCollectionOp(op: LibraryOp): op is CollectionOp {
  return op.kind.startsWith("collection");
}

/** The same op with its article ids passed through `rename`. An upsert keeps its own. */
export function renameArticles(op: LibraryOp, rename: (id: string) => string): LibraryOp {
  switch (op.kind) {
    case "patch":
    case "remove":
      return { ...op, id: rename(op.id) };
    case "collectionAdd":
      return {
        ...op,
        articleIds: op.articleIds.map(rename),
        ...(op.after ? { after: op.after.map((a) => (a === null ? null : rename(a))) } : {}),
      };
    case "collectionMove":
      return {
        ...op,
        articleId: rename(op.articleId),
        after: op.after.map((a) => (a === null ? null : rename(a))),
      };
    case "collectionRemove":
      return { ...op, articleId: rename(op.articleId) };
    case "collectionReplace":
      return { ...op, from: rename(op.from), to: rename(op.to) };
    default:
      return op;
  }
}

/** Every article an op names, other than one it saves. */
export function articlesIn(op: LibraryOp): string[] {
  const ids: string[] = [];
  renameArticles(op, (id) => {
    ids.push(id);
    return id;
  });
  return ids;
}

function patchItem(row: LibraryItem, patch: LibraryItemPatch): LibraryItem {
  const { tagOps, highlightOps, tags, highlights, ...fields } = patch;
  const next: LibraryItem = { ...row, ...fields };
  if (tags) next.tags = tags;
  if (tagOps) next.tags = applyTagOps(next.tags, tagOps);
  if (highlights) next.highlights = highlights as Highlight[];
  if (highlightOps) {
    next.highlights = applyHighlightOps(
      next.highlights,
      highlightOps as Parameters<typeof applyHighlightOps>[1],
    );
  }
  return next;
}

/**
 * Rows the server sent, with changes this device made that it may not have had
 * yet: still queued, or sent while the rows were on their way. Safe to apply
 * to rows that already have them. `additions: false` leaves out articles that
 * aren't among the rows (later pages of a list whose first page had them).
 */
export function replayOnArticles(
  rows: LibraryItem[],
  ops: readonly LibraryOp[],
  { additions = true }: { additions?: boolean } = {},
): LibraryItem[] {
  let next = rows;
  for (const op of ops) {
    if (op.kind === "patch") {
      next = next.map((row) => (row.id === op.id ? patchItem(row, op.patch) : row));
    } else if (op.kind === "remove") {
      next = next.filter((row) => row.id !== op.id);
    } else if (op.kind === "upsert" && additions) {
      const { item } = op;
      if (!next.some((row) => row.id === item.id || row.url === item.url)) next = [item, ...next];
    }
  }
  return next;
}

/** The same for collections. */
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
