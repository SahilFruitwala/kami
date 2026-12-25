import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

const mem = new Map();
const localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
};
globalThis.localStorage = localStorage;
globalThis.window ??= { localStorage, addEventListener() {} };
globalThis.document ??= { addEventListener() {}, visibilityState: "visible" };
// Skip the one-time legacy import.
mem.set("quarto-library-migrated-v1", "1");

const item = (n) => ({
  id: `a${n}`,
  url: `https://example.test/${n}`,
  canonicalUrl: `https://example.test/${n}`,
  title: `A${n}`,
  author: "",
  siteName: "",
  source: "blog",
  wordCount: 0,
  readingMinutes: 1,
  excerpt: "",
  contentHtml: "",
  heroImage: null,
  published: null,
  savedAt: 1000 - n,
  archived: false,
  tags: [],
  folderId: null,
  highlights: [],
  favorited: false,
  note: "",
});

/** Serves /api/library pages of 2 from `total` items; `gate` can hold a response. */
let total = 5;
let gate = null;
globalThis.fetch = async (url) => {
  if (gate) await gate;
  const u = new URL(url, "https://kami.test");
  const after = u.searchParams.get("cursorId");
  const all = Array.from({ length: total }, (_, i) => item(i));
  const start = after ? all.findIndex((a) => a.id === after) + 1 : 0;
  const page = all.slice(start, start + 2);
  const last = page.at(-1);
  const more = start + 2 < all.length;
  return Response.json({
    library: page,
    folders: start === 0 ? [{ id: "f1", name: "Reading" }] : [],
    nextCursor: more ? { savedAt: last.savedAt, id: last.id } : null,
    total: start === 0 ? total : null,
  });
};

const { useLibraryStore } = await import("@/lib/store");
const remote = await import("@/lib/library-remote");
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("library boot", () => {
  beforeEach(() => {
    remote.clearLibraryLocal();
    gate = null;
  });

  it("shows the first page, then streams the rest in", async () => {
    await remote.bootstrapLibraryFromServer("u1");
    let s = useLibraryStore.getState();
    assert.equal(s.libraryTotal, 5);
    assert.deepEqual(s.folders, [{ id: "f1", name: "Reading" }]);
    await settle();
    s = useLibraryStore.getState();
    assert.deepEqual(
      s.library.map((a) => a.id),
      ["a0", "a1", "a2", "a3", "a4"],
    );
    assert.equal(s.libraryComplete, true);
  });

  it("drops a boot that finishes after sign-out", async () => {
    let release;
    gate = new Promise((r) => (release = r));
    const boot = remote.bootstrapLibraryFromServer("u1");
    remote.clearLibraryLocal();
    release();
    await boot;
    await settle();
    assert.deepEqual(useLibraryStore.getState().library, []);
    assert.equal(useLibraryStore.getState().libraryTotal, null);
  });

  it("forgets bulk save results on sign-out, but not tabs waiting for a sign-in", async () => {
    const { useBulkSaveStore } = await import("@/lib/bulk-save-store");
    const { stashLinksPayload } = await import("@/lib/session-article");
    const kept = new Map();
    globalThis.sessionStorage = {
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    };
    const link = { url: "https://example.test/private", title: "Private" };
    useBulkSaveStore.setState({
      draft: link.url,
      tagText: "secret",
      outcomes: [{ ...link, status: "failed" }],
    });
    stashLinksPayload({ links: [link], leftOut: 0, tooLong: 0, withLogin: 0 });
    assert.equal(kept.size, 1);
    remote.clearLibraryLocal();
    delete globalThis.sessionStorage;
    const { draft, tagText, outcomes } = useBulkSaveStore.getState();
    assert.deepEqual({ draft, tagText, outcomes }, { draft: "", tagText: "", outcomes: null });
    // Runs for anyone who arrives signed out, too: see `dropLinksOnSignOut`.
    assert.equal(kept.size, 1);
  });

  it("stops background paging after sign-out", async () => {
    await remote.bootstrapLibraryFromServer("u1");
    remote.clearLibraryLocal();
    await settle();
    assert.deepEqual(useLibraryStore.getState().library, []);
  });

  it("wiping the account also drops queued shares", async () => {
    await remote.bootstrapLibraryFromServer("u1");
    const share = await import("@/lib/share-save-queue");
    share.parkSharedSave("u1", "https://a.test/x");
    assert.ok(mem.get("kami-outbox:share-save:u1"));
    await remote.wipeLibraryAccount();
    assert.equal(mem.get("kami-outbox:share-save:u1"), undefined);
  });
});

describe("library boot with a copy on this device", () => {
  const ids = () => useLibraryStore.getState().library.map((a) => a.id);
  /** The kept copy: a0 to a4 as they are, plus `extra`. */
  const keep = (...extra) => {
    const body = {
      library: [...Array.from({ length: 5 }, (_, i) => item(i)), ...extra],
      folders: [{ id: "f1", name: "Reading" }],
      nextCursor: null,
      total: 5 + extra.length,
    };
    globalThis.caches = {
      has: async () => true,
      delete: async () => true,
      open: async () => ({
        keys: async () => [new Request("https://kami.test/api/library?limit=100")],
        match: async () => Response.json(body, { headers: { "x-kami-user": "u1" } }),
      }),
    };
  };
  let release;
  beforeEach(() => {
    remote.clearLibraryLocal();
    total = 5;
    gate = new Promise((r) => (release = r));
  });
  afterEach(() => {
    delete globalThis.caches;
    gate = null;
    total = 5;
  });

  it("shows it before the server answers, then what the server has", async () => {
    // Since then a9 was deleted elsewhere and a5 was saved.
    keep(item(9));
    total = 6;
    await remote.bootstrapLibraryFromServer("u1");
    assert.deepEqual(ids(), ["a0", "a1", "a2", "a3", "a4", "a9"]);
    release();
    await settle();
    assert.deepEqual(ids(), ["a0", "a1", "a2", "a3", "a4", "a5"]);
    assert.equal(useLibraryStore.getState().libraryComplete, true);
    assert.equal(useLibraryStore.getState().libraryTotal, 6);
  });

  it("keeps what the reader changes, saves and deletes in between", async () => {
    keep();
    await remote.bootstrapLibraryFromServer("u1");
    useLibraryStore.setState((s) => ({
      library: [
        { ...item(-1), title: "New" },
        ...s.library
          .filter((a) => a.id !== "a3")
          .map((a) => (a.id === "a1" ? { ...a, note: "mine" } : a)),
      ],
    }));
    release();
    await settle();
    assert.deepEqual(ids(), ["a-1", "a0", "a1", "a2", "a4"]);
    assert.equal(useLibraryStore.getState().library[2].note, "mine");
  });

  it("doesn't bring the library back after sign-out", async () => {
    keep();
    await remote.bootstrapLibraryFromServer("u1");
    remote.clearLibraryLocal();
    release();
    await settle();
    assert.deepEqual(ids(), []);
  });
});
