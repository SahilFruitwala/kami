import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";

/**
 * Collections from the store, through the outbox, to a stand-in server that
 * keeps to the real one's rules (404s, one Up Next, ids it may replace).
 */

const mem = new Map();
const localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
};
globalThis.localStorage = localStorage;
globalThis.window ??= { localStorage, addEventListener() {} };
const element = () => ({ appendChild() {}, styleSheet: null });
globalThis.document ??= {
  addEventListener() {},
  visibilityState: "visible",
  head: element(),
  createElement: element,
  createTextNode: element,
};
const connection = { onLine: true };
Object.defineProperty(globalThis, "navigator", { value: connection, configurable: true });
console.error = () => {};

const { applyCollectionOp, dropArticle, replaceArticle } = await import("@/lib/collections");
const { useLibraryStore } = await import("@/lib/store");
const remote = await import("@/lib/library-remote");
const act = await import("@/lib/collection-actions");
const { flushAllSyncQueues, pendingSyncCount } = await import("@/lib/sync-queue");

const item = (id, extra = {}) => ({
  id,
  url: `https://example.test/${id}`,
  canonicalUrl: `https://example.test/${id}`,
  title: id,
  author: "",
  siteName: "",
  source: "blog",
  wordCount: 0,
  readingMinutes: 1,
  excerpt: "",
  contentHtml: "",
  heroImage: null,
  published: null,
  savedAt: 1000,
  archived: false,
  tags: [],
  folderId: null,
  highlights: [],
  favorited: false,
  note: "",
  ...extra,
});

/** The server: each user's articles and collections, and what it was sent. */
let db;
let user;
let calls;
/** Set to hold or break requests: (method, path) => promise | throws. */
let hook;
const fail = (status, error) => Response.json({ error }, { status });
const mine = () => (db[user] ??= { articles: [], collections: [] });

globalThis.fetch = async (url, { method = "GET", body } = {}) => {
  if (!connection.onLine) throw new TypeError("offline");
  const { pathname: path, searchParams } = new URL(url, "https://kami.test");
  const marker = path.match(/marker-\d+$/)?.[0];
  if (marker) {
    answered.add(marker);
    return fail(404, "Not found");
  }
  const as = user;
  await hook?.(method, path);
  const input = body ? JSON.parse(body) : undefined;
  const me = (db[as] ??= { articles: [], collections: [] });
  if (method !== "GET") calls.push(`${method} ${path}`);
  const apply = (op) => {
    me.collections = applyCollectionOp(me.collections, op).map(({ trail: _, ...c }) => c);
    return Response.json({ collections: me.collections });
  };

  if (path === "/api/library" && method === "GET") {
    const start = Number(searchParams.get("cursorId") ?? 0);
    const library = me.articles.slice(start, start + 3);
    const more = start + 3 < me.articles.length;
    const page = {
      library,
      folders: [],
      nextCursor: more ? { savedAt: 1, id: String(start + 3) } : null,
      total: me.articles.length,
      ...(start === 0 ? { collections: me.collections } : {}),
    };
    // Read now, delivered later: what a slow connection does.
    const text = JSON.stringify(page);
    await hook?.("DELIVER", path);
    return new Response(text, { headers: { "content-type": "application/json" } });
  }
  if (path === "/api/library" && method === "DELETE") {
    db[as] = { articles: [], collections: [] };
    return new Response(null, { status: 204 });
  }
  if (path === "/api/library/items" && method === "POST") {
    const known = me.articles.find(
      (a) => a.id === input.id || a.canonicalUrl === input.canonicalUrl,
    );
    const taken = Object.entries(db).some(
      ([who, d]) => who !== as && d.articles.some((a) => a.id === input.id),
    );
    const id = known?.id ?? (taken ? `${input.id}-${as}` : input.id);
    const saved = { ...input, id, url: known?.url ?? input.url };
    me.articles = [saved, ...me.articles.filter((a) => a.id !== saved.id)];
    return Response.json(saved);
  }
  const article = path.match(/^\/api\/library\/items\/(.+)$/)?.[1];
  if (article) {
    const row = me.articles.find((a) => a.id === article);
    if (method === "DELETE") {
      me.articles = me.articles.filter((a) => a.id !== article);
      me.collections = dropArticle(me.collections, article).map(({ trail: _, ...c }) => c);
      return new Response(null, { status: 204 });
    }
    if (!row) return fail(404, "Not found");
    if (method === "PATCH") Object.assign(row, input);
    return Response.json(row);
  }
  if (path === "/api/collections") {
    if (method === "GET") return Response.json({ collections: me.collections });
    if (input.name === "Refused") return fail(409, "You can keep up to 50 collections.");
    return apply({ kind: "collectionCreate", collection: input });
  }
  if (path === "/api/collections/replace-article") {
    me.collections = replaceArticle(me.collections, input.from, input.to);
    return apply({ kind: "none" });
  }
  const [, id, , moving] = path.match(/^\/api\/collections\/([^/]+)(\/items(?:\/(.+))?)?$/) ?? [];
  const collection = me.collections.find((c) => c.id === id);
  if (!collection) return fail(404, "Not found");
  if (!path.includes("/items")) {
    if (method === "DELETE") return apply({ kind: "collectionDelete", id });
    return apply({ kind: "collectionPatch", id, patch: input });
  }
  if (method === "POST") {
    if (!input.articleIds.some((a) => me.articles.some((x) => x.id === a))) {
      return fail(404, "Not found");
    }
    return apply({ kind: "collectionAdd", id, ...input });
  }
  if (method === "DELETE") return apply({ kind: "collectionRemove", id, articleId: moving });
  if (!collection.articleIds.includes(moving)) return fail(404, "Not found");
  return apply({ kind: "collectionMove", id, articleId: moving, after: input.after });
};

