/** Making, joining and leaving shared shelves: codes, limits, races and the activity feed. */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { closeDb, skipWithoutDb } from "../support/db.mjs";
import { refused, sharingFixtures, stubTmdb, TMDB_SHOW } from "../support/sharing.mjs";

describe("shared shelves", { skip: skipWithoutDb }, () => {
  let fx, shared, write, episodes, restore;
  let owner, bea, cal;

  before(async () => {
    restore = stubTmdb();
    fx = await sharingFixtures();
    shared = await import("@/server/services/shared-shelves");
    write = await import("@/server/services/shelves-write");
    episodes = await import("@/server/services/episodes");
  });
  beforeEach(async () => {
    await fx.cleanup();
    owner = await fx.person("Olive", { sharing: true });
    bea = await fx.person("Bea");
    cal = await fx.person("Cal");
  });
  after(async () => {
    restore?.();
    await fx?.cleanup();
    await closeDb();
  });

  const make = (type = "movie", name = "Movie night") =>
    shared.createSharedShelf(owner, { name, type });
  async function invited(type) {
    const { id } = await make(type);
    return { id, code: (await shared.rotateJoinCode(owner, id)).code };
  }
  const membersOf = async (id) =>
    (await shared.getSharedShelf(owner, id)).members.map((m) => m.name).sort();

  describe("making one", () => {
    it("needs the sharing flag", async () => {
      await refused(403, () => shared.createSharedShelf(bea, { name: "Nope", type: "movie" }));
      assert.equal((await shared.listSharedShelves(bea)).canCreate, false);
      assert.equal((await shared.listSharedShelves(owner)).canCreate, true);
    });

    it("starts private to its owner, with no code", async () => {
      const { id } = await make();
      const shelf = await shared.getSharedShelf(owner, id);
      assert.deepEqual(
        [shelf.name, shelf.type, shelf.role, shelf.code],
        ["Movie night", "movie", "owner", null],
      );
      assert.deepEqual(await membersOf(id), ["Olive"]);
    });

    it("stops at 20 per owner", async () => {
      for (let i = 0; i < 20; i++) await make("movie", `Shelf ${i}`);
      await refused(409, () => make());
    });

    it("the database itself refuses to share a default shelf", async () => {
      const { listId } = await write.addShelfItem(owner, {
        type: "movie",
        title: "Mine",
        status: "to_try",
      });
      await assert.rejects(() =>
        fx.db.execute(sql`update lists set shared_at = now() where id = ${listId}`),
      );
      await refused(404, () => shared.rotateJoinCode(owner, listId));
    });
  });

  describe("join codes", () => {
    it("are long, random and forgiving about how they are typed", async () => {
      const { id, code } = await invited();
      assert.match(code, /^[0-9A-HJKMNP-TV-Z]{16}$/);
      const other = await invited();
      assert.notEqual(other.code, code);
      const typed = ` ${code.toLowerCase().replace(/(.{4})/g, "$1-")} `
        .replaceAll("0", "o")
        .replaceAll("1", "l");
      const joined = await shared.joinSharedShelf(bea, { code: typed });
      assert.deepEqual([joined.id, joined.type], [id, "movie"]);
      assert.deepEqual(await membersOf(id), ["Bea", "Olive"]);
    });

    it("the preview says who, what and how you'll appear, without joining", async () => {
      const { id, code } = await invited();
      const p = await shared.previewInvite(bea, { code });
      assert.deepEqual(p, {
        name: "Movie night",
        type: "movie",
        ownerName: "Olive",
        memberCount: 1,
        youAppearAs: "Bea",
        joinedId: null,
      });
      assert.deepEqual(await membersOf(id), ["Olive"]);
    });

    it("a wrong, replaced, revoked or switched-off code all look the same", async () => {
      const { id, code } = await invited();
      const messages = [];
      const fails = async (c, label) => {
        for (const call of [shared.previewInvite, shared.joinSharedShelf])
          messages.push(
            (await refused(404, async () => call(await fx.person("Zed"), { code: c }), label))
              .message,
          );
      };
      await fails("ZZZZZZZZZZZZZZZZ", "wrong");
      await fails("nonsense", "malformed");
      await fails(id, "a shelf id");
      const next = (await shared.rotateJoinCode(owner, id)).code;
      await fails(code, "replaced");
      await fx.flag(owner, false);
      await fails(next, "owner's sharing off");
      await fx.flag(owner, true);
      await shared.revokeJoinCode(owner, id);
      await fails(next, "revoked");
      assert.equal(new Set(messages).size, 1);
    });

    it("from the older app don't work", async () => {
      const code = "ABCDEFGHJKMNPQRS";
      await fx.db.execute(sql`
        insert into lists (id, name, type, owner_id, is_default, join_code)
        values (${`old_${owner}`}, 'Old', 'movie', ${owner}, false, ${code})`);
      await refused(404, () => shared.joinSharedShelf(bea, { code }));
    });

    it("guessing is rate-limited", async () => {
      let limited = 0;
      for (let i = 0; i < 25; i++) {
        await shared.joinSharedShelf(bea, { code: "ZZZZZZZZZZZZZZZZ" }).catch((err) => {
          if (err.status === 429) limited++;
          else assert.equal(err.status, 404);
        });
      }
      assert.equal(limited, 5);
      await fx.db.execute(sql`delete from rate_limits where key = ${`join:${bea}`}`);
    });

    it("joining twice, or twice at once, makes one membership", async () => {
      const { id, code } = await invited();
      await Promise.all([1, 2, 3].map(() => shared.joinSharedShelf(bea, { code })));
      await shared.joinSharedShelf(bea, { code });
      await shared.joinSharedShelf(owner, { code });
      const shelf = await shared.getSharedShelf(owner, id);
      assert.deepEqual(shelf.members.map((m) => m.role).sort(), ["editor", "owner"]);
      assert.equal((await fx.actions(id)).filter((a) => a === "joined").length, 1);
      assert.equal((await shared.previewInvite(bea, { code })).joinedId, id);
    });

    it("a full shelf takes no one else, even at the same moment", async () => {
      const { id, code } = await invited();
      const crowd = [];
      for (let i = 0; i < 18; i++) crowd.push(await fx.person(`P${i}`));
      for (const p of crowd) await shared.joinSharedShelf(p, { code });
      // One place left, two people.
      const results = await Promise.allSettled(
        [bea, cal].map((u) => shared.joinSharedShelf(u, { code })),
      );
      assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
      assert.equal((await shared.getSharedShelf(owner, id)).members.length, 20);
    });

    it("a revoke that is under way wins over a join", async () => {
      const { id, code } = await invited();
      const { lists } = fx.schema;
      let join;
      await fx.db.transaction(async (tx) => {
        await tx.update(lists).set({ joinCode: null }).where(eq(lists.id, id));
        join = shared.joinSharedShelf(bea, { code }).then(
          () => "joined",
          (err) => err.status,
        );
        await new Promise((r) => setTimeout(r, 150));
      });
      assert.equal(await join, 404);
      assert.deepEqual(await membersOf(id), ["Olive"]);
    });
  });

  describe("members", () => {
    it("removing someone replaces a working code, so they can't come straight back", async () => {
      const { id, code } = await invited();
      await shared.joinSharedShelf(bea, { code });
      await shared.removeMember(owner, { id, memberId: await fx.memberId(id, bea) });
      const next = await fx.code(id);
      assert.ok(next && next !== code);
      await refused(404, () => shared.joinSharedShelf(bea, { code }));
    });

    it("removing someone doesn't make a code when there was none", async () => {
      const { id, code } = await invited();
      await shared.joinSharedShelf(bea, { code });
      await shared.revokeJoinCode(owner, id);
      await shared.removeMember(owner, { id, memberId: await fx.memberId(id, bea) });
      assert.equal(await fx.code(id), null);
    });

    it("leaving keeps the code", async () => {
      const { id, code } = await invited();
      await shared.joinSharedShelf(bea, { code });
      await shared.leaveSharedShelf(bea, id);
      assert.equal(await fx.code(id), code);
      await shared.joinSharedShelf(bea, { code });
    });

    it("deleting the shelf takes its items and leaves personal ones", async () => {
      const { id, code } = await invited();
      await shared.joinSharedShelf(bea, { code });
      await shared.addSharedItem(bea, id, { title: "Heat", status: "to_try" });
      const mine = await write.addShelfItem(bea, {
        type: "movie",
        title: "Heat",
        status: "to_try",
      });
      await shared.deleteSharedShelf(owner, id);
      const left = await fx.db
        .select()
        .from(fx.schema.movies)
        .where(eq(fx.schema.movies.addedBy, bea));
      assert.deepEqual(
        left.map((m) => m.id),
        [mine.id],
      );
      assert.equal((await shared.listSharedShelves(bea)).shelves.length, 0);
    });
  });

  describe("items", () => {
    it("take the shelf's type, and movies are unique on each shelf", async () => {
      const { id } = await make();
      const added = await shared.addSharedItem(owner, id, {
        title: "Heat",
        status: "to_try",
        metadata: { tmdbId: "949" },
      });
      assert.equal(added.type, "movie");
      await refused(409, () =>
        shared.addSharedItem(owner, id, { title: "heat", status: "to_try" }),
      );
      const dupes = await shared.findSharedDuplicates(owner, id, {
        title: "Something",
        tmdbId: "949",
      });
      assert.deepEqual(
        dupes.map((d) => d.id),
        [added.id],
      );
      await write.addShelfItem(owner, { type: "movie", title: "Heat", status: "to_try" });
    });

    it("say which shelf they're on, and who added them", async () => {
      const { getShelfItem } = await import("@/server/services/shelves");
      const { id, code } = await invited();
      await shared.joinSharedShelf(bea, { code });
      const added = await shared.addSharedItem(bea, id, { title: "Heat", status: "to_try" });
      const get = async (u) => (await getShelfItem(u, { type: "movie", id: added.id })).shelf;
      assert.deepEqual(await get(owner), {
        id,
        name: "Movie night",
        role: "owner",
        addedBy: { name: "Bea", isYou: false },
      });
      assert.deepEqual(await get(bea), {
        id,
        name: "Movie night",
        role: "editor",
        addedBy: { name: "Bea", isYou: true },
      });
      const mine = await write.addShelfItem(owner, {
        type: "movie",
        title: "Mine",
        status: "to_try",
      });
      assert.equal((await getShelfItem(owner, { type: "movie", id: mine.id })).shelf, null);
    });
  });

  describe("activity", () => {
    const feed = async (id, u = owner) =>
      (await shared.listShelfActivity(u, id, { limit: 30, offset: 0 })).map((a) => [
        a.actor?.name ?? null,
        a.action,
        a.itemTitle,
        a.detail,
      ]);

    it("says who did what, newest first", async () => {
      const { id, code } = await invited("tv");
      await shared.joinSharedShelf(bea, { code });
      const show = await shared.addSharedItem(bea, id, {
        title: "Severance",
        status: "to_try",
        metadata: { tmdbId: TMDB_SHOW },
      });
      await episodes.toggleEpisode(owner, { itemId: show.id, season: 1, number: 2, watched: true });
      await episodes.toggleEpisode(owner, { itemId: show.id, season: 1, number: 2, watched: true });
      await episodes.setSeasonWatched(bea, {
        itemId: show.id,
        season: 1,
        numbers: [1, 2],
        watched: false,
      });
      await write.deleteShelfItem(owner, { type: "tv", id: show.id });
      assert.deepEqual(await feed(id), [
        ["Olive", "removed", "Severance", null],
        ["Bea", "unwatched", "Severance", "Season 1"],
        ["Olive", "watched", "Severance", "S1E2"],
        ["Bea", "added", "Severance", null],
        ["Bea", "joined", null, null],
        ["Olive", "created", null, null],
      ]);
    });

    it("folds a run of page updates into the latest", async () => {
      const { id } = await make("book", "Book club");
      const book = await shared.addSharedItem(owner, id, { title: "Dune", status: "to_try" });
      for (const percent of [10, 20, 35])
        await write.setBookProgress(owner, book.id, { mode: "percent", percent });
      assert.deepEqual((await feed(id)).slice(0, 2), [
        ["Olive", "progress", "Dune", "35%"],
        ["Olive", "added", "Dune", null],
      ]);
    });

    it("names who left or was removed", async () => {
      const { id, code } = await invited();
      await shared.joinSharedShelf(bea, { code });
      await shared.joinSharedShelf(cal, { code });
      await shared.leaveSharedShelf(bea, id);
      await shared.removeMember(owner, { id, memberId: await fx.memberId(id, cal) });
      assert.deepEqual((await feed(id)).slice(0, 2), [
        ["Olive", "member_removed", null, "Cal"],
        ["Bea", "left", null, null],
      ]);
    });

    it("isn't written for episode ticks on a personal shelf", async () => {
      const show = await write.addShelfItem(owner, { type: "tv", title: "Solo", status: "to_try" });
      await episodes.toggleEpisode(owner, { itemId: show.id, season: 1, number: 1, watched: true });
      assert.deepEqual(await fx.actions(show.listId), ["added"]);
    });
  });
});
