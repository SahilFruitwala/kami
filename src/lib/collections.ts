/**
 * Collections: named reading lists in an order the reader chose, one of which
 * can be Up Next. Isomorphic and pure: the server and the optimistic client
 * place articles with the same code, so what the reader sees at once is what
 * the server keeps.
 */

export const COLLECTION_LIMITS = {
  name: 60,
  collections: 50,
  items: 500,
  /** Most anchors one placement carries. */
  anchors: 20,
} as const;

export type Collection = {
  id: string;
  name: string;
  /** Leads Home. At most one per reader. */
  isUpNext: boolean;
  /** In reading order. */
  articleIds: string[];
  /**
   * Client only: the order with articles that have left it since the page
   * loaded still in it, so putting several back, in any sequence, returns each
   * to its own place.
   */
  trail?: string[];
};

/**
 * Where to put an article, as intent rather than an index: straight after the
 * first of these that is still in the collection. `null` is the top.
 *
 * The first entry is what the reader asked for; the rest are the articles
 * above that one, nearest first, so when it is gone the article lands where it
 * used to be. If none is left, a moved article stays put and an added one goes
 * to the end.
 */
export type Anchors = (string | null)[];

/** Collection writes as data, for the library outbox (`library-remote.ts`). */
export type CollectionOp =
  | { kind: "collectionCreate"; collection: { id: string; name: string } }
  | { kind: "collectionPatch"; id: string; patch: { name?: string; upNext?: boolean } }
  | { kind: "collectionDelete"; id: string }
  /** Articles already in it stay where they are. Without `after`, at the end. */
  | { kind: "collectionAdd"; id: string; articleIds: string[]; after?: Anchors }
  | { kind: "collectionMove"; id: string; articleId: string; after: Anchors }
  | { kind: "collectionRemove"; id: string; articleId: string }
  /** Merging duplicates: `to` takes the places `from` had. */
  | { kind: "collectionReplace"; from: string; to: string };

/** Postgres can't store NUL, and no control character belongs in a name or an id. */
export const CONTROL_CHARACTERS = /\p{Cc}/u;

export function cleanCollectionName(name: string): string {
  const oneLine = name.replace(/\s+/g, " ").replace(/\p{Cc}/gu, "");
  return oneLine.trim().slice(0, COLLECTION_LIMITS.name).trim();
}

/** Index to insert at, or null when no anchor is left. */
function resolveAnchors(order: readonly string[], after: Anchors): number | null {
  for (const anchor of after) {
    if (anchor === null) return 0;
    const at = order.indexOf(anchor);
    if (at !== -1) return at + 1;
  }
  return null;
}

/** Add `ids` together, skipping those already in `order`. */
export function addToOrder(
  order: readonly string[],
  ids: readonly string[],
  after?: Anchors,
): string[] {
  const present = new Set(order);
  const fresh = [...new Set(ids)].filter((id) => !present.has(id));
  const at = (after && resolveAnchors(order, after)) ?? order.length;
  return [...order.slice(0, at), ...fresh, ...order.slice(at)];
}