async function until(check, what = "condition") {
  const end = Date.now() + 5000;
  for (;;) {
    if (check()) return;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 1));
  }
}

const state = () => useLibraryStore.getState();
const queued = (who = user) => JSON.parse(mem.get(`kami-outbox:library:${who}`) ?? "[]");
const shown = (id) => state().collections.find((c) => c.id === id)?.articleIds;
const stored = (id) => mine().collections.find((c) => c.id === id)?.articleIds;
/** Offline: until this many changes are queued. The store passes them on a moment later. */
const written = (count) => until(() => queued().length === count, `${count} queued changes`);
/**
 * Online: until every change made so far has been answered. Writes go out in
 * order, so one for an article that isn't there comes back after all of them.
 */
async function sent() {
  const marker = `marker-${(markers += 1)}`;
  state().archiveItem(marker, true);
  await until(() => answered.has(marker), "the outbox");
  await until(() => queued().length === 0 && pendingSyncCount() === 0, "the outbox");
}
let markers = 0;
const answered = new Set();
const complete = () => until(() => state().libraryComplete, "the library");
async function boot(who = user) {
  user = who;
  await remote.bootstrapLibraryFromServer(who);
}
const reload = () => (remote.clearLibraryLocal(), boot());

before(async () => {
  // The first write waits for the sync layer to load, however long that takes.
  mem.set("quarto-library-migrated-v1", "1");
  db = {};
  calls = [];
  await boot("warm");
  // Made in one go: they must arrive in this order.
  act.addToCollection(act.createCollection("First"), []);
  act.setUpNext(state().collections[0].id, true);
  await until(() => mine().collections[0]?.isUpNext, "the first writes");
});

beforeEach(async () => {
  remote.clearLibraryLocal();
  mem.clear();
  mem.set("quarto-library-migrated-v1", "1");
  connection.onLine = true;
  hook = null;
  calls = [];
  db = {
    alice: {
      articles: ["a", "b", "c", "d", "e"].map((id) => item(id)),
      collections: [{ id: "k", name: "K", isUpNext: false, articleIds: ["a", "b", "c", "d"] }],
    },
  };
  await boot("alice");
  await complete();
});

