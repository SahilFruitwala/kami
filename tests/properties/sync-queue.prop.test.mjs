/**
 * Property test for the offline write queue (src/lib/sync-queue.ts).
 *
 * Bug: an edit that failed was queued, a newer edit to the same field went
 * straight through, and the retry later put the old value back ("Foo",
 * then "Foobar", then "Foo" again on reconnect). The queue now sends ops one
 * at a time in the order they were made.
 *
 * For any mix of edits that go through, fail for now, or are refused for good,
 * sent back to back or spaced out, with Retry pressed at random: the server
 * never applies an older edit to a field after a newer one, and once
 * everything is through each field holds its newest edit the server accepts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";

const store = new Map();
globalThis.window ??= {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
  },
  addEventListener() {},
};
const { createSyncQueue } = await import("@/lib/sync-queue");

const tick = () => new Promise((r) => setTimeout(r, 0));
class Refused extends Error {}

const arbWrite = fc.record({
  key: fc.constantFrom("title", "tags", "folder"),
  mode: fc.constantFrom("ok", "ok", "transient", "refused"),
  wait: fc.boolean(),
  retry: fc.boolean(),
});

let queues = 0;

describe("sync queue order", () => {
  it("never lets an older edit overwrite a newer one", async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      await fc.assert(
        fc.asyncProperty(fc.array(arbWrite, { minLength: 1, maxLength: 10 }), async (writes) => {
          store.clear();
          const server = new Map();
          const applied = new Map(); // key → indices applied, in order
          const healed = new Set(); // transient failures that have cleared up
          const run = async ({ i, key, mode }) => {
            await Promise.resolve();
            if (mode === "refused") throw new Refused("gone");
            if (mode === "transient" && !healed.has(i)) {
              throw new Error("offline");
            }
            server.set(key, i);
            applied.set(key, [...(applied.get(key) ?? []), i]);
          };
          const q = createSyncQueue(`prop-${queues++}`, run, {
            isPermanent: (err) => err instanceof Refused,
          });
          q.start("u");

          for (const [i, w] of writes.entries()) {
            q.sync("w", { i, key: w.key, mode: w.mode });
            if (w.wait) await tick();
            if (w.retry) {
              healed.add(i); // a transient failure clears up eventually
              await q.flush();
            }
          }
          writes.forEach((_, i) => healed.add(i));
          await tick();
          await q.flush();
          assert.equal(q.pending(), 0, "everything went through");

          for (const [key, seq] of applied) {
            for (let k = 1; k < seq.length; k++) {
              assert.ok(seq[k] > seq[k - 1], `${key}: edit ${seq[k]} applied after ${seq[k - 1]}`);
            }
          }
          const expected = new Map();
          writes.forEach((w, i) => w.mode !== "refused" && expected.set(w.key, i));
          assert.deepEqual(Object.fromEntries(server), Object.fromEntries(expected));
        }),
        { numRuns: 400 },
      );
    } finally {
      console.error = quiet;
    }
  });
});
