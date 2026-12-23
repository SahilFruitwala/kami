import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

/** Runs `makeA` and `makeB` at the same time, `n` times over; every one must finish. */
const PAIRS = 40;

describe("collections", { skip: skipWithoutDb }, () => {
  let lib;
  let col;
  let folders;
  let sql;
  let db;
  let user;
  let other;

  const save = async (owner, name, extra = {}) => {
    const url = `https://example.test/${owner.id}/${name}`;
    const item = await lib.upsertLibraryItem(
      owner.id,
      lib.libraryItemBody.parse({
        id: url,
        url,
        canonicalUrl: url,
        title: name,
        savedAt: Date.now(),
        ...extra,
      }),
    );
    return item.id;
  };
  const idOf = (name, owner = user) => `https://example.test/${owner.id}/${name}`;
  const ids = (...names) => names.map((n) => idOf(n));
  const newCollection = async (name = "Weekend", owner = user) => {
    const id = randomUUID();
    await col.createCollection(owner.id, { id, name });
    return id;
  };
  const get = async (id, owner = user) =>
    (await col.listCollections(owner.id)).collections.find((c) => c.id === id);
  /** Titles in order. */
  const order = async (id) => (await get(id))?.articleIds.map((a) => a.split("/").pop());
  const add = (id, names, after) =>
    col.addToCollection(user.id, id, {
      articleIds: ids(...names),
      ...(after ? { after: after.map((n) => (n === null ? null : idOf(n))) } : {}),
    });
  const move = (id, name, ...anchors) =>
    col.moveInCollection(user.id, id, idOf(name), {
      after: anchors.map((n) => (n === null ? null : idOf(n))),
    });
  const status = (code) => (err) => {
    assert.equal(err.status, code, err.stack);
    return true;
  };

  before(async () => {
    lib = await import("@/server/services/library");
    col = await import("@/server/services/collections");
    folders = await import("@/server/services/library-folders");
    ({ sql } = await import("drizzle-orm"));
    db = await (await import("@/lib/db.server")).getDb();
  });
  beforeEach(async () => {
    await user?.cleanup();
    await other?.cleanup();
    user = await testUser();
    other = await testUser();
    for (const n of ["a", "b", "c", "d", "e"]) await save(user, n);
  });
  after(async () => {
    await user?.cleanup();
    await other?.cleanup();
    await closeDb();
  });

  describe("basics", () => {
    it("creates, renames and deletes without touching the articles", async () => {
      const id = await newCollection("  Weekend ");
      await add(id, ["a", "b"]);
      await col.patchCollection(user.id, id, { name: "Holiday" });
      assert.deepEqual(await get(id), {
        id,
        name: "Holiday",
        isUpNext: false,
        articleIds: ids("a", "b"),
      });
      const { collections } = await col.deleteCollection(user.id, id);
      assert.deepEqual(collections, []);
      assert.equal((await lib.loadLibraryPage(user.id, { limit: 50 })).total, 5);
    });

    it("keeps an article once per collection, and lets it be in several", async () => {
      const one = await newCollection();
      const two = await newCollection("Two");
      await add(one, ["a", "b"]);
      await add(one, ["b", "a", "c", "c"]);
      await add(two, ["a"]);
      assert.deepEqual(await order(one), ["a", "b", "c"]);
      assert.deepEqual(await order(two), ["a"]);
    });

    it("takes an article out without deleting it, twice over", async () => {
      const id = await newCollection();
      await add(id, ["a", "b", "c"]);
      await col.removeFromCollection(user.id, id, idOf("b"));
      await col.removeFromCollection(user.id, id, idOf("b"));
      assert.deepEqual(await order(id), ["a", "c"]);
      assert.equal((await lib.getArticle(user.id, idOf("b"))).title, "b");
    });

    it("moves by intent: first, after another, and past a neighbour that is gone", async () => {
      const id = await newCollection();
      await add(id, ["a", "b", "c", "d", "e"]);
      await move(id, "d", null);
      assert.deepEqual(await order(id), ["d", "a", "b", "c", "e"]);
      await move(id, "d", "c");
      assert.deepEqual(await order(id), ["a", "b", "c", "d", "e"]);
      await col.removeFromCollection(user.id, id, idOf("c"));
      await move(id, "a", "c", "b", null);
      assert.deepEqual(await order(id), ["b", "a", "d", "e"]);
      await move(id, "e", "c");
      assert.deepEqual(await order(id), ["b", "a", "d", "e"], "nothing left to go by: stays put");
    });

    it("keeps its order through 200 moves to the same spot", async () => {
      const id = await newCollection();
      await add(id, ["a", "b", "c"]);
      for (let i = 0; i < 200; i += 1) await move(id, i % 2 ? "b" : "c", "a");
      assert.deepEqual(await order(id), ["a", "b", "c"]);
      const { rows } = await db.execute(
        sql`select position from collection_items where collection_id = ${id} order by position`,
      );
      assert.deepEqual(
        rows.map((r) => r.position),
        [1, 2, 3],
      );
    });
  });

  describe("ownership", () => {
    it("answers 404 for a collection that isn't yours, whatever is asked", async () => {
      const id = await newCollection();
      await add(id, ["a", "b"]);
      const theirs = await save(other, "x");
      const calls = [
        () => col.patchCollection(other.id, id, { name: "Mine" }),
        () => col.patchCollection(other.id, id, { upNext: true }),
        () => col.addToCollection(other.id, id, { articleIds: [theirs] }),
        () => col.moveInCollection(other.id, id, idOf("b"), { after: [null] }),
        () => col.removeFromCollection(other.id, id, idOf("a")),
        () => col.deleteCollection(other.id, id),
      ];
      for (const call of calls) await assert.rejects(call, status(404));
      assert.deepEqual(await order(id), ["a", "b"]);
      assert.deepEqual(await col.unreadInCollection(other.id, id), []);
      assert.deepEqual((await col.listCollections(other.id)).collections, []);
    });

    it("answers 404 for an article that isn't yours, and never adds one", async () => {
      const id = await newCollection();
      const theirs = await save(other, "x");
      await assert.rejects(
        () => col.addToCollection(user.id, id, { articleIds: [theirs] }),
        status(404),
      );
      const res = await col.addToCollection(user.id, id, { articleIds: [theirs, idOf("a")] });
      assert.deepEqual(res.missing, [theirs]);
      assert.deepEqual(await order(id), ["a"]);
      await assert.rejects(
        () => col.replaceInCollections(user.id, { from: idOf("a"), to: theirs }),
        status(404),
      );
      await assert.rejects(
        () => col.replaceInCollections(other.id, { from: idOf("a"), to: theirs }),
        status(404),
      );
      assert.deepEqual(await order(id), ["a"]);
    });

    it("won't create over somebody else's id", async () => {
      const id = await newCollection();
      await assert.rejects(
        () => col.createCollection(other.id, { id, name: "Mine now" }),
        status(409),
      );
      assert.equal((await get(id)).name, "Weekend");
    });
  });

  describe("Up Next", () => {
    const upNext = async () =>
      (await col.listCollections(user.id)).collections.filter((c) => c.isUpNext).map((c) => c.id);

    it("has at most one, and can have none", async () => {
      const one = await newCollection("One");
      const two = await newCollection("Two");
      await col.patchCollection(user.id, one, { upNext: true });
      await col.patchCollection(user.id, two, { upNext: true });
      assert.deepEqual(await upNext(), [two]);
      await col.patchCollection(user.id, two, { upNext: false });
      assert.deepEqual(await upNext(), []);
      await assert.rejects(
        db.execute(sql`update collections set is_up_next = true where user_id = ${user.id}`),
        "the database refuses two",
      );
    });

    it("ends with exactly one when two tabs switch it at once", async () => {
      const lists = [];
      for (let i = 0; i < 4; i += 1) lists.push(await newCollection(`L${i}`));
      for (let i = 0; i < PAIRS; i += 1) {
        await Promise.all([
          col.patchCollection(user.id, lists[i % 4], { upNext: true }),
          col.patchCollection(user.id, lists[(i + 1) % 4], { upNext: true }),
        ]);
        const now = await upNext();
        assert.equal(now.length, 1);
        assert.ok([lists[i % 4], lists[(i + 1) % 4]].includes(now[0]));
      }
    });

    it("puts its unread articles on the first library page, however old they are", async () => {
      const id = await newCollection();
      await save(user, "old1", { savedAt: 1000 });
      await save(user, "old2", { savedAt: 2000 });
      await add(id, ["old1", "e", "old2"]);
      const plain = await lib.loadLibraryPage(user.id, { limit: 2 });
      assert.deepEqual(plain.queued, [], "nothing extra without an Up Next");
      await col.patchCollection(user.id, id, { upNext: true });
      const page = await lib.loadLibraryPage(user.id, { limit: 2 });
      assert.deepEqual(page.collections[0].articleIds, ids("old1", "e", "old2"));
      assert.deepEqual(
        page.queued.map((a) => a.title),
        ["old1", "old2"],
      );
      const next = await lib.loadLibraryPage(user.id, { limit: 2, cursor: page.nextCursor });
      assert.equal(next.collections, undefined);
    });
  });

  describe("articles coming and going", () => {
    it("keeps an archived article's place, and skips it when asked what's unread", async () => {
      const id = await newCollection();
      await add(id, ["a", "b", "c"]);
      const unread = async () => (await col.unreadInCollection(user.id, id)).map((a) => a.title);
      await lib.patchLibraryItem(user.id, idOf("a"), { archived: true });
      assert.deepEqual(await order(id), ["a", "b", "c"]);
      assert.deepEqual(await unread(), ["b", "c"]);
      await lib.patchLibraryItem(user.id, idOf("a"), { archived: false });
      assert.deepEqual(await unread(), ["a", "b", "c"]);
    });

    it("drops a deleted article, and undo puts it back in its place", async () => {
      const id = await newCollection();
      await add(id, ["a", "b", "c", "d"]);
      await lib.removeLibraryItem(user.id, idOf("b"));
      await lib.removeLibraryItem(user.id, idOf("c"));
      assert.deepEqual(await order(id), ["a", "d"]);
      await save(user, "c");
      await add(id, ["c"], ["b", "a", null]);
      await save(user, "b");
      await add(id, ["b"], ["a", null]);
      assert.deepEqual(await order(id), ["a", "b", "c", "d"]);
    });

    it("keeps places when an article is saved again", async () => {
      const id = await newCollection();
      await add(id, ["a", "b"]);
      await save(user, "a", { title: "Fresh copy" });
      assert.deepEqual(await order(id), ["a", "b"]);
    });

    it("gives a merged duplicate's place to the copy that stays", async () => {
      const one = await newCollection("One");
      const two = await newCollection("Two");
      await add(one, ["a", "b", "c"]);
      await add(two, ["d", "b", "a"]);
      await col.replaceInCollections(user.id, { from: idOf("b"), to: idOf("d") });
      await lib.removeLibraryItem(user.id, idOf("b"));
      assert.deepEqual(await order(one), ["a", "d", "c"]);
      assert.deepEqual(await order(two), ["d", "a"], "already there: keeps its own place");
    });

    it("goes with a library wipe, leaving other people's alone", async () => {
      const id = await newCollection();
      await add(id, ["a", "b"]);
      const theirs = await newCollection("Theirs", other);
      await folders.wipeLibrary(user.id);
      assert.deepEqual((await col.listCollections(user.id)).collections, []);
      assert.equal((await get(theirs, other)).name, "Theirs");
    });

    it("is part of the JSON export", async () => {
      const id = await newCollection();
      await add(id, ["b", "a"]);
      const { collections } = await lib.exportLibrary(user.id);
      assert.deepEqual(collections[0].articleIds, ids("b", "a"));
    });
  });

  describe("limits", () => {
    it("stops at the most collections, even when two are made at once", async () => {
      const { COLLECTION_LIMITS } = await import("@/lib/collections");
      for (let i = 0; i < COLLECTION_LIMITS.collections - 1; i += 1) await newCollection(`n${i}`);
      const results = await Promise.allSettled([newCollection("x"), newCollection("y")]);
      assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.equal(results.find((r) => r.reason).reason.status, 409);
    });

    it("fills a collection to its limit and refuses more", async () => {
      const { COLLECTION_LIMITS } = await import("@/lib/collections");
      const max = COLLECTION_LIMITS.items;
      await db.execute(sql`
        insert into articles (id, user_id, url, canonical_url, title)
        select ${user.id} || n, ${user.id}, 'https://x.test/' || n, 'https://x.test/' || n, 't'
        from generate_series(1, ${max}) n`);
      const many = Array.from({ length: max }, (_, i) => `${user.id}${i + 1}`);
      const id = await newCollection();
      await col.addToCollection(user.id, id, { articleIds: many.slice(0, max - 1) });
      await add(id, ["a", "b"]);
      const full = (await get(id)).articleIds;
      assert.equal(full.length, max);
      assert.equal(full.at(-1), idOf("a"), "what fits is added");
      await assert.rejects(add(id, ["b"]), status(409));
      await add(id, ["a"]);
    });

    it("checks names", async () => {
      const { createCollectionBody, patchCollectionBody } = col;
      assert.equal(createCollectionBody.parse({ id: "x", name: " a \n b " }).name, "a b");
      assert.equal(createCollectionBody.parse({ id: "x", name: "é".repeat(90) }).name.length, 60);
      assert.equal(createCollectionBody.safeParse({ id: "x", name: "  " }).success, false);
      assert.equal(patchCollectionBody.safeParse({}).success, false);
      assert.equal(createCollectionBody.safeParse({ id: "x", name: "\0" }).success, false);
      const { name } = createCollectionBody.parse({ id: "ctl", name: "a\0b\u0007" });
      await col.createCollection(user.id, { id: randomUUID(), name });
    });

    it("refuses control characters in ids, which Postgres can't look up", () => {
      const bad = "a\0b";
      const ok = (schema, value) => schema.safeParse(value).success;
      for (const id of [bad, "a\nb", "\u007f"]) {
        assert.equal(ok(col.createCollectionBody, { id, name: "n" }), false);
        assert.equal(ok(col.collectionParams, { id }), false);
        assert.equal(ok(col.collectionItemParams, { id: "c", articleId: id }), false);
        assert.equal(ok(col.addToCollectionBody, { articleIds: [id] }), false);
        assert.equal(ok(col.addToCollectionBody, { articleIds: ["a"], after: [id] }), false);
        assert.equal(ok(col.moveInCollectionBody, { after: [id] }), false);
        assert.equal(ok(col.replaceArticleBody, { from: id, to: "a" }), false);
        assert.equal(ok(col.replaceArticleBody, { from: "a", to: id }), false);
      }
      assert.equal(ok(col.addToCollectionBody, { articleIds: ["https://a.test/é ü"] }), true);
    });
  });

  describe("replays", () => {
    it("comes to the same thing when a whole offline session is sent twice", async () => {
      const id = randomUUID();
      const session = async () => {
        await col.createCollection(user.id, { id, name: "Trip" });
        await save(user, "new");
        await add(id, ["a", "new", "b"]);
        await move(id, "b", null);
        await col.patchCollection(user.id, id, { upNext: true });
        await col.removeFromCollection(user.id, id, idOf("a"));
        await col.patchCollection(user.id, id, { name: "Long trip" });
      };
      await session();
      const first = await col.listCollections(user.id);
      await session();
      assert.deepEqual(await col.listCollections(user.id), first);
      assert.deepEqual(await order(id), ["b", "new"]);
    });
  });

  describe("at the same time", () => {
    /** Positions stay distinct, and nothing is in the list twice. */
    const healthy = async (id) => {
      const { rows } = await db.execute(sql`
        select count(*)::int as n, count(distinct position)::int as p
        from collection_items where collection_id = ${id}`);
      assert.equal(rows[0].n, rows[0].p);
    };
    /** Losing to a delete is fine (404); a deadlock or a crash is not. */
    const settled = (results) => {
      for (const r of results) {
        if (r.status === "rejected") assert.equal(r.reason.status, 404, r.reason.stack);
      }
    };

    it("two tabs moving different articles both win", async () => {
      const id = await newCollection();
      for (let i = 0; i < PAIRS; i += 1) {
        await add(id, ["a", "b", "c", "d", "e"]);
        await Promise.all([move(id, "e", null), move(id, "a", "d")]);
        const now = await order(id);
        assert.equal(now[0], "e");
        assert.equal(now.indexOf("a"), now.indexOf("d") + 1);
        assert.deepEqual([...now].sort(), ["a", "b", "c", "d", "e"]);
        for (const n of ["a", "b", "c", "d", "e"]) {
          await col.removeFromCollection(user.id, id, idOf(n));
        }
      }
      await healthy(id);
    });

    it("adds from two tabs both land", async () => {
      for (let i = 0; i < PAIRS; i += 1) {
        const id = await newCollection(`p${i}`);
        await Promise.all([add(id, ["a", "b"]), add(id, ["b", "c"])]);
        assert.deepEqual([...(await order(id))].sort(), ["a", "b", "c"]);
        await healthy(id);
        await col.deleteCollection(user.id, id);
      }
    });

    it("survives moves, adds and removals racing an article's deletion", async () => {
      const one = await newCollection("One");
      const two = await newCollection("Two");
      for (let i = 0; i < PAIRS; i += 1) {
        const name = `gone${i}`;
        await save(user, name);
        await add(one, ["a", "b", name, "c"]);
        await add(two, ["c", name, "b", "a"]);
        settled(
          await Promise.allSettled([
            lib.removeLibraryItem(user.id, idOf(name)),
            move(one, "c", null),
            move(two, name, null),
            add(two, ["d", name]),
            col.removeFromCollection(user.id, one, idOf("a")),
            col.replaceInCollections(user.id, { from: idOf(name), to: idOf("e") }),
          ]),
        );
        assert.ok(!(await order(one)).includes(name));
        assert.ok(!(await order(two)).includes(name));
        assert.ok((await order(one)).includes("b"));
      }
      await healthy(one);
      await healthy(two);
    });

    it("survives a collection's deletion racing everything done to it", async () => {
      for (let i = 0; i < PAIRS; i += 1) {
        const id = await newCollection();
        await add(id, ["a", "b", "c"]);
        settled(
          await Promise.allSettled([
            move(id, "c", null),
            col.deleteCollection(user.id, id),
            add(id, ["d"]),
            col.patchCollection(user.id, id, { upNext: true }),
          ]),
        );
        assert.equal(await get(id), undefined);
      }
    });

    it("a wipe waits for a collection being made, and takes it too", async () => {
      const id = randomUUID();
      let wiping;
      await db.transaction(async (tx) => {
        // What creating one does, not committed yet.
        await tx.execute(sql`select 1 from "user" where id = ${user.id} for no key update`);
        await tx.execute(
          sql`insert into collections (id, user_id, name) values (${id}, ${user.id}, 'New')`,
        );
        const { rows } = await tx.execute(sql`select pg_backend_pid() as pid`);
        let done = false;
        wiping = folders.wipeLibrary(user.id).finally(() => (done = true));
        // Waiting for this transaction, or already past it.
        for (;;) {
          const blocked = await tx.execute(sql`
            select 1 from pg_stat_activity
            where ${rows[0].pid}::int = any(pg_blocking_pids(pid))`);
          if (done || blocked.rows.length > 0) break;
        }
      });
      await wiping;
      assert.equal(await get(id), undefined);
    });

    it("survives a wipe racing adds and moves across collections", async () => {
      for (let i = 0; i < PAIRS; i += 1) {
        const names = ["a", "b", "c", "d", "e"];
        for (const n of names) await save(user, n);
        const one = await newCollection("One");
        const two = await newCollection("Two");
        await add(one, ["a", "b", "c"]);
        await add(two, ["c", "b", "a"]);
        settled(
          await Promise.allSettled([
            add(one, ["e", "d"], [null]),
            move(two, "a", null),
            folders.wipeLibrary(user.id),
            add(two, ["d", "e"], [null]),
          ]),
        );
        assert.deepEqual((await col.listCollections(user.id)).collections, []);
      }
    });
  });
});

describe("0036_collections.sql", { skip: skipWithoutDb }, () => {
  it("can be run again", async () => {
    const { readFile } = await import("node:fs/promises");
    const pg = (await import("pg")).default;
    const text = await readFile(
      new URL("../../migrations/0036_collections.sql", import.meta.url),
      "utf8",
    );
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query(text);
    } finally {
      await client.end();
    }
  });
});