describe("collections, optimistic and queued", () => {
  it("shows a change at once and sends it", async () => {
    const id = act.createCollection("Weekend");
    act.addToCollection(id, ["b", "a"]);
    act.setUpNext(id, true);
    assert.deepEqual(shown(id), ["b", "a"]);
    await sent();
    assert.deepEqual(stored(id), ["b", "a"]);
    assert.equal(mine().collections.find((c) => c.id === id).isUpNext, true);
  });

  it("survives offline, a reload, and being sent twice", async () => {
    connection.onLine = false;
    const id = act.createCollection("Trip");
    act.addToCollection(id, ["a", "b", "c"]);
    act.moveInCollection(id, "c", [null]);
    act.removeFromCollection(id, "a");
    act.setUpNext(id, true);
    await written(5);
    const session = mem.get("kami-outbox:library:alice");
    assert.deepEqual(
      JSON.parse(session).map((e) => e.op.kind.slice("collection".length)),
      ["Create", "Add", "Move", "Remove", "Patch"],
    );
    // Reloaded while the server takes reads but not writes.
    connection.onLine = true;
    hook = (method) => {
      if (method !== "GET" && method !== "DELIVER") throw new TypeError("no connection");
    };
    await reload();
    assert.deepEqual(shown(id), ["c", "b"]);
    assert.equal(state().collections.find((c) => c.id === id).isUpNext, true);
    await flushAllSyncQueues();
    assert.equal(queued().length, 5);
    hook = null;
    await flushAllSyncQueues();
    await sent();
    const after = structuredClone(mine().collections);
    assert.deepEqual(stored(id), ["c", "b"]);
    // The answers were lost: the next page sends the lot again.
    remote.clearLibraryLocal();
    mem.set("kami-outbox:library:alice", session);
    calls = [];
    await boot();
    await sent();
    assert.equal(calls.length, 5);
    assert.deepEqual(mine().collections, after);
    assert.deepEqual(shown(id), ["c", "b"]);
  });

  it("keeps what an earlier page of the library didn't have yet", async () => {
    let release;
    const held = new Promise((r) => (release = r));
    remote.clearLibraryLocal();
    hook = (method) => (method === "DELIVER" ? held : undefined);
    const booting = boot("alice");
    act.setUpNext("k", true);
    // The page isn't here yet, so nothing shows; what is queued still counts.
    state().changeCollections({ kind: "collectionMove", id: "k", articleId: "d", after: [null] });
    await sent();
    release();
    await booting;
    assert.deepEqual(shown("k"), ["d", "a", "b", "c"]);
  });

  it("says when older articles stopped arriving, and carries on when asked", async () => {
    remote.clearLibraryLocal();
    let pages = 0;
    hook = (method, path) => {
      if (method === "GET" && path === "/api/library" && (pages += 1) > 1) throw new Error("cut");
    };
    await boot("alice");
    await until(() => state().libraryStalled, "the failed page");
    assert.equal(state().libraryComplete, false);
    assert.deepEqual(shown("k"), ["a", "b", "c", "d"]);
    hook = null;
    await remote.loadMoreLibrary();
    assert.deepEqual([state().libraryStalled, state().libraryComplete], [false, true]);
    assert.equal(state().library.length, 5);
  });

  it("drops what the server refuses and still sends what's behind it", async () => {
    connection.onLine = false;
    act.moveInCollection("k", "d", [null]);
    act.addToCollection("k", ["e"]);
    mine().collections[0].articleIds = ["a", "b", "c"];
    await written(2);
    connection.onLine = true;
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "e"]);
    await until(() => shown("k").join() === "a,b,c,e", "the server's order");
  });

  it("shows the server's order after a refusal with nothing queued behind it", async () => {
    mine().collections[0].articleIds = ["c", "a"];
    act.moveInCollection("k", "d", [null]);
    await until(() => shown("k").join() === "c,a", "the server's order");
  });

  it("an answer doesn't undo the changes still waiting behind it", async (t) => {
    const release = {};
    const held = {
      PATCH: new Promise((r) => (release.move = r)),
      DELETE: new Promise((r) => (release.remove = r)),
    };
    hook = (method) => held[method];
    const orders = [];
    t.after(useLibraryStore.subscribe(() => orders.push(shown("k")?.join())));
    act.moveInCollection("k", "d", [null]);
    act.removeFromCollection("k", "b");
    await written(1);
    release.move();
    // The removal is on its way, so the move's answer, still with b, is in.
    await until(() => stored("k").join() === "d,a,b,c", "the move");
    release.remove();
    await sent();
    assert.deepEqual(shown("k"), ["d", "a", "c"]);
    const gone = orders.indexOf("d,a,c");
    assert.ok(
      gone !== -1 && orders.slice(gone).every((order) => order === "d,a,c"),
      "b came back for a moment",
    );
  });

  it("takes back a collection the server refused to make", async () => {
    const id = act.createCollection("Refused");
    act.addToCollection(id, ["a"]);
    act.addToCollection("k", ["e"]);
    await sent();
    await until(() => !shown(id), "it to go");
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "e"]);
  });

  it("ignores queued changes from a newer version of the app", async () => {
    connection.onLine = false;
    state().changeCollections({ kind: "collectionShare", id: "k" });
    act.addToCollection("k", ["e"]);
    await written(2);
    connection.onLine = true;
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "e"]);
  });

  it("picks up what another tab did with the next answer", async () => {
    mine().collections.push({ id: "z", name: "Other tab", isUpNext: false, articleIds: ["late"] });
    mine().articles.push(item("late"));
    act.addToCollection("k", ["e"]);
    await until(() => shown("z"), "the other tab's collection");
    await until(() => state().library.some((a) => a.id === "late"), "its article");
  });

  it("asks once for each article it has no row for, however many answers name it", async () => {
    const late = ["l1", "l2", "l3", "l4"];
    mine().articles.push(...late.map((id) => item(id)));
    const articleIds = [...late, "deleted"];
    mine().collections.push({ id: "z", name: "Other tab", isUpNext: false, articleIds });
    const asked = [];
    let release;
    const held = new Promise((r) => (release = r));
    hook = async (method, path) => {
      const id = path.match(/items\/(l\d|deleted)$/)?.[1];
      if (method !== "GET" || !id) return;
      asked.push(id);
      await held;
    };
    act.addToCollection("k", ["e"]);
    await until(() => asked.length === 1, "the first lookup");
    act.renameCollection("k", "One");
    act.renameCollection("k", "Two");
    await sent();
    release();
    await until(() => late.every((id) => state().library.some((a) => a.id === id)), "all four");
    await until(() => asked.length === 5, "the last lookup");
    // "deleted" wasn't there: another answer doesn't ask for it again.
    act.renameCollection("k", "Three");
    await sent();
    assert.deepEqual(asked, articleIds);
  });
});

