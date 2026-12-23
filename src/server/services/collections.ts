import "@tanstack/react-start/server-only";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { invalidateUserCache } from "@/lib/cache.server.ts";
import {
  COLLECTION_LIMITS as C,
  addToOrder,
  moveInOrder,
  replaceInOrder,
  type Collection,
} from "@/lib/collections";
import { getDb, type AppDb } from "@/lib/db.server";
import { LIBRARY_LIMITS, type LibraryItem } from "@/lib/library-item";
import { articleListColumns, rowToItem } from "@/lib/library-rows.server.ts";
import { articles, collectionItems, collections, user } from "@/lib/schema";
import {
  addToCollectionBody,
  createCollectionBody,
  moveInCollectionBody,
  patchCollectionBody,
  replaceArticleBody,
} from "@/lib/api/schemas/collections";
import { conflict, notFound } from "@/server/http";

export {
  addToCollectionBody,
  createCollectionBody,
  moveInCollectionBody,
  patchCollectionBody,
  replaceArticleBody,
};

export const collectionParams = z.object({ id: z.string().min(1).max(200) });
export const collectionItemParams = collectionParams.extend({
  articleId: z.string().min(1).max(LIBRARY_LIMITS.id),
});

/**
 * Locks, always in this order so no two writers can wait on each other:
 *
 *   1. the user row (to add a collection, or to hold them all)
 *   2. collections, by id
 *   3. articles, by id (a key-share lock: "this must not be deleted now")
 *   4. collection_items
 *
 * Anything that deletes articles takes 2 first (`lockCollections`), because
 * the cascade reaches 4.
 */
type Tx = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

const NOT_FOUND = "Collection not found";

/** One writer at a time among those that count, or hold, all of a user's collections. */
async function lockOwner(tx: Tx, userId: string): Promise<void> {
  await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("no key update");
}

/**
 * Hold every collection of this user until the transaction ends. The user row
 * keeps out a new one, which this couldn't see and would have to lock late.
 */
export async function lockCollections(tx: Tx, userId: string): Promise<void> {
  await lockOwner(tx, userId);
  await tx
    .select({ id: collections.id })
    .from(collections)
    .where(eq(collections.userId, userId))
    .orderBy(asc(collections.id))
    .for("update");
}

/** Hold one collection. 404 when it is missing or somebody else's. */
async function lockCollection(tx: Tx, userId: string, id: string): Promise<void> {
  const rows = await tx
    .select({ id: collections.id })
    .from(collections)
    .where(and(eq(collections.id, id), eq(collections.userId, userId)))
    .for("update");
  if (!rows[0]) throw notFound(NOT_FOUND);
}

/** Which of `ids` are this user's articles; they can't be deleted until the transaction ends. */
async function holdArticles(tx: Tx, userId: string, ids: string[]): Promise<Set<string>> {
  const rows = await tx
    .select({ id: articles.id })
    .from(articles)
    .where(and(eq(articles.userId, userId), inArray(articles.id, ids)))
    .orderBy(asc(articles.id))
    .for("key share");
  return new Set(rows.map((r) => r.id));
}

async function readOrder(tx: Tx, collectionId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: collectionItems.articleId })
    .from(collectionItems)
    .where(eq(collectionItems.collectionId, collectionId))
    .orderBy(asc(collectionItems.position));
  return rows.map((r) => r.id);
}

/** Store `order` as positions 1..n: new articles are inserted, the rest renumbered. */
async function writeOrder(tx: Tx, collectionId: string, order: string[]): Promise<void> {
  if (order.length === 0) return;
  await tx.execute(sql`
    insert into collection_items (collection_id, article_id, position)
    select ${collectionId}, v.id, v.n
    from jsonb_array_elements_text(${JSON.stringify(order)}::jsonb) with ordinality as v(id, n)
    on conflict (collection_id, article_id)
      do update set position = excluded.position
      where collection_items.position <> excluded.position`);
}

/** Every collection of this user with its articles in order, oldest collection first. */
export async function loadCollections(
  userId: string,
  db?: Pick<AppDb, "execute">,
): Promise<Collection[]> {
  const { rows } = await (db ?? (await getDb())).execute<{
    id: string;
    name: string;
    is_up_next: boolean;
    article_ids: string[];
  }>(sql`
    select c.id, c.name, c.is_up_next,
      coalesce(
        jsonb_agg(i.article_id order by i.position) filter (where i.article_id is not null),
        '[]'::jsonb
      ) as article_ids
    from collections c
    left join collection_items i on i.collection_id = c.id
    where c.user_id = ${userId}
    group by c.id
    order by c.created_at, c.id`);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    isUpNext: r.is_up_next,
    articleIds: r.article_ids,
  }));
}

/**
 * The unread (not archived) articles of a collection in order, without their
 * bodies. Empty when the collection isn't this user's.
 */
export async function unreadInCollection(
  userId: string,
  collectionId: string,
  limit: number = C.items,
): Promise<LibraryItem[]> {
  const db = await getDb();
  const rows = await db
    .select(articleListColumns)
    .from(collectionItems)
    .innerJoin(collections, eq(collections.id, collectionItems.collectionId))
    .innerJoin(articles, eq(articles.id, collectionItems.articleId))
    .where(
      and(
        eq(collectionItems.collectionId, collectionId),
        eq(collections.userId, userId),
        eq(articles.userId, userId),
        eq(articles.archived, false),
      ),
    )
    .orderBy(asc(collectionItems.position))
    .limit(limit);
  return rows.map((row) => rowToItem(row));
}

