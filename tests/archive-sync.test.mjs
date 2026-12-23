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
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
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
    await settle();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].archived, true);
    assert.ok(sent[0].archivedAgoMs >= 0 && sent[0].archivedAgoMs < 1000);
    assert.ok(Math.abs(item().archivedAt - realNow()) < 1000);

    const first = item().archivedAt;
    await later(HOUR, async () => archive(true));
    assert.equal(item().archivedAt, first, "archiving again keeps the date");
    archive(false);
    await settle();
    assert.equal(item().archivedAt, null);
    assert.deepEqual(sent.at(-1), { archived: false });
  });

  it("sent later, says how long ago the reader did it, in order", () =>
    quietly(async () => {
      online = false;
      archive(true);
      await settle();
      archive(false);
      await later(2 * HOUR, async () => {
        archive(true);
        await settle();
      });
      // A reload in between: the ops come back from storage.
      const saved = mem.get("kami-outbox:library:u1");
      remote.clearLibraryLocal();
      mem.set("kami-outbox:library:u1", saved);
      await later(5 * HOUR, async () => {
        await remote.bootstrapLibraryFromServer("u1");
        online = true;
        await flushAllSyncQueues();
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
    await settle();
    assert.deepEqual(sent, [{ archived: true }]);
  });

  it("asks Home to count the week again once the server has it", async () => {
    const client = getAppQueryClient();
    const key = queryKeys.shelves.week("u1");
    client.setQueryData(key, { archived: 0 });
    const stale = () => client.getQueryState(key).isInvalidated;
    archive(true);
    const before = stale();
    await settle(400);
    const after = stale();
    client.clear();
    assert.deepEqual([before, after], [false, true]);
  });

  it("keeps the row's own date when a fresh copy of the article arrives", async () => {
    archive(true);
    const at = item().archivedAt;
    useLibraryStore
      .getState()
      .upsertItem({ ...row, contentHtml: "<p>x</p>", archivedAt: 5 }, { sync: false });
    assert.equal(item().archivedAt, at);
  });
});
