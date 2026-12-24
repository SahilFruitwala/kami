/**
 * Fire-and-forget server writes with a retry outbox, shared by the library
 * sync layers (`*-remote.ts`).
 *
 * A write is a plain-data op (e.g. `{ kind: "patch", id, patch }`) run by the
 * queue's `run` function. Ops reach the server one at a time, in the order
 * they were made, so a retried edit can never land on top of a newer one. When
 * the queue is idle an op runs at once; otherwise it waits its turn. An op that
 * fails is retried on reconnect, on the next boot, on the next edit, or via
 * `flushAllSyncQueues` (the offline pill's Retry), and the ops behind it wait,
 * except when `isPermanent` says the server refused it for good (say, the item
 * is gone): that op is dropped, since replaying it would only fail again.
 *
 * Queued ops are saved to localStorage under the signed-in user's id, so they
 * survive a reload and are only ever replayed for that same user. Ops older
 * than `MAX_AGE_MS` are dropped on load rather than replayed over newer edits.
 */

import { readLocal, writeLocal } from "@/lib/local-pref";

type Entry<Op> = { label: string; op: Op; at: number };
type Listener = (count: number) => void;

/** `failed`: ops still waiting after the flush (a failed op and those queued behind it). */
type FlushResult = { done: number; failed: number };

type SyncQueue<Op> = {
  /** Load and replay `userId`'s saved ops; accept new writes. */
  start: (userId: string) => void;
  /** Stop accepting writes (sign-out). Saved ops stay for that user's next boot. */
  stop: () => void;
  /** Run `op` now, queueing it for retry on failure or while offline. */
  sync: (label: string, op: Op) => void;
  /** Run queued ops in order until one fails; it and those after it stay queued. */
  flush: () => Promise<FlushResult>;
  /**
   * Save `op` for `userId` without starting their queue or sending anything:
   * it goes out once that user is signed in. False if it could not be saved.
   */
  park: (userId: string, label: string, op: Op) => boolean;
  /** Drop the current user's queued ops (their data was just wiped). */
  discard: () => void;
  pending: () => number;
  /** Ops the server hasn't answered yet, oldest first; one being sent comes first. */
  waiting: () => Op[];
  /** Change queued ops in place, e.g. to name something by a new id. `fn` returns others as is. */
  rewrite: (fn: (op: Op) => Op) => void;
};

const MAX_AGE_MS = 7 * 24 * 60 * 60_000;

const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

const queues = new Set<{ pending: () => number; flush: () => Promise<FlushResult> }>();
const listeners = new Set<Listener>();

function totalPending(): number {
  let total = 0;
  for (const q of queues) total += q.pending();
  return total;
}

function notify() {
  const count = totalPending();
  for (const fn of listeners) fn(count);
}

