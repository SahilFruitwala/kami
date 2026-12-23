import "@tanstack/react-start/server-only";
import { randomBytes } from "node:crypto";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { ShelfDuplicate } from "@/lib/api/types";
import {
  createSharedShelfBody,
  joinCodeBody,
  renameSharedShelfBody,
  sharedItemFields,
} from "@/lib/api/schemas/shared-shelves";
import { refreshDisplayName } from "@/lib/auth/display-name.server";
import { getDb } from "@/lib/db.server";
import { userHasSharingFlag } from "@/lib/feature-flags.server.ts";
import { enforceRateLimit } from "@/lib/rate-limit.server.ts";
import { activity, listMembers, lists, user, userFeatureFlags } from "@/lib/schema";
import { requireSharedShelf, sharedJoins, sharedWith } from "@/lib/shelf-access.server.ts";
import { logActivity } from "@/lib/shelf-activity.server.ts";
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  MAX_MEMBERS,
  MAX_SHARED_SHELVES,
  codeFromInput,
  publicName,
  type ShelfActivity,
  type ShelfInvite,
  type SharedShelfDetail,
  type SharedShelfList,
  type SharedShelfSummary,
} from "@/lib/shelf-sharing.ts";
import type { ShelfCard, ShelfTab } from "@/lib/shelves.ts";
import { shelfStatus, tableForType, type DbOrTx } from "@/lib/shelves-db.server.ts";
import { badRequest, conflict, forbidden, notFound } from "@/server/http";
import { shelfCards, shelfListQuery } from "@/server/services/shelves";
import { addItemToList, duplicatesOnList, duplicatesQuery } from "@/server/services/shelves-write";

/**
 * Shelves shared with a few people: made for sharing (never a default shelf),
 * one type each, everyone equal except that one person owns it. Who may do
 * what is decided in `shelf-access.server.ts`. Items on them are read and
 * changed through the ordinary `/api/shelves/:type/:id` services.
 */

export { createSharedShelfBody, joinCodeBody, renameSharedShelfBody, sharedItemFields };

const id = z.string().min(1).max(200);
export const sharedShelfParams = z.object({ id });
export const sharedMemberParams = z.object({ id, memberId: id });
export const sharedItemsQuery = shelfListQuery;
export const sharedDuplicatesQuery = duplicatesQuery;
export const shelfActivityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});

const NO_INVITE = "This invite doesn't work. Ask for a new one.";

/** 16 characters of 5 bits each: 80 random bits. */
function newJoinCode(): string {
  return Array.from(randomBytes(CODE_LENGTH), (b) => CODE_ALPHABET[b % 32]).join("");
}

const owner = alias(user, "owner");
const everyone = alias(listMembers, "everyone");

/** Every shared shelf open to `userId`, their own and ones they joined, by name. */
export async function listSharedShelves(userId: string): Promise<SharedShelfList> {
  const db = await getDb();
  const [canCreate, rows] = await Promise.all([
    userHasSharingFlag(userId),
    db
      .select({
        id: lists.id,
        name: lists.name,
        type: lists.type,
        ownerId: lists.ownerId,
        ownerName: owner.name,
        memberCount: sql<number>`(select count(*)::int from ${listMembers} ${everyone} where ${everyone.listId} = ${lists.id})`,
      })
      .from(lists)
      .innerJoin(owner, eq(owner.id, lists.ownerId))
      .leftJoin(listMembers, sharedJoins.membership(userId))
      .leftJoin(userFeatureFlags, sharedJoins.ownerFlag)
      .where(sharedWith(userId))
      .orderBy(asc(sql`lower(${lists.name})`), asc(lists.createdAt)),
  ]);
  return {
    canCreate,
    shelves: rows.map(({ ownerId, ownerName, type, ...r }): SharedShelfSummary => ({
      ...r,
      type: type as ShelfTab,
      role: ownerId === userId ? "owner" : "editor",
      ownerName: publicName(ownerName),
    })),
  };
}

