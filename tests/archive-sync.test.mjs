import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

const mem = new Map([["quarto-library-migrated-v1", "1"]]);
const localStorage = {
  getItem: (k) => mem.get(k) ?? null,
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
};
globalThis.localStorage = localStorage;
globalThis.window ??= { localStorage, addEventListener() {} };
globalThis.document ??= { addEventListener() {}, visibilityState: "visible" };

const row = {
  id: "a1",
  url: "https://example.test/1",
  canonicalUrl: "https://example.test/1",
  title: "A1",
  savedAt: 1000,
  archived: false,
  archivedAt: null,
  tags: [],
  highlights: [],
  folderId: null,
};
let online = true;
let sent = [];
globalThis.fetch = async (_url, init) => {
  if (init.method === "GET")
    return Response.json({ library: [row], folders: [], nextCursor: null, total: 1 });
  if (!online) throw new TypeError("offline");
  sent.push(JSON.parse(init.body));
  return Response.json(row);
};

const { useLibraryStore } = await import("@/lib/store");
const remote = await import("@/lib/library-remote");
const { flushAllSyncQueues } = await import("@/lib/sync-queue");
const { getAppQueryClient, queryKeys } = await import("@/lib/query-client");
/** Wait for something to become true, however slow the machine is. */
const until = async (what, met) => {
  const deadline = performance.now() + 10_000;
  while (!met()) {
    if (performance.now() > deadline) assert.fail(`Timed out waiting until ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
};
/** Until `n` writes have been sent and none is still on its way. */
const allSent = async (n) => {
  await until(`${n} sent`, () => sent.length >= n);
  await flushAllSyncQueues();
  assert.equal(sent.length, n);
};
const outbox = () => JSON.parse(mem.get("kami-outbox:library:u1") ?? "[]");
/** Until `n` writes are saved for later, and the last try to send them has given up. */
const allQueued = async (n) => {
  await until(`${n} queued`, () => outbox().length >= n);
  await flushAllSyncQueues();
  assert.equal(outbox().length, n);
};
const HOUR = 3_600_000;
const realNow = Date.now;
/** Run with the clock moved on. */
const later = async (ms, fn) => {
  Date.now = () => realNow() + ms;
  try {
    await fn();
  } finally {
    Date.now = realNow;
  }
};
const quietly = async (fn) => {
  const error = console.error;
  console.error = () => {};
  try {
    await fn();
  } finally {
    console.error = error;
  }
};

describe("archiving from the browser", () => {
  beforeEach(async () => {
    remote.clearLibraryLocal();
    mem.delete("kami-outbox:library:u1");
    online = true;
    sent = [];
    await remote.bootstrapLibraryFromServer("u1");
  });
  const archive = (on) => useLibraryStore.getState().archiveItem("a1", on);
  const item = () => useLibraryStore.getState().library[0];

  it("says it happened just now, and dates the row it shows", async () => {
    archive(true);
    await allSent(1);
    assert.equal(sent[0].archived, true);
    assert.ok(sent[0].archivedAgoMs >= 0 && sent[0].archivedAgoMs < 10_000);
    assert.ok(Math.abs(item().archivedAt - realNow()) < 10_000);

    const first = item().archivedAt;
    await later(HOUR, async () => {
      archive(true);
      await allSent(2);
    });
    assert.equal(item().archivedAt, first, "archiving again keeps the date");
    archive(false);
    await allSent(3);
    assert.equal(item().archivedAt, null);
    assert.deepEqual(sent.at(-1), { archived: false });
  });

  it("sent later, says how long ago the reader did it, in order", () =>
    quietly(async () => {
      online = false;
      archive(true);
      await allQueued(1);
      archive(false);
      await allQueued(2);
      await later(2 * HOUR, async () => {
        archive(true);
        await allQueued(3);
      });
      // A reload in between: the ops come back from storage.
      const saved = mem.get("kami-outbox:library:u1");
      remote.clearLibraryLocal();
      mem.set("kami-outbox:library:u1", saved);
      await later(5 * HOUR, async () => {
        online = true;
        await remote.bootstrapLibraryFromServer("u1");
        await allSent(3);
      });
      assert.deepEqual(
        sent.map((p) => [p.archived, p.archivedAgoMs && Math.round(p.archivedAgoMs / HOUR)]),
        [
          [true, 5],
          [false, undefined],
          [true, 3],
        ],
      );
    }));

  it("still sends an op queued by an older version, which has no time", async () => {
    remote.clearLibraryLocal();
    mem.set(
      "kami-outbox:library:u1",
      JSON.stringify([
        {
          label: "archive",
          at: realNow(),
          op: { kind: "patch", id: "a1", patch: { archived: true } },
        },
      ]),
    );
    await remote.bootstrapLibraryFromServer("u1");
    await allSent(1);
    assert.deepEqual(sent, [{ archived: true }]);
  });

  it("asks Home to count the week again once the server has it", async () => {
    const client = getAppQueryClient();
    const key = queryKeys.shelves.week("u1");
    client.setQueryData(key, { archived: 0 });
    const stale = () => client.getQueryState(key).isInvalidated;
    archive(true);
    assert.equal(stale(), false);
    try {
      await allSent(1);
      await until("the week is asked for again", stale);
    } finally {
      client.clear();
    }
  });

  it("keeps the row's own date when a fresh copy of the article arrives", async () => {
    archive(true);
    const at = item().archivedAt;
    useLibraryStore
      .getState()
      .upsertItem({ ...row, contentHtml: "<p>x</p>", archivedAt: 5 }, { sync: false });
    assert.equal(item().archivedAt, at);
    await allSent(1);
  });
});