describe("articles and their places", () => {
  it("puts a deleted article back in every collection, where it was", async () => {
    const other = act.createCollection("Other");
    act.addToCollection(other, ["c", "b"]);
    const b = state().library.find((a) => a.id === "b");
    state().removeItem("b");
    assert.deepEqual(shown("k"), ["a", "c", "d"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "c", "d"]);
    state().upsertItem(b);
    assert.deepEqual(shown("k"), ["a", "b", "c", "d"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d"]);
    assert.deepEqual(stored(other), ["c", "b"]);
  });

  it("undoing a removal returns the article to its place, even after more removals", async () => {
    const backB = act.removeFromCollection("k", "b");
    const backC = act.removeFromCollection("k", "c");
    await sent();
    backB();
    backC();
    assert.deepEqual(shown("k"), ["a", "b", "c", "d"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d"]);
  });

  it("a merge gives the copy's place to the one that stays", async () => {
    state().mergeItems("e", "b");
    assert.deepEqual(shown("k"), ["a", "e", "c", "d"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "e", "c", "d"]);
    assert.equal(
      mine().articles.some((a) => a.id === "b"),
      false,
    );
  });

  it("archiving and unarchiving leave the order alone", async () => {
    state().archiveItem("a", true);
    await sent();
    state().archiveItem("a", false);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d"]);
  });

  /** Bob has the id Alice's copy would get, so the server gives hers another. */
  async function saveUnderTakenId() {
    db.bob = { articles: [item("n")], collections: [] };
    connection.onLine = false;
    state().upsertItem(item("n"));
    act.addToCollection("k", ["n"]);
    act.moveInCollection("k", "n", [null]);
    await written(3);
    connection.onLine = true;
  }

  it("follows an article saved offline to the id the server gives it", async () => {
    await saveUnderTakenId();
    await sent();
    assert.deepEqual(stored("k"), ["n-alice", "a", "b", "c", "d"]);
    // On screen it is still the one row, with the id it was saved under.
    assert.deepEqual(shown("k"), ["n", "a", "b", "c", "d"]);
    assert.equal(state().library.filter((row) => row.url === item("n").url).length, 1);
    // Including in changes made since.
    act.moveInCollection("k", "a", ["n"]);
    act.moveInCollection("k", "n", ["b"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "n-alice", "c", "d"]);
    await reload();
    await complete();
    assert.deepEqual(shown("k"), ["a", "b", "n-alice", "c", "d"]);
  });

  it("still follows it after a reload in between", async () => {
    await saveUnderTakenId();
    hook = (method, path) => {
      if (method !== "GET" && path.startsWith("/api/collections")) throw new TypeError("cut");
    };
    await flushAllSyncQueues();
    assert.deepEqual(
      queued().map((e) => [e.op.kind, ...(e.op.articleIds ?? [e.op.articleId])]),
      [
        ["collectionAdd", "n-alice"],
        ["collectionMove", "n-alice"],
      ],
    );
    remote.clearLibraryLocal();
    hook = null;
    await boot();
    await sent();
    assert.deepEqual(stored("k"), ["n-alice", "a", "b", "c", "d"]);
  });

  it("forgets a replaced id once the article is saved under it after all", async () => {
    // Saved before under another id, so the server answers with that one.
    mine().articles.push(item("old", { canonicalUrl: item("n").url }));
    assert.equal((await remote.persistArticleItem(item("n"))).id, "old");
    act.addToCollection("k", ["old"]);
    state().removeItem("old");
    await sent();
    assert.equal((await remote.persistArticleItem(item("n"))).id, "n");
    act.addToCollection("k", ["n"]);
    act.moveInCollection("k", "n", [null]);
    await sent();
    assert.deepEqual(stored("k"), ["n", "a", "b", "c", "d"]);
    assert.deepEqual(shown("k"), ["n", "a", "b", "c", "d"]);
  });

  it("forgets it too when the server answers another save with it", async () => {
    mine().articles.push(item("old", { canonicalUrl: item("n").url }));
    await remote.persistArticleItem(item("n"));
    // Another tab deletes it and saves it again, this time as "n".
    mine().articles = [...mine().articles.filter((a) => a.id !== "old"), item("n")];
    assert.equal(
      (await remote.persistArticleItem(item("m", { canonicalUrl: item("n").url }))).id,
      "n",
    );
    act.addToCollection("k", ["n"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "n"]);
  });

  it("changes naming an article still being saved wait for it, in order", async () => {
    let release;
    const held = new Promise((r) => (release = r));
    hook = (method, path) =>
      method === "POST" && path === "/api/library/items" ? held : undefined;
    const saving = remote.persistArticleItem(item("n"));
    act.addToCollection("k", ["n"]);
    act.removeFromCollection("k", "a");
    // An answer meanwhile doesn't take them off the screen.
    state().archiveItem("b", true);
    await until(() => calls.includes("PATCH /api/library/items/b"), "an edit that needn't wait");
    assert.deepEqual(shown("k"), ["b", "c", "d", "n"]);
    assert.deepEqual(stored("k"), ["a", "b", "c", "d"]);
    release();
    await saving;
    await sent();
    assert.deepEqual(stored("k"), ["b", "c", "d", "n"]);
    assert.equal(calls.filter((c) => c === "POST /api/library/items").length, 1);
  });

  it("they stay on screen when an earlier change is answered", async () => {
    const release = {};
    const held = {
      PATCH: new Promise((r) => (release.move = r)),
      POST: new Promise((r) => (release.save = r)),
    };
    hook = (method) => held[method];
    act.moveInCollection("k", "d", [null]);
    const saving = remote.persistArticleItem(item("n"));
    act.addToCollection("k", ["n"]);
    // Queued behind the move, so the add before it has reached the sync layer.
    state().archiveItem("b", true);
    await written(1);
    mine().collections[0].name = "Renamed elsewhere";
    release.move();
    await until(() => state().collections[0].name === "Renamed elsewhere", "the answer");
    assert.deepEqual(shown("k"), ["d", "a", "b", "c", "n"]);
    release.save();
    await saving;
    await sent();
    assert.deepEqual(stored("k"), ["d", "a", "b", "c", "n"]);
  });

  it("they follow it to another id, too", async () => {
    mine().articles.push(item("old", { canonicalUrl: item("n").url }));
    const saving = remote.persistArticleItem(item("n"));
    act.addToCollection("k", ["n"]);
    await saving;
    assert.deepEqual(shown("k"), ["a", "b", "c", "d", "old"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "old"]);
  });

  it("they go behind the retry when that save fails", async () => {
    let cut;
    const held = new Promise((_, reject) => (cut = reject));
    hook = (method, path) => {
      if (method !== "POST") return undefined;
      return path === "/api/library/items" ? held : Promise.reject(new TypeError("no connection"));
    };
    const saving = remote.persistArticleItem(item("n"));
    act.addToCollection("k", ["n"]);
    // An edit made after them has been answered, so they have reached the sync layer.
    state().archiveItem("b", true);
    await until(() => calls.includes("PATCH /api/library/items/b"), "the edit");
    connection.onLine = false;
    cut(new TypeError("no connection"));
    await assert.rejects(saving);
    await written(2);
    assert.deepEqual(
      queued().map((e) => e.op.kind),
      ["upsert", "collectionAdd"],
    );
    hook = null;
    connection.onLine = true;
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "n"]);
  });

  it("doesn't put an unsent save over the server's row for the same page", async () => {
    connection.onLine = false;
    state().upsertItem(item("n", { title: "Mine" }));
    act.addToCollection("k", ["n"]);
    await written(2);
    // Saved on another device meanwhile, under another id.
    mine().articles.push(item("theirs", { url: item("n").url, canonicalUrl: item("n").url }));
    connection.onLine = true;
    hook = (method) => {
      if (method !== "GET" && method !== "DELIVER") throw new TypeError("no connection");
    };
    await reload();
    await complete();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(
      state()
        .library.filter((row) => row.url === item("n").url)
        .map((row) => [row.id, row.title]),
      [["theirs", "theirs"]],
    );
    hook = null;
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "theirs"]);
    assert.deepEqual(shown("k"), ["a", "b", "c", "d", "theirs"]);
  });

  it("shows an article saved offline after a reload, never over what the server has", async () => {
    connection.onLine = false;
    state().upsertItem(item("n", { title: "Mine" }));
    state().upsertItem(item("a", { title: "Older copy" }));
    act.addToCollection("k", ["n"]);
    await written(3);
    connection.onLine = true;
    hook = (method) => {
      if (method !== "GET" && method !== "DELIVER") throw new TypeError("no connection");
    };
    await reload();
    // Not before every page is in: the server's own row could still be coming.
    assert.equal(
      state().library.some((row) => row.id === "n"),
      state().libraryComplete,
    );
    await complete();
    const titles = () => new Map(state().library.map((row) => [row.id, row.title]));
    await until(() => titles().has("n"), "the unsent save");
    assert.deepEqual(shown("k"), ["a", "b", "c", "d", "n"]);
    assert.equal(titles().get("a"), "a");
    hook = null;
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "n"]);
  });

  it("merging sends nothing about collections when there are none", async () => {
    act.deleteCollection("k");
    await sent();
    calls = [];
    state().mergeItems("e", "b");
    await sent();
    assert.deepEqual(calls, ["POST /api/library/items", "DELETE /api/library/items/b"]);
  });

  it("an article deleted meanwhile doesn't come back with an older answer", async () => {
    let release;
    const held = new Promise((r) => (release = r));
    hook = (method, path) => (method === "GET" && path === "/api/collections" ? held : undefined);
    // Refused, so the server's collections are read again.
    mine().collections[0].articleIds = ["a", "b", "c"];
    const before = structuredClone(mine().collections);
    act.moveInCollection("k", "d", [null]);
    await sent();
    state().removeItem("b");
    await sent();
    mine().collections = before;
    release();
    await until(() => shown("k").join() === "a,c", "the server's order, without it");
    assert.ok(!state().library.some((row) => row.id === "b"));
  });
});