/** Run a write, then answer with the user's collections as it left them. */
async function write<T extends object>(
  userId: string,
  run: (tx: Tx) => Promise<T | void>,
): Promise<T & { collections: Collection[] }> {
  const db = await getDb();
  const result = await db.transaction(async (tx) => {
    const extra = await run(tx);
    return { ...(extra as T), collections: await loadCollections(userId, tx) };
  });
  await invalidateUserCache(userId, "library");
  return result;
}

export async function listCollections(userId: string) {
  return { collections: await loadCollections(userId) };
}

/** Create, or do nothing when this user already has it (a retried request). */
export async function createCollection(
  userId: string,
  data: z.output<typeof createCollectionBody>,
) {
  return write(userId, async (tx) => {
    // Two creates at once must not both see room for one more.
    await lockOwner(tx, userId);
    const [existing] = await tx
      .select({ userId: collections.userId })
      .from(collections)
      .where(eq(collections.id, data.id));
    if (existing?.userId === userId) return;
    if (existing) throw conflict("Could not create that collection. Please try again.");
    const [row] = await tx
      .select({ value: count() })
      .from(collections)
      .where(eq(collections.userId, userId));
    if (Number(row?.value ?? 0) >= C.collections) {
      throw conflict(`You can keep up to ${C.collections} collections.`);
    }
    await tx.insert(collections).values({ id: data.id, userId, name: data.name });
  });
}

/** Rename, and/or make it (or stop it being) Up Next. */
export async function patchCollection(
  userId: string,
  id: string,
  data: z.output<typeof patchCollectionBody>,
) {
  return write(userId, async (tx) => {
    // Making one Up Next changes another, so hold them all.
    if (data.upNext) await lockCollections(tx, userId);
    await lockCollection(tx, userId, id);
    if (data.upNext) {
      await tx
        .update(collections)
        .set({ isUpNext: false })
        .where(and(eq(collections.userId, userId), eq(collections.isUpNext, true)));
    }
    await tx
      .update(collections)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.upNext !== undefined ? { isUpNext: data.upNext } : {}),
      })
      .where(eq(collections.id, id));
  });
}

/** Delete the list. Its articles stay in the library. */
export async function deleteCollection(userId: string, id: string) {
  return write(userId, async (tx) => {
    await lockCollection(tx, userId, id);
    await tx.delete(collections).where(eq(collections.id, id));
  });
}

/**
 * Add articles together, at the end or at `after`. Ones already there stay
 * where they are. Ones that aren't this user's (or are gone) are listed in
 * `missing` and the rest are added; 404 when none is left.
 */
export async function addToCollection(
  userId: string,
  id: string,
  data: z.output<typeof addToCollectionBody>,
) {
  return write(userId, async (tx) => {
    await lockCollection(tx, userId, id);
    const wanted = [...new Set(data.articleIds)];
    const owned = await holdArticles(tx, userId, wanted);
    const found = wanted.filter((a) => owned.has(a));
    if (found.length === 0) throw notFound("Article not found");

    const order = await readOrder(tx, id);
    const present = new Set(order);
    const fresh = found.filter((a) => !present.has(a));
    const fits = fresh.slice(0, Math.max(0, C.items - order.length));
    if (fresh.length && !fits.length) {
      throw conflict(`A collection holds up to ${C.items} articles.`);
    }
    if (fits.length) await writeOrder(tx, id, addToOrder(order, fits, data.after));
    return { missing: wanted.filter((a) => !owned.has(a)) };
  });
}

/** Move one article within a collection. 404 when it isn't in it any more. */
export async function moveInCollection(
  userId: string,
  id: string,
  articleId: string,
  data: z.output<typeof moveInCollectionBody>,
) {
  return write(userId, async (tx) => {
    await lockCollection(tx, userId, id);
    const order = await readOrder(tx, id);
    if (!order.includes(articleId)) throw notFound("Article not in this collection");
    await writeOrder(tx, id, moveInOrder(order, articleId, data.after));
  });
}

/** Take an article out. It stays in the library. */
export async function removeFromCollection(userId: string, id: string, articleId: string) {
  return write(userId, async (tx) => {
    await lockCollection(tx, userId, id);
    await tx
      .delete(collectionItems)
      .where(and(eq(collectionItems.collectionId, id), eq(collectionItems.articleId, articleId)));
  });
}

/** Give `to` every place `from` has (merging duplicates). Both must be this user's. */
export async function replaceInCollections(
  userId: string,
  data: z.output<typeof replaceArticleBody>,
) {
  return write(userId, async (tx) => {
    await lockCollections(tx, userId);
    const { from, to } = data;
    const owned = await holdArticles(tx, userId, [from, to]);
    if (!owned.has(from) || !owned.has(to)) throw notFound("Article not found");
    if (from === to) return;
    const rows = await tx
      .select({ id: collectionItems.collectionId })
      .from(collectionItems)
      .where(eq(collectionItems.articleId, from));
    for (const { id } of rows) {
      const next = replaceInOrder(await readOrder(tx, id), from, to);
      await tx
        .delete(collectionItems)
        .where(and(eq(collectionItems.collectionId, id), eq(collectionItems.articleId, from)));
      await writeOrder(tx, id, next);
    }
  });
}