export async function getSharedShelf(userId: string, shelfId: string): Promise<SharedShelfDetail> {
  const shelf = await requireSharedShelf(userId, shelfId);
  const db = await getDb();
  const table = tableForType(shelf.type);
  const [{ n: itemCount }] = await db
    .select({ n: count() })
    .from(table)
    .where(eq(table.listId, shelfId));
  const rows = await db
    .select({
      id: listMembers.id,
      userId: listMembers.userId,
      role: listMembers.role,
      joinedAt: listMembers.createdAt,
      name: user.name,
    })
    .from(listMembers)
    .innerJoin(user, eq(user.id, listMembers.userId))
    .where(eq(listMembers.listId, shelfId))
    .orderBy(desc(sql`${listMembers.role} = 'owner'`), asc(listMembers.createdAt));
  const members = rows.map((m) => ({
    id: m.id,
    name: publicName(m.name),
    isYou: m.userId === userId,
    role: m.role,
    joinedAt: m.joinedAt.toISOString(),
  }));
  return {
    id: shelf.id,
    name: shelf.name,
    type: shelf.type,
    role: shelf.role,
    ownerName: members.find((m) => m.role === "owner")?.name ?? publicName(null),
    memberCount: members.length,
    itemCount,
    members,
    code: shelf.role === "owner" ? shelf.joinCode : null,
    sharingOn: shelf.sharingOn,
  };
}

export async function createSharedShelf(
  userId: string,
  input: z.output<typeof createSharedShelfBody>,
): Promise<{ id: string; type: ShelfTab }> {
  if (!(await userHasSharingFlag(userId)))
    throw forbidden("Shared shelves aren't switched on for your account.");
  const db = await getDb();
  const listId = crypto.randomUUID();
  await db.transaction(async (tx) => {
    // One at a time per person, so two requests can't both pass the limit.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shared-shelves:${userId}`}))`);
    const [{ n }] = await tx
      .select({ n: count() })
      .from(lists)
      .where(and(eq(lists.ownerId, userId), isNotNull(lists.sharedAt)));
    if (n >= MAX_SHARED_SHELVES)
      throw conflict(`You can have up to ${MAX_SHARED_SHELVES} shared shelves.`);
    await tx.insert(lists).values({
      id: listId,
      name: input.name,
      type: input.type,
      ownerId: userId,
      isDefault: false,
      sharedAt: new Date(),
    });
    await tx.insert(listMembers).values({ id: crypto.randomUUID(), listId, userId, role: "owner" });
    await logActivity(tx, { listId, userId, action: "created" });
  });
  await refreshDisplayName(userId);
  return { id: listId, type: input.type };
}

export async function renameSharedShelf(
  userId: string,
  shelfId: string,
  { name }: z.output<typeof renameSharedShelfBody>,
): Promise<{ name: string }> {
  await requireSharedShelf(userId, shelfId, { role: "owner" });
  const db = await getDb();
  await db.update(lists).set({ name }).where(eq(lists.id, shelfId));
  return { name };
}

/** Delete a shelf with everything on it, for everyone. */
export async function deleteSharedShelf(userId: string, shelfId: string): Promise<void> {
  await requireSharedShelf(userId, shelfId, { role: "owner" });
  const db = await getDb();
  await db.delete(lists).where(and(eq(lists.id, shelfId), isNotNull(lists.sharedAt)));
}

/** Make a join code, or replace the one there is: the old one stops working at once. */
export async function rotateJoinCode(userId: string, shelfId: string): Promise<{ code: string }> {
  const shelf = await requireSharedShelf(userId, shelfId, { role: "owner" });
  if (!shelf.sharingOn) throw forbidden("Shared shelves aren't switched on for your account.");
  const code = newJoinCode();
  const db = await getDb();
  await db.update(lists).set({ joinCode: code }).where(eq(lists.id, shelfId));
  return { code };
}

export async function revokeJoinCode(userId: string, shelfId: string): Promise<void> {
  await requireSharedShelf(userId, shelfId, { role: "owner" });
  const db = await getDb();
  await db.update(lists).set({ joinCode: null }).where(eq(lists.id, shelfId));
}

