import { and, eq, gt } from "drizzle-orm";
import { isMissingParent, type DbOrTx } from "@/lib/shelves-db.server.ts";
import { activity, type ActivityAction, type ItemType } from "@/lib/schema";
import type { ItemAccess } from "@/lib/shelf-access.server.ts";
import { notFound } from "@/server/http";

/** Page updates by one person to one book within this long are one entry, the latest. */
const PROGRESS_WINDOW_MS = 60 * 60 * 1000;

/** Write an entry to a shelf's activity; 404 if the shelf was deleted meanwhile. */
export async function logActivity(
  db: DbOrTx,
  entry: {
    listId: string;
    userId: string;
    action: ActivityAction;
    itemType?: ItemType;
    itemId?: string;
    itemTitle?: string;
    detail?: string;
  },
): Promise<void> {
  if (entry.action === "progress" && entry.itemId) {
    await db
      .delete(activity)
      .where(
        and(
          eq(activity.listId, entry.listId),
          eq(activity.userId, entry.userId),
          eq(activity.itemId, entry.itemId),
          eq(activity.action, "progress"),
          gt(activity.createdAt, new Date(Date.now() - PROGRESS_WINDOW_MS)),
        ),
      );
  }
  try {
    await db.insert(activity).values({ id: crypto.randomUUID(), ...entry });
  } catch (err) {
    if (isMissingParent(err)) throw notFound("Shelf not found");
    throw err;
  }
}

/** The same, for something that happened to an item. */
export function logItemActivity(
  db: DbOrTx,
  userId: string,
  item: ItemAccess,
  itemType: ItemType,
  action: ActivityAction,
  detail?: string,
): Promise<void> {
  return logActivity(db, {
    listId: item.listId,
    userId,
    action,
    itemType,
    itemId: item.id,
    itemTitle: item.title,
    detail,
  });
}