describe("whose they are", () => {
  it("switching user shows and sends only their own", async () => {
    connection.onLine = false;
    act.addToCollection("k", ["e"]);
    await written(1);
    remote.clearLibraryLocal();
    assert.deepEqual(state().collections, []);
    connection.onLine = true;
    await boot("bob");
    assert.deepEqual(state().collections, []);
    assert.deepEqual(calls, []);
    assert.equal(queued("alice").length, 1);
    remote.clearLibraryLocal();
    await boot("alice");
    assert.deepEqual(shown("k"), ["a", "b", "c", "d", "e"]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "e"]);
  });

  it("an answer that arrives after signing out changes nothing", async () => {
    let release;
    const held = new Promise((r) => (release = r));
    let arrived = false;
    hook = (method) => {
      if (method !== "PATCH") return undefined;
      arrived = true;
      return held;
    };
    act.moveInCollection("k", "d", [null]);
    await until(() => arrived, "the request");
    remote.clearLibraryLocal();
    release();
    await flushAllSyncQueues();
    assert.deepEqual(state().collections, []);
  });

  it("a wipe clears them, and nothing queued brings them back", async () => {
    connection.onLine = false;
    act.addToCollection("k", ["e"]);
    await written(1);
    assert.equal(queued().length, 1);
    connection.onLine = true;
    await remote.wipeLibraryAccount();
    assert.deepEqual(state().collections, []);
    assert.deepEqual(queued(), []);
    await flushAllSyncQueues();
    assert.deepEqual(mine().collections, []);
  });
});