/**
 * The condition for a code that works: on a shared shelf whose owner still has
 * sharing on. Codes the older app left on ordinary lists never match.
 */
const openTo = (code: string) =>
  and(
    eq(lists.joinCode, code),
    isNotNull(lists.sharedAt),
    sql`exists (select 1 from ${userFeatureFlags} where ${userFeatureFlags.userId} = ${lists.ownerId} and ${userFeatureFlags.sharing})`,
  );

/** What a code leads to, before deciding to join. Wrong and expired codes look the same. */
export async function previewInvite(
  userId: string,
  input: z.output<typeof joinCodeBody>,
): Promise<ShelfInvite> {
  await enforceRateLimit(userId, "join");
  const code = codeFromInput(input.code);
  if (!code) throw notFound(NO_INVITE);
  const db = await getDb();
  const [shelf] = await db
    .select({ id: lists.id, name: lists.name, type: lists.type, ownerName: owner.name })
    .from(lists)
    .innerJoin(owner, eq(owner.id, lists.ownerId))
    .where(openTo(code))
    .limit(1);
  if (!shelf) throw notFound(NO_INVITE);
  await refreshDisplayName(userId);
  const [members, [me]] = await Promise.all([
    db
      .select({ userId: listMembers.userId })
      .from(listMembers)
      .where(eq(listMembers.listId, shelf.id)),
    db.select({ name: user.name }).from(user).where(eq(user.id, userId)).limit(1),
  ]);
  return {
    name: shelf.name,
    type: shelf.type as ShelfTab,
    ownerName: publicName(shelf.ownerName),
    memberCount: members.length,
    youAppearAs: publicName(me?.name),
    joinedId: members.some((m) => m.userId === userId) ? shelf.id : null,
  };
}

export async function joinSharedShelf(
  userId: string,
  input: z.output<typeof joinCodeBody>,
): Promise<{ id: string; type: ShelfTab }> {
  await enforceRateLimit(userId, "join");
  const code = codeFromInput(input.code);
  if (!code) throw notFound(NO_INVITE);
  const db = await getDb();
  const joined = await db.transaction(async (tx) => {
    // The shelf's row is locked while its code and members are checked, so a
    // revoked code or the last free place can't be raced.
    const [shelf] = await tx
      .select({ id: lists.id, type: lists.type })
      .from(lists)
      .where(openTo(code))
      .limit(1)
      .for("no key update");
    if (!shelf) throw notFound(NO_INVITE);
    const members = await tx
      .select({ userId: listMembers.userId })
      .from(listMembers)
      .where(eq(listMembers.listId, shelf.id));
    const found = { id: shelf.id, type: shelf.type as ShelfTab };
    if (members.some((m) => m.userId === userId)) return found;
    if (members.length >= MAX_MEMBERS)
      throw conflict(`This shelf is full: it can have ${MAX_MEMBERS} people.`);
    await tx
      .insert(listMembers)
      .values({ id: crypto.randomUUID(), listId: shelf.id, userId, role: "editor" });
    await logActivity(tx, { listId: shelf.id, userId, action: "joined" });
    return found;
  });
  await refreshDisplayName(userId);
  return joined;
}

/**
 * Hold a shelf's row. Every change to its members takes this first, so they
 * happen one at a time and can't deadlock (an activity entry needs the row
 * too). Returns the code as it is now, or null if the shelf has gone.
 */
async function lockShelf(tx: DbOrTx, shelfId: string) {
  const [shelf] = await tx
    .select({ joinCode: lists.joinCode })
    .from(lists)
    .where(eq(lists.id, shelfId))
    .limit(1)
    .for("no key update");
  return shelf ?? null;
}

