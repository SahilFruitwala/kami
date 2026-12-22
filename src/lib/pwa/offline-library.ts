/**
 * Reading the library list when the session can't be checked.
 *
 * Clerk needs its own servers to say who is signed in, so with no connection
 * the app can't start. What it can do is show the list this device already
 * holds, read-only, to the last user Clerk confirmed here, until the session
 * they had would have ended anyway. Nothing here signs anyone in: no token is
 * kept, nothing is asked of the server, and the full app waits for Clerk.
 */

import type { LibraryPage } from "@/lib/api/types";
import type { LibraryItem } from "@/lib/library-item";
import { readLocal, writeLocal } from "@/lib/local-pref.ts";

/** Must match `API_CACHE` and `OWNER` in `public/sw.js`. */
export const API_CACHE = "kami-api-v2";
export const OWNER_HEADER = "x-kami-user";

const OFFLINE_USER_KEY = "kami.offline.user";

/** Remember who Clerk confirmed, until `until` (ms epoch), when their session ends. */
export function rememberOfflineUser(id: string, until: number): void {
  writeLocal(OFFLINE_USER_KEY, JSON.stringify({ id, until }));
}

export function forgetOfflineUser(): void {
  writeLocal(OFFLINE_USER_KEY, null);
}

/** The last confirmed user's id, or null once their session has run out. */
export function readOfflineUser(now = Date.now()): string | null {
  try {
    const saved: unknown = JSON.parse(readLocal(OFFLINE_USER_KEY) ?? "null");
    if (!saved || typeof saved !== "object") return null;
    const { id, until } = saved as { id?: unknown; until?: unknown };
    if (typeof id !== "string" || !id || typeof until !== "number") return null;
    return now < until ? id : null;
  } catch {
    return null;
  }
}

/** The last user confirmed on this device, expired or not (to spot a user switch). */
export function lastOfflineUser(): string | null {
  return readOfflineUser(-Infinity);
}

export type OfflineLibrary = { items: LibraryItem[]; savedAt: number | null };

/** The list the service worker kept for `userId`; null when it has none for them. */
export async function readOfflineLibrary(
  userId: string,
  storage: CacheStorage | undefined = typeof caches === "undefined" ? undefined : caches,
): Promise<OfflineLibrary | null> {
  if (!storage || !(await storage.has(API_CACHE))) return null;
  const cache = await storage.open(API_CACHE);
  const byId = new Map<string, LibraryItem>();
  let savedAt: number | null = null;
  let found = false;
  for (const request of await cache.keys()) {
    const response = await cache.match(request, { ignoreVary: true });
    if (!response || response.headers.get(OWNER_HEADER) !== userId) continue;
    const page = (await response.json()) as LibraryPage;
    found = true;
    for (const item of page.library) byId.set(item.id, item);
    const at = Date.parse(response.headers.get("date") ?? "");
    if (Number.isFinite(at)) savedAt = Math.max(savedAt ?? 0, at);
  }
  if (!found) return null;
  return { items: [...byId.values()].sort((a, b) => b.savedAt - a.savedAt), savedAt };
}
