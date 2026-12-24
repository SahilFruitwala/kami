import { and, eq, ne } from "drizzle-orm";
import { clerkClient } from "@clerk/tanstack-react-start/server";
import { getDb } from "@/lib/db.server";
import { user } from "@/lib/schema";

type NamedClerkUser = {
  firstName: string | null;
  lastName: string | null;
  username: string | null;
};

/** The name we keep for someone: their real name, else their username, else "User". */
export function clerkDisplayName(from: NamedClerkUser): string {
  return (
    [from.firstName, from.lastName].filter(Boolean).join(" ").trim() || from.username || "User"
  );
}

/**
 * Bring our copy of someone's name up to date. It is otherwise set once, when
 * their account is first seen, and other members of a shared shelf see it.
 * Never fails what it is part of: the old name does.
 */
export async function refreshDisplayName(userId: string): Promise<void> {
  try {
    const name = clerkDisplayName(await clerkClient().users.getUser(userId));
    const db = await getDb();
    await db
      .update(user)
      .set({ name, updatedAt: new Date() })
      .where(and(eq(user.id, userId), ne(user.name, name)));
  } catch (err) {
    console.warn("[auth] could not refresh a name:", err instanceof Error ? err.message : err);
  }
}
