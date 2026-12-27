import { ApiError } from "@/lib/api/client-error";

/**
 * Holds API requests until Clerk says who is signed in.
 *
 * A returning reader sees their own library from this device straight away, a
 * moment before Clerk has loaded and renewed the session cookie. Whatever the
 * page asks the server for in that moment waits here instead of failing. If it
 * turns out somebody else (or nobody) is signed in, what was asked on the
 * first person's behalf is refused, never sent under the wrong session.
 *
 * Open unless `holdRequests` is called, so pages without Clerk are unaffected.
 */

type Waiter = { go: () => void; refuse: (err: Error) => void };

let held = false;
/** Who the page is being shown to in the meantime. */
let shownTo: string | null = null;
let waiters: Waiter[] = [];

export function holdRequests(): void {
  held = true;
}

/** The page shows `userId`'s things while Clerk is still checking. */
export function showingTo(userId: string): void {
  if (held) shownTo = userId;
}

/** Clerk has answered: `userId` is signed in, or nobody is. */
export function sessionSettled(userId: string | null): void {
  if (!held) return;
  held = false;
  const wrongUser = shownTo !== null && shownTo !== userId;
  shownTo = null;
  release((w) => (wrongUser ? w.refuse(new ApiError(401, "Unauthorized")) : w.go()));
}

/** Clerk can't be reached: fail what waits, so unsent changes go to the outbox. */
export function sessionUnreachable(): void {
  if (held) release((w) => w.refuse(new TypeError("Session check unavailable")));
}

function release(settle: (waiter: Waiter) => void) {
  const all = waiters;
  waiters = [];
  all.forEach(settle);
}

export const requestsHeld = (): boolean => held;

/** Resolves once requests may be sent; rejects when these no longer should be. */
export function mayRequest(): Promise<void> | undefined {
  if (!held) return undefined;
  return new Promise((go, refuse) => waiters.push({ go, refuse }));
}
