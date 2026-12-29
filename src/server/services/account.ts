import "@tanstack/react-start/server-only";
import { clerkClient } from "@clerk/tanstack-react-start/server";
import { eq } from "drizzle-orm";
import { forgetLocalUser, isClerkNotFound } from "@/lib/auth/verify.server";
import { invalidateUserCache } from "@/lib/cache.server";
import { getDb } from "@/lib/db.server";
import { user } from "@/lib/schema";
import { HttpError } from "@/server/http";
import { wipeLibrary } from "@/server/services/library-folders";

/** Everything stored under the user row goes with it (`ON DELETE CASCADE`). */
async function deleteLocalUser(userId: string): Promise<void> {
  const db = await getDb();
  await db.delete(user).where(eq(user.id, userId));
  forgetLocalUser(userId);
}

/**
 * Delete a person's account and what KAMI keeps for them: library, highlights,
 * shelves (with the shared ones they own), Compass, narrations and settings,
 * then the Clerk account they sign in with. What they added to someone else's
 * shared shelf stays there without their name.
 *
 * Our data goes first. If Clerk then fails they can still sign in and try
 * again; the other way round, their data would be left with no way to reach it.
 */
export async function deleteAccount(
  userId: string,
  deleteClerkUser: (id: string) => Promise<unknown> = (id) => clerkClient().users.deleteUser(id),
): Promise<void> {
  // Also removes narration audio from R2, which no cascade reaches.
  await wipeLibrary(userId);
  await deleteLocalUser(userId);
  await invalidateUserCache(userId, "shelves");
  try {
    await deleteClerkUser(userId);
  } catch (err) {
    if (!isClerkNotFound(err)) {
      console.error("[account] Clerk could not delete the user:", err);
      throw new HttpError(
        502,
        "Your data was deleted, but your sign-in could not be removed. Please try again.",
      );
    }
  }
  // A request that was already under way may have put the row back.
  await deleteLocalUser(userId);
}