/** The same queued op, though a shared queue may have re-read it from storage. */
function sameEntry(a: Entry<unknown> | undefined, b: Entry<unknown>): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export function createSyncQueue<Op>(
  name: string,
  run: (op: Op) => Promise<unknown>,
  opts: {
    /** Smaller copy of an op to save when storage is full (e.g. drop an article body). */
    shrink?: (op: Op) => Op;
    /** The server refused this op for good: drop it rather than retry. Default: never. */
    isPermanent?: (err: unknown) => boolean;
    /**
     * For a queue filled from short-lived pages, often in more than one tab:
     * an op is saved before it is first sent (the page may close mid-request),
     * and one tab at a time sends, working from what is saved.
     */
    shared?: boolean;
  } = {},
): SyncQueue<Op> {
  let userId: string | null = null;
  let outbox: Entry<Op>[] = [];
  /** The op sent straight away while the queue was idle, until it settles. */
  let inflight: Promise<void> | null = null;
  /** What `inflight` is sending, while it still belongs to this user's queue. */
  let direct: Entry<Op> | null = null;
  let flushing: Promise<FlushResult> | null = null;
  /** The last save failed, so memory knows more than storage. */
  let unsaved = false;
  const isPermanent = opts.isPermanent ?? (() => false);

  const storageKey = (id: string) => `kami-outbox:${name}:${id}`;

  function save() {
    if (!userId) return;
    const key = storageKey(userId);
    unsaved = false;
    if (outbox.length === 0) {
      writeLocal(key, null);
      return;
    }
    try {
      window.localStorage.setItem(key, JSON.stringify(outbox));
    } catch {
      unsaved = true;
      // Quota: try a slimmer copy; failing that the ops stay in memory only.
      if (!opts.shrink) return;
      const slim = outbox.map((e) => ({ ...e, op: opts.shrink!(e.op) }));
      writeLocal(key, JSON.stringify(slim));
    }
  }

  function load(id: string): Entry<Op>[] {
    try {
      const parsed: unknown = JSON.parse(readLocal(storageKey(id)) ?? "[]");
      if (!Array.isArray(parsed)) return [];
      const cutoff = Date.now() - MAX_AGE_MS;
      return (parsed as Entry<Op>[]).filter(
        (e) => e && typeof e.label === "string" && typeof e.at === "number" && e.at >= cutoff,
      );
    } catch {
      return [];
    }
  }

  /** Shared queue: other tabs add and send ops too, so storage has the last word. */
  function reload() {
    if (opts.shared && userId && !unsaved) outbox = load(userId);
  }

  async function drain(): Promise<FlushResult> {
    if (inflight) await inflight;
    const owner = userId;
    if (!opts.shared || !owner || typeof navigator === "undefined" || !navigator.locks) {
      return sendAll(owner);
    }
    return navigator.locks.request(storageKey(owner), () => sendAll(owner));
  }

  /** Send queued ops in order until one fails for now; drop those refused for good. */
  async function sendAll(owner: string | null): Promise<FlushResult> {
    let done = 0;
    for (;;) {
      if (userId === owner) reload();
      const entry = outbox[0];
      if (userId !== owner || !entry) break;
      try {
        await run(entry.op);
        done += 1;
      } catch (err) {
        console.error(`[${name}]`, err);
        if (!isPermanent(err)) break;
      }
      // Signed out, switched user or discarded mid-run: that outbox is no longer ours.
      if (userId !== owner) continue;
      reload();
      if (sameEntry(outbox[0], entry)) {
        outbox.shift();
        save();
        notify();
      }
    }
    return { done, failed: userId === owner ? outbox.length : 0 };
  }

  const queue: SyncQueue<Op> = {
    start: (id) => {
      if (userId === id) return;
      userId = id;
      outbox = load(id);
      notify();
      if (outbox.length && isOnline()) void queue.flush();
    },
    stop: () => {
      userId = null;
      outbox = [];
      direct = null;
      notify();
    },
    sync: (label, op) => {
      if (!userId) return;
      const entry: Entry<Op> = { label, op, at: Date.now() };
      if (opts.shared) {
        reload();
        outbox.push(entry);
        save();
        notify();
        if (!isOnline()) return;
        // A flush that was just finishing may have missed this op: go again after it.
        const running = flushing;
        void queue.flush();
        if (running) void running.then(() => queue.flush());
        return;
      }
      // Anything already waiting or in flight goes first.
      if (outbox.length || inflight || flushing || !isOnline()) {
        outbox.push(entry);
        save();
        notify();
        if (isOnline() && !inflight) void queue.flush();
        return;
      }
      const owner = userId;
      let sent = false;
      direct = entry;
      inflight = run(op)
        .then(
          () => {
            sent = true;
            if (direct === entry) direct = null;
          },
          (err) => {
            if (direct === entry) direct = null;
            console.error(`[${name}]`, err);
            if (userId !== owner || isPermanent(err)) return;
            // Ahead of anything queued while it was in flight.
            outbox.unshift(entry);
            save();
            notify();
          },
        )
        .finally(() => {
          inflight = null;
          if (sent && outbox.length && userId === owner) void queue.flush();
        });
    },
    flush: () => {
      // `.finally` runs after this assignment even when there is nothing to
      // send, so a finished flush never looks like one still running.
      flushing ??= drain().finally(() => {
        flushing = null;
        notify();
      });
      return flushing;
    },
    park: (id, label, op) => {
      const entries = [...load(id), { label, op, at: Date.now() }];
      try {
        window.localStorage.setItem(storageKey(id), JSON.stringify(entries));
        return true;
      } catch {
        return false;
      }
    },
    discard: () => {
      outbox = [];
      direct = null;
      save();
      notify();
    },
    pending: () => outbox.length,
    waiting: () => [...(direct ? [direct] : []), ...outbox].map((entry) => entry.op),
    rewrite: (fn) => {
      let changed = false;
      for (const entry of direct ? [direct, ...outbox] : outbox) {
        const next = fn(entry.op);
        if (next === entry.op) continue;
        entry.op = next;
        changed = true;
      }
      if (changed) save();
    },
  };
  queues.add(queue);
  return queue;
}

/** Pending writes across every queue. */
export function pendingSyncCount(): number {
  return totalPending();
}

/** Subscribe to the total pending count. Called immediately with the current value. */
export function subscribeSyncQueues(fn: Listener): () => void {
  listeners.add(fn);
  fn(totalPending());
  return () => {
    listeners.delete(fn);
  };
}

/** Retry every queue's pending writes. */
export async function flushAllSyncQueues(): Promise<FlushResult> {
  const results = await Promise.all([...queues].map((q) => q.flush()));
  return results.reduce((a, b) => ({ done: a.done + b.done, failed: a.failed + b.failed }), {
    done: 0,
    failed: 0,
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    void flushAllSyncQueues();
  });
}

/**
 * A one-way "done" flag in localStorage (e.g. a one-time legacy import).
 * Unreadable storage counts as done so a blocked import is never retried
 * on every boot.
 */
export function localOnceFlag(key: string): { isSet: () => boolean; set: () => void } {
  return {
    isSet: () => {
      if (typeof window === "undefined") return true;
      try {
        return window.localStorage.getItem(key) === "1";
      } catch {
        return true;
      }
    },
    set: () => writeLocal(key, "1"),
  };
}
