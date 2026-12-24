import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

// Minimal browser storage for the queue's persistence.
const store = new Map();
globalThis.window ??= {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
  },
  addEventListener() {},
};

const { createSyncQueue, flushAllSyncQueues, pendingSyncCount, subscribeSyncQueues } =
  await import("@/lib/sync-queue");

const tick = () => new Promise((r) => setTimeout(r, 0));
const quiet = (fn) => async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    await fn();
  } finally {
    console.error = orig;
  }
};
/** A runner whose ops fail until `ok` is flipped; records what ran. */
const runner = () => {
  const r = { ok: false, ran: [] };
  r.run = async (op) => {
    if (!r.ok) throw new Error("offline");
    r.ran.push(op);
  };
  return r;
};

beforeEach(() => store.clear());

describe("createSyncQueue", () => {
  it("drops writes before start (signed out)", async () => {
    const r = runner();
    r.ok = true;
    const q = createSyncQueue("t-stopped", r.run);
    q.sync("x", { n: 1 });
    await tick();
    assert.deepEqual(r.ran, []);
  });

  it(
    "queues failed ops and retries them in order",
    quiet(async () => {
      const r = runner();
      const q = createSyncQueue("t-retry", r.run);
      q.start("u1");
      q.sync("a", { n: 1 });
      q.sync("b", { n: 2 });
      await tick();
      assert.equal(q.pending(), 2);
      r.ok = true;
      assert.deepEqual(await q.flush(), { done: 2, failed: 0 });
      assert.deepEqual(r.ran, [{ n: 1 }, { n: 2 }]);
      assert.equal(store.get("kami-outbox:t-retry:u1"), undefined, "empty outbox clears storage");
    }),
  );

  it(
    "persists per user and replays only for that user",
    quiet(async () => {
      const r = runner();
      const q = createSyncQueue("t-persist", r.run);
      q.start("alice");
      q.sync("a", { n: 1 });
      await tick();
      assert.ok(store.get("kami-outbox:t-persist:alice"));

      // Reload: a fresh queue, a different user signs in first.
      q.stop();
      r.ok = true;
      const reloaded = createSyncQueue("t-persist", r.run);
      reloaded.start("bob");
      await tick();
      assert.deepEqual(r.ran, [], "bob never replays alice's writes");
      reloaded.stop();
      reloaded.start("alice");
      await tick();
      assert.deepEqual(r.ran, [{ n: 1 }]);
    }),
  );

  it(
    "never lets a retried edit overwrite a newer one",
    quiet(async () => {
      const server = new Map();
      let up = false;
      const q = createSyncQueue("t-order", async ({ title }) => {
        if (!up) throw new Error("offline");
        server.set("title", title);
      });
      q.start("u1");
      q.sync("rename", { title: "Foo" }); // fails, waits
      await tick();
      up = true;
      q.sync("rename", { title: "Foobar" }); // goes behind "Foo", not around it
      await tick();
      await q.flush();
      assert.equal(server.get("title"), "Foobar");
      assert.equal(q.pending(), 0);
    }),
  );

  it(
    "drops an op the server refused for good and sends the rest",
    quiet(async () => {
      const ran = [];
      const q = createSyncQueue(
        "t-refused",
        async (op) => {
          if (op.gone) throw Object.assign(new Error("not found"), { gone: true });
          ran.push(op.n);
        },
        { isPermanent: (err) => err.gone === true },
      );
      q.start("u1");
      q.sync("a", { n: 1, gone: true });
      q.sync("b", { n: 2 });
      await tick();
      await q.flush();
      assert.deepEqual(ran, [2]);
      assert.equal(q.pending(), 0);
    }),
  );

  it("keeps sending after a flush that had nothing to do", async () => {
    const ran = [];
    const q = createSyncQueue("t-idle-flush", async (op) => void ran.push(op.n));
    q.start("u1");
    assert.deepEqual(await q.flush(), { done: 0, failed: 0 });
    q.sync("a", { n: 1 });
    await tick();
    assert.deepEqual(ran, [1]);
  });

  it("drops saved ops older than a week", async () => {
    const r = runner();
    r.ok = true;
    const old = Date.now() - 8 * 24 * 60 * 60_000;
    store.set(
      "kami-outbox:t-age:u1",
      JSON.stringify([
        { label: "old", op: { n: 1 }, at: old },
        { label: "new", op: { n: 2 }, at: Date.now() },
      ]),
    );
    createSyncQueue("t-age", r.run).start("u1");
    await tick();
    assert.deepEqual(r.ran, [{ n: 2 }]);
  });

  it(
    "saves a shrunk copy when storage is full",
    quiet(async () => {
      const r = runner();
      const q = createSyncQueue("t-shrink", r.run, { shrink: (op) => ({ ...op, body: "" }) });
      const setItem = window.localStorage.setItem;
      window.localStorage.setItem = (k, v) => {
        if (String(v).length > 200) throw new Error("QuotaExceededError");
        setItem(k, v);
      };
      try {
        q.start("u1");
        q.sync("big", { n: 1, body: "x".repeat(500) });
        await tick();
        const saved = JSON.parse(store.get("kami-outbox:t-shrink:u1"));
        assert.deepEqual(saved[0].op, { n: 1, body: "" });
      } finally {
        window.localStorage.setItem = setItem;
      }
    }),
  );

  it(
    "discard drops queued ops and their saved copy",
    quiet(async () => {
      const q = createSyncQueue("t-discard", runner().run);
      q.start("u1");
      q.sync("a", { n: 1 });
      await tick();
      q.discard();
      assert.equal(q.pending(), 0);
      assert.equal(store.get("kami-outbox:t-discard:u1"), undefined);
    }),
  );

  it(
    "reports the pending total across queues and flushes them all",
    quiet(async () => {
      const ra = runner();
      const rb = runner();
      const a = createSyncQueue("t-a", ra.run);
      const b = createSyncQueue("t-b", rb.run);
      a.start("u1");
      b.start("u1");
      const base = pendingSyncCount(); // other tests' queues share the registry
      const seen = [];
      const unsub = subscribeSyncQueues((n) => seen.push(n));
      a.sync("a", { n: 1 });
      b.sync("b", { n: 2 });
      await tick();
      assert.equal(pendingSyncCount(), base + 2);
      ra.ok = rb.ok = true;
      await flushAllSyncQueues();
      assert.equal(a.pending() + b.pending(), 0);
      assert.equal(seen.at(-1), pendingSyncCount());
      unsub();
    }),
  );
});

