import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db.server";
import { listMembers, lists, userFeatureFlags, type ItemStatus, type ItemType } from "@/lib/schema";
import type { ShelfRole } from "@/lib/shelf-sharing.ts";
import type { ShelfTab } from "@/lib/shelves.ts";
import { tableForType } from "@/lib/shelves-db.server.ts";
import { forbidden, notFound } from "@/server/http";

/**
 * Who may use a shelf. **Every** read or write of a shelf item goes through
 * one of these; nothing else should compare owner or member ids.
 *
 * - Personal shelf (`shared_at` is null): its owner only.
 * - Shared shelf: its owner, and members for as long as the owner's `sharing`
 *   flag is on. Checked in the database on every request and never cached, so
 *   removing someone takes effect at once.
 *
 * Missing and "not yours" are the same 404.
 */

/** Personal shelves of `userId`. For lists, counts, imports, the review: anything about one person. */
export const personalLists = (userId: string) =>
  and(eq(lists.ownerId, userId), isNull(lists.sharedAt));

/** Membership of `userId` on `lists`, for a left join. */
const membership = (userId: string) =>
  and(eq(listMembers.listId, lists.id), eq(listMembers.userId, userId));

const ownerFlag = eq(userFeatureFlags.userId, lists.ownerId);

/** True where the joined member row and owner's flag open a shared shelf to `userId`. */
export const sharedWith = (userId: string) =>
  and(
    isNotNull(lists.sharedAt),
    or(
      eq(lists.ownerId, userId),
      and(isNotNull(listMembers.id), eq(userFeatureFlags.sharing, true)),
    ),
  );

export const sharedJoins = { membership, ownerFlag };

export type ItemAccess = {
  id: string;
  title: string;
  status: ItemStatus;
  listId: string;
  listName: string;
  role: ShelfRole;
  /** On a shared shelf: log what happened, and leave everyone's Compass alone. */
  shared: boolean;
};

async function findItem(
  userId: string,
  type: ItemType,
  id: string,
  personalOnly: boolean,
): Promise<ItemAccess | null> {
  const db = await getDb();
  const table = tableForType(type);
  const [row] = await db
    .select({
      id: table.id,
      title: table.title,
      status: table.status,
      listId: table.listId,
      listName: lists.name,
      ownerId: lists.ownerId,
      sharedAt: lists.sharedAt,
    })
    .from(table)
    .innerJoin(lists, eq(table.listId, lists.id))
    .leftJoin(listMembers, membership(userId))
    .leftJoin(userFeatureFlags, ownerFlag)
    .where(
      and(
        eq(table.id, id),
        personalOnly ? personalLists(userId) : or(personalLists(userId), sharedWith(userId)),
      ),
    )
    .limit(1);
  if (!row) return null;
  const { ownerId, sharedAt, ...item } = row;
  return { ...item, role: ownerId === userId ? "owner" : "editor", shared: sharedAt !== null };
}

/** An item on a shelf `userId` can use, or null. */
export const findItemAccess = (userId: string, type: ItemType, id: string) =>
  findItem(userId, type, id, false);

/** An item on a shelf `userId` can use; 404 otherwise. */
export async function requireItem(userId: string, type: ItemType, id: string): Promise<ItemAccess> {
  const item = await findItem(userId, type, id, false);
  if (!item) throw notFound("Item not found");
  return item;
}

/** An item on one of `userId`'s own shelves, or null. Compass links use only these. */
export const findPersonalItem = (userId: string, type: ItemType, id: string) =>
  findItem(userId, type, id, true);

export type SharedShelfAccess = {
  id: string;
  name: string;
  type: ShelfTab;
  ownerId: string;
  role: ShelfRole;
  joinCode: string | null;
  /** Whether the owner's `sharing` flag is on. Always true for an editor. */
  sharingOn: boolean;
};

/** A shared shelf `userId` belongs to; 404 otherwise, 403 when `role: "owner"` and they are an editor. */
export async function requireSharedShelf(
  userId: string,
  listId: string,
  opts: { role?: "owner" } = {},
): Promise<SharedShelfAccess> {
  const db = await getDb();
  const [row] = await db
    .select({
      id: lists.id,
      name: lists.name,
      type: lists.type,
      ownerId: lists.ownerId,
      joinCode: lists.joinCode,
      sharingOn: sql<boolean>`coalesce(${userFeatureFlags.sharing}, false)`,
    })
    .from(lists)
    .leftJoin(listMembers, membership(userId))
    .leftJoin(userFeatureFlags, ownerFlag)
    .where(and(eq(lists.id, listId), sharedWith(userId)))
    .limit(1);
  if (!row) throw notFound("Shelf not found");
  const role = row.ownerId === userId ? "owner" : "editor";
  if (opts.role === "owner" && role !== "owner")
    throw forbidden("Only the person who made this shelf can do that.");
  // Shared shelves are only ever made with a `ShelfTab` type.
  return { ...row, type: row.type as ShelfTab, role };
}