/** Leave a shelf. What you added stays, and the join code keeps working for others. */
export async function leaveSharedShelf(userId: string, shelfId: string): Promise<void> {
  const shelf = await requireSharedShelf(userId, shelfId);
  if (shelf.role === "owner")
    throw badRequest("You made this shelf, so you can't leave it. You can delete it instead.");
  const db = await getDb();
  await db.transaction(async (tx) => {
    await lockShelf(tx, shelfId);
    const gone = await tx
      .delete(listMembers)
      .where(and(eq(listMembers.listId, shelfId), eq(listMembers.userId, userId)))
      .returning({ id: listMembers.id });
    if (gone.length) await logActivity(tx, { listId: shelfId, userId, action: "left" });
  });
}

/**
 * Remove someone. If a join code is working it is replaced, so they can't walk
 * back in. That holds even when they left a moment ago: the owner is shutting
 * them out. A membership that ended leaves no trace of its id, so an id nobody
 * has counts as that; one on another shelf is a 404.
 */
export async function removeMember(
  userId: string,
  data: z.output<typeof sharedMemberParams>,
): Promise<{ removed: boolean; codeReplaced: boolean }> {
  await requireSharedShelf(userId, data.id, { role: "owner" });
  const db = await getDb();
  return db.transaction(async (tx) => {
    const shelf = await lockShelf(tx, data.id);
    if (!shelf) throw notFound("Shelf not found");
    const [member] = await tx
      .select({ listId: listMembers.listId, userId: listMembers.userId, name: user.name })
      .from(listMembers)
      .innerJoin(user, eq(user.id, listMembers.userId))
      .where(eq(listMembers.id, data.memberId))
      .limit(1);
    if (member && member.listId !== data.id) throw notFound("That person isn't on this shelf.");
    if (member?.userId === userId)
      throw badRequest("You can't remove yourself from your own shelf.");
    const codeReplaced = shelf.joinCode !== null;
    if (codeReplaced)
      await tx.update(lists).set({ joinCode: newJoinCode() }).where(eq(lists.id, data.id));
    if (member) {
      await tx.delete(listMembers).where(eq(listMembers.id, data.memberId));
      await logActivity(tx, {
        listId: data.id,
        userId,
        action: "member_removed",
        detail: publicName(member.name),
      });
    }
    return { removed: member !== undefined, codeReplaced };
  });
}

// ---------- items ----------

export async function listSharedItems(
  userId: string,
  shelfId: string,
  query: z.output<typeof sharedItemsQuery>,
): Promise<ShelfCard[]> {
  const shelf = await requireSharedShelf(userId, shelfId);
  return shelfCards(eq(lists.id, shelfId), { ...query, type: shelf.type });
}

/** Add to a shared shelf. The type is the shelf's, whatever the caller thinks it is. */
export async function addSharedItem(
  userId: string,
  shelfId: string,
  item: z.output<typeof sharedItemFields>,
): Promise<{ id: string; listId: string; type: ShelfTab; status: z.output<typeof shelfStatus> }> {
  const shelf = await requireSharedShelf(userId, shelfId);
  return addItemToList(
    userId,
    shelfId,
    { ...item, type: shelf.type },
    "Already on this shared shelf",
  );
}

export async function findSharedDuplicates(
  userId: string,
  shelfId: string,
  query: z.output<typeof sharedDuplicatesQuery>,
): Promise<ShelfDuplicate[]> {
  const shelf = await requireSharedShelf(userId, shelfId);
  return duplicatesOnList(shelfId, { ...query, type: shelf.type });
}

export async function listShelfActivity(
  userId: string,
  shelfId: string,
  page: z.output<typeof shelfActivityQuery>,
): Promise<ShelfActivity[]> {
  await requireSharedShelf(userId, shelfId);
  const db = await getDb();
  const rows = await db
    .select({ entry: activity, name: user.name })
    .from(activity)
    .innerJoin(user, eq(user.id, activity.userId))
    .where(eq(activity.listId, shelfId))
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(page.limit)
    .offset(page.offset);
  return rows.map(({ entry, name }) => ({
    id: entry.id,
    action: entry.action,
    actor: { name: publicName(name), isYou: entry.userId === userId },
    itemId: entry.itemId,
    itemTitle: entry.itemTitle,
    detail: entry.detail,
    at: entry.createdAt.toISOString(),
  }));
}