describe("shared queue (several tabs)", () => {
  const key = (name) => `kami-outbox:${name}:u1`;
  const saved = (name) => JSON.parse(store.get(key(name)) ?? "[]").map((e) => e.op.n);

  it("saves an op before sending it, in case the page closes", async () => {
    let release;
    const run = () => new Promise((r) => (release = r));
    const q = createSyncQueue("t-durable", run, { shared: true });
    q.start("u1");
    q.sync("a", { n: 1 });
    assert.deepEqual(saved("t-durable"), [1]);
    await tick();
    release();
    await tick();
    assert.deepEqual(saved("t-durable"), []);
  });

  it(
    "keeps ops saved by another tab, and doesn't resend what that tab sent",
    quiet(async () => {
      const a = runner();
      const b = runner();
      const tabA = createSyncQueue("t-tabs", a.run, { shared: true });
      const tabB = createSyncQueue("t-tabs", b.run, { shared: true });
      tabA.start("u1");
      tabB.start("u1");
      tabA.sync("a", { n: 1 });
      await tick();
      tabB.sync("b", { n: 2 });
      await tick();
      assert.deepEqual(saved("t-tabs"), [1, 2]);
      b.ok = true;
      await tabB.flush();
      a.ok = true;
      await tabA.flush();
      assert.deepEqual([...b.ran, ...a.ran], [{ n: 1 }, { n: 2 }]);
      assert.deepEqual(saved("t-tabs"), []);
    }),
  );

  it("drops a refused op and carries on with the next", async () => {
    const ran = [];
    const run = async (op) => {
      if (op.n === 1) throw new Error("no");
      ran.push(op.n);
    };
    const q = createSyncQueue("t-refused", run, { shared: true, isPermanent: () => true });
    q.start("u1");
    await quiet(async () => {
      q.sync("a", { n: 1 });
      q.sync("b", { n: 2 });
      await q.flush();
      await tick();
    })();
    assert.deepEqual(ran, [2]);
    assert.equal(q.pending(), 0);
  });

  it("parks an op for a user without sending it until they start", async () => {
    const r = runner();
    r.ok = true;
    const q = createSyncQueue("t-park", r.run, { shared: true });
    assert.equal(q.park("u1", "a", { n: 1 }), true);
    await q.flush();
    q.start("u2");
    await tick();
    assert.deepEqual(r.ran, []);
    q.start("u1");
    await tick();
    assert.deepEqual(r.ran, [{ n: 1 }]);
  });

  it("names every op not answered yet, the one being sent first", async () => {
    const waits = [];
    const run = () => new Promise((resolve, reject) => waits.push({ resolve, reject }));
    const q = createSyncQueue("t-waiting", run);
    q.start("u1");
    q.sync("a", { n: 1 });
    q.sync("b", { n: 2 });
    assert.deepEqual(q.waiting(), [{ n: 1 }, { n: 2 }]);
    waits[0].resolve();
    await tick();
    assert.deepEqual(q.waiting(), [{ n: 2 }]);
    waits[1].resolve();
    await tick();
    assert.deepEqual(q.waiting(), []);
    q.sync("c", { n: 3 });
    q.stop();
    assert.deepEqual(q.waiting(), [], "signed out: it isn't this user's any more");
  });

  it("changes queued ops for good, and writes nothing when none change", async () => {
    let rejectFirst;
    const ran = [];
    const run = (op) =>
      rejectFirst
        ? (ran.push(op.n), Promise.resolve())
        : new Promise((_, reject) => (rejectFirst = reject));
    const q = createSyncQueue("t-rewrite", run);
    q.start("u1");
    q.sync("a", { n: 1 });
    q.sync("b", { n: 2 });
    q.rewrite((op) => ({ n: op.n + 10 }));
    assert.deepEqual(saved("t-rewrite"), [12]);
    // What another tab saved since stays put.
    store.delete("kami-outbox:t-rewrite:u1");
    q.rewrite((op) => op);
    assert.deepEqual(saved("t-rewrite"), []);
    await quiet(async () => {
      rejectFirst(new Error("offline"));
      await tick();
    })();
    assert.deepEqual(saved("t-rewrite"), [11, 12]);
    await q.flush();
    assert.deepEqual(ran, [11, 12]);
  });
});
