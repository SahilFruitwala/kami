/**
 * Reading the library list when the session can't be checked.
 *
 * Clerk needs its own servers to say who is signed in, so with no connection
 * the app can't start. What it can do is show the list this device already
 * holds, read-only, to the last user Clerk confirmed here, for up to 24 hours
 * after that and never past the end of their session. Nothing here signs anyone
 * in: no token is kept, nothing is asked of the server, and the full app waits
 * for Clerk.
 */

import type { LibraryPage } from "@/lib/api/types";
import { upNextOf, viewCollection, type Collection } from "@/lib/collections.ts";
import type { LibraryItem } from "@/lib/library-item";
import { readLocal, writeLocal } from "@/lib/local-pref.ts";

/** Must match `API_CACHE` and `OWNER` in `public/sw.js`. */
export const API_CACHE = "kami-api-v2";
export const OWNER_HEADER = "x-kami-user";

const OFFLINE_USER_KEY = "kami.offline.user";

/** How long after Clerk last confirmed the user their list may be shown without it. */
export const OFFLINE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Small backwards clock corrections are normal; a bigger step back ends the window. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;

type OfflineRecord = { id: string; confirmedAt?: number; until?: number };

/** The user Clerk has confirmed since this page loaded. */
let confirmedHere: string | null = null;

function readRecord(): OfflineRecord | null {
  try {
    const saved: unknown = JSON.parse(readLocal(OFFLINE_USER_KEY) ?? "null");
    if (!saved || typeof saved !== "object") return null;
    const { id, confirmedAt, until } = saved as Record<string, unknown>;
    if (typeof id !== "string" || !id) return null;
    // Entries from before the 24-hour limit have no `confirmedAt`, and so count as ended.
    if (typeof confirmedAt !== "number" || typeof until !== "number") return { id };
    return { id, confirmedAt, until };
  } catch {
    return null;
  }
}

/**
 * Remember who Clerk confirms right now, and when their session ends (`until`,
 * ms epoch). Clerk can stay "ready" after the connection drops, so the browser
 * must be online too: an offline device must never extend its own window.
 * Returns false, changing nothing, when this is no confirmation.
 */
export function rememberOfflineUser(
  id: string,
  until: number,
  clerkStatus: string | undefined,
  online: boolean,
  now = Date.now(),
): boolean {
  if (clerkStatus !== "ready" || !online) return false;
  confirmedHere = id;
  writeLocal(OFFLINE_USER_KEY, JSON.stringify({ id, confirmedAt: now, until }));
  return true;
}

export function forgetOfflineUser(): void {
  confirmedHere = null;
  writeLocal(OFFLINE_USER_KEY, null);
}

/**
 * The last confirmed user's id; null once `OFFLINE_WINDOW_MS` has passed since
 * then, or their session has run out, whichever comes first.
 */
export function readOfflineUser(now = Date.now()): string | null {
  const saved = readRecord();
  if (saved?.confirmedAt === undefined || saved.until === undefined) return null;
  if (now < saved.confirmedAt - CLOCK_SLACK_MS) return null;
  return now < Math.min(saved.confirmedAt + OFFLINE_WINDOW_MS, saved.until) ? saved.id : null;
}

/**
 * Make an ended window final, so setting the clock back can't reopen it. Only
 * the user's id stays, to spot a user switch. False when the window is still
 * open (another tab may just have renewed it).
 */
export function endOfflineUser(now = Date.now()): boolean {
  if (readOfflineUser(now) !== null) return false;
  confirmedHere = null;
  const id = lastOfflineUser();
  if (id) writeLocal(OFFLINE_USER_KEY, JSON.stringify({ id }));
  return true;
}

/** The last user confirmed on this device, ended or not. */
export function lastOfflineUser(): string | null {
  return readRecord()?.id ?? null;
}

/** Whether Clerk has confirmed `id` since this page loaded. */
export function confirmedOnThisPage(id: string): boolean {
  return confirmedHere === id;
}

export type OfflineLibrary = {
  items: LibraryItem[];
  savedAt: number | null;
  /** What is left of the Up Next collection, in its order. */
  upNext?: { name: string; items: LibraryItem[] } | null;
};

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
  // Only a first page carries collections.
  let plan: Collection | null = null;
  for (const request of await cache.keys()) {
    const response = await cache.match(request, { ignoreVary: true });
    if (!response || response.headers.get(OWNER_HEADER) !== userId) continue;
    const page = (await response.json()) as LibraryPage;
    found = true;
    for (const item of page.library) byId.set(item.id, item);
    for (const item of page.queued ?? []) if (!byId.has(item.id)) byId.set(item.id, item);
    if (page.collections) plan = upNextOf(page.collections);
    const at = Date.parse(response.headers.get("date") ?? "");
    if (Number.isFinite(at)) savedAt = Math.max(savedAt ?? 0, at);
  }
  if (!found) return null;
  const next = plan && viewCollection(plan, byId, true).unread;
  return {
    items: [...byId.values()].sort((a, b) => b.savedAt - a.savedAt),
    savedAt,
    upNext: plan && next?.length ? { name: plan.name, items: next } : null,
  };
}