describe("importing collections", () => {
  it("adds to one with the same name, and leaves the reader's Up Next alone", async () => {
    act.setUpNext("k", true);
    act.importCollections([
      { name: "k", isUpNext: true, articleIds: ["e", "a"] },
      { name: "Fresh", isUpNext: true, articleIds: ["c"] },
    ]);
    await sent();
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "e"]);
    const fresh = mine().collections.find((c) => c.name === "Fresh");
    assert.deepEqual(fresh.articleIds, ["c"]);
    assert.deepEqual([fresh.isUpNext, mine().collections[0].isUpNext], [false, true]);
  });

  const named = (name) =>
    mine()
      .collections.filter((c) => c.name === name)
      .map((c) => c.articleIds.join());

  it("keeps apart names that differ only by case, or not at all, however often", async () => {
    const file = [
      { name: "Weekend", isUpNext: false, articleIds: ["a"] },
      { name: "weekend", isUpNext: false, articleIds: ["b"] },
      { name: "Twice", isUpNext: false, articleIds: ["c"] },
      { name: "Twice", isUpNext: false, articleIds: ["d"] },
    ];
    for (const round of [1, 2, 3]) {
      act.importCollections(round === 3 ? file.toReversed() : file);
      await sent();
      assert.deepEqual(named("Weekend"), ["a"]);
      assert.deepEqual(named("weekend"), ["b"]);
      // Turned round, nothing tells the two apart.
      if (round < 3) assert.deepEqual(named("Twice"), ["c", "d"]);
      assert.equal(named("Twice").length, 2);
      assert.equal(mine().collections.length, 5);
    }
  });

  it("adds to one that differs only by case when it is the only match", async () => {
    act.importCollections([{ name: "K", isUpNext: false, articleIds: ["e"] }]);
    act.importCollections([{ name: " k ", isUpNext: false, articleIds: ["e"] }]);
    await sent();
    assert.equal(mine().collections.length, 1);
    assert.deepEqual(stored("k"), ["a", "b", "c", "d", "e"]);
  });
});