/** Move `id` within `order`. Unchanged when it isn't there or no anchor is left. */
export function moveInOrder(order: readonly string[], id: string, after: Anchors): string[] {
  if (!order.includes(id)) return [...order];
  const rest = order.filter((x) => x !== id);
  const at = resolveAnchors(rest, after);
  if (at === null) return [...order];
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** `to` takes `from`'s place, or keeps its own when it already has one. */
export function replaceInOrder(order: readonly string[], from: string, to: string): string[] {
  if (from === to || !order.includes(from)) return [...order];
  if (order.includes(to)) return order.filter((x) => x !== from);
  return order.map((x) => (x === from ? to : x));
}

/** Anchors for putting something straight after `order[index - 1]` (index 0: the top). */
export function anchorsAt(order: readonly string[], index: number): Anchors {
  const from = Math.max(0, index - COLLECTION_LIMITS.anchors + 1);
  const above: Anchors = order.slice(from, index).reverse();
  if (from === 0) above.push(null);
  return above;
}

/** Anchors that move `id` straight after `target` (null: to the top). */
export function anchorsAfter(
  order: readonly string[],
  id: string,
  target: string | null,
): Anchors | null {
  const rest = order.filter((x) => x !== id);
  if (target === null) return [null];
  const at = rest.indexOf(target);
  return at === -1 ? null : anchorsAt(rest, at + 1);
}

function mapCollection(
  list: Collection[],
  id: string,
  fn: (c: Collection) => Collection,
): Collection[] {
  return list.map((c) => (c.id === id ? fn(c) : c));
}

function without(c: Collection, articleId: string): Collection {
  if (!c.articleIds.includes(articleId)) return c;
  return {
    ...c,
    articleIds: c.articleIds.filter((x) => x !== articleId),
    trail: c.trail ?? c.articleIds,
  };
}

/** The same edit made to the order and to the trail behind it. */
function edit(c: Collection, fn: (order: readonly string[]) => string[]): Collection {
  const articleIds = fn(c.articleIds);
  if (!c.trail) return { ...c, articleIds };
  return { ...c, articleIds, trail: fn(c.trail) };
}

function addTo(c: Collection, ids: readonly string[], after?: Anchors): Collection {
  const room = Math.max(0, COLLECTION_LIMITS.items - c.articleIds.length);
  const fresh = [...new Set(ids)].filter((id) => !c.articleIds.includes(id)).slice(0, room);
  if (fresh.length === 0) return c;
  const back = new Set(fresh);
  return edit({ ...c, trail: c.trail?.filter((id) => !back.has(id)) }, (order) =>
    addToOrder(order, fresh, after),
  );
}

/** Apply one op. Replaying an op that is already in effect changes nothing. */
export function applyCollectionOp(list: Collection[], op: CollectionOp): Collection[] {
  switch (op.kind) {
    case "collectionCreate": {
      if (list.some((c) => c.id === op.collection.id)) return list;
      return [...list, { ...op.collection, isUpNext: false, articleIds: [] }];
    }
    case "collectionPatch": {
      if (!list.some((c) => c.id === op.id)) return list;
      const { name, upNext } = op.patch;
      return list.map((c) => {
        if (c.id !== op.id) return upNext && c.isUpNext ? { ...c, isUpNext: false } : c;
        return { ...c, name: name ?? c.name, isUpNext: upNext ?? c.isUpNext };
      });
    }
    case "collectionDelete":
      return list.filter((c) => c.id !== op.id);
    case "collectionAdd":
      return mapCollection(list, op.id, (c) => addTo(c, op.articleIds, op.after));
    case "collectionMove":
      return mapCollection(list, op.id, (c) =>
        c.articleIds.includes(op.articleId)
          ? edit(c, (order) => moveInOrder(order, op.articleId, op.after))
          : c,
      );
    case "collectionRemove":
      return mapCollection(list, op.id, (c) => without(c, op.articleId));
    case "collectionReplace":
      return replaceArticle(list, op.from, op.to);
    default:
      return list;
  }
}

/** An article changed id, or was merged into another. */
export function replaceArticle(list: Collection[], from: string, to: string): Collection[] {
  if (!list.some((c) => (c.trail ?? c.articleIds).includes(from))) return list;
  return list.map((c) => edit(c, (order) => replaceInOrder(order, from, to)));
}

/** A deleted article leaves every collection. */
export function dropArticle(list: Collection[], articleId: string): Collection[] {
  return list.map((c) => without(c, articleId));
}

/** A place an article had, for putting it back. */
export type Place = { collectionId: string; after: Anchors };

/** Where `articleId` is now, in every collection that has it. */
export function placesOf(list: Collection[], articleId: string): Place[] {
  return list.flatMap((c) => {
    if (!c.articleIds.includes(articleId)) return [];
    const order = c.trail ?? c.articleIds;
    return [{ collectionId: c.id, after: anchorsAt(order, order.indexOf(articleId)) }];
  });
}

export function upNextOf(list: readonly Collection[]): Collection | null {
  return list.find((c) => c.isUpNext) ?? null;
}

type Readable = { id: string; archived: boolean };

const indexes = new WeakMap<readonly Readable[], ReadonlyMap<string, Readable>>();

/** Articles by id, built once per library snapshot. */
export function indexById<T extends Readable>(library: readonly T[]): ReadonlyMap<string, T> {
  let index = indexes.get(library);
  if (!index) {
    index = new Map(library.map((row) => [row.id, row]));
    indexes.set(library, index);
  }
  return index as ReadonlyMap<string, T>;
}

export type CollectionView<T> = {
  /** In order. `item` is null while its row is still being loaded. */
  rows: { id: string; item: T | null }[];
  /** Loaded and not archived, in order: what is left to read. */
  unread: T[];
  /**
   * The next article to read. "loading" when a row above every loaded unread
   * one hasn't arrived yet: naming a later one would make the lead jump.
   */
  next: T | "loading" | null;
  loading: number;
};

/**
 * A collection against the loaded library. While the library is still
 * arriving, a missing row is on its way; once it is settled, a missing row is
 * an article that no longer exists, and is left out.
 */
export function viewCollection<T extends Readable>(
  collection: Collection,
  byId: ReadonlyMap<string, T>,
  settled: boolean,
): CollectionView<T> {
  const rows: CollectionView<T>["rows"] = [];
  const unread: T[] = [];
  let next: CollectionView<T>["next"] = null;
  let loading = 0;
  for (const id of collection.articleIds) {
    const item = byId.get(id) ?? null;
    if (!item && settled) continue;
    rows.push({ id, item });
    if (!item) {
      loading += 1;
      next ??= "loading";
    } else if (!item.archived) {
      unread.push(item);
      next ??= item;
    }
  }
  return { rows, unread, next, loading };
}

/**
 * The unread article to read after `id` in a collection, wrapping to the first
 * unread one. Null when `id` isn't in it or nothing else is left.
 */
export function nextInCollection<T extends Readable>(
  collection: Collection,
  byId: ReadonlyMap<string, T>,
  id: string,
): T | null {
  const at = collection.articleIds.indexOf(id);
  if (at === -1) return null;
  const order = [...collection.articleIds.slice(at + 1), ...collection.articleIds.slice(0, at)];
  for (const other of order) {
    const item = byId.get(other);
    if (item && !item.archived) return item;
  }
  return null;
}
