/** Shared shelves when people act at once, or from a page that is out of date. */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { closeDb, skipWithoutDb } from "../support/db.mjs";
import { refused, sharingFixtures, stubTmdb, TMDB_SHOW } from "../support/sharing.mjs";

const PAIRS = 40;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** A result or an HTTP status, so a race can be compared either way. */
const outcome = (promise) =>
  promise.then(
    () => "ok",
    (err) => err.status ?? `error: ${err.cause?.code ?? err.message}`,
  );
const tally = (xs) => xs.reduce((n, x) => ({ ...n, [x]: (n[x] ?? 0) + 1 }), {});

describe("shared shelves under contention", { skip: skipWithoutDb }, () => {
  let fx, shared, write, episodes, read, restore;
  let owner, bea;

  before(async () => {
    restore = stubTmdb();
    fx = await sharingFixtures();
    shared = await import("@/server/services/shared-shelves");
    write = await import("@/server/services/shelves-write");
    episodes = await import("@/server/services/episodes");
    read = await import("@/server/services/shelves");
  });
  beforeEach(async () => {
    await fx.cleanup();
    owner = await fx.person("Olive", { sharing: true });
    bea = await fx.person("Bea");
  });
  after(async () => {
    restore?.();
    await fx?.cleanup();
    await closeDb();
  });

  const itemOf = async (type, id) => (await read.getShelfItem(owner, { type, id })).item;

  describe("editing the same thing from two open dialogs", () => {
    it("keeps the other person's changes to a restaurant", async () => {
      const list = await fx.shelf(owner, "restaurant", [bea]);
      const id = await fx.item(list, "restaurant", owner, "Koya", {
        notes: "old note",
        address: "old address",
        link: "https://koya.example/",
        imageUrl: "https://koya.example/a.jpg",
      });
      const target = { type: "restaurant", id };
      await write.updatePlace(bea, target, {
        notes: "Ask for the counter",
        address: "50 Frith St",
      });
      await write.updatePlace(owner, target, { cuisine: "Udon" });
      const it = await itemOf("restaurant", id);
      assert.deepEqual(
        [it.title, it.notes, it.address, it.cuisine, it.link, it.imageUrl],
        [
          "Koya",
          "Ask for the counter",
          "50 Frith St",
          "Udon",
          "https://koya.example/",
          "https://koya.example/a.jpg",
        ],
      );
    });

    it("keeps the other person's changes to a book", async () => {
      const list = await fx.shelf(owner, "book", [bea]);
      const id = await fx.item(list, "book", owner, "Dune", { pageCount: 600, currentPage: 50 });
      const target = { type: "book", id };
      await write.updateBook(bea, target, { overview: "Sand.", author: "Frank Herbert" });
      await write.updateBook(owner, target, { publishYear: 1965 });
      const it = await itemOf("book", id);
      assert.deepEqual(
        [it.title, it.overview, it.author, it.publishYear, it.pageCount, it.currentPage],
        ["Dune", "Sand.", "Frank Herbert", 1965, 600, 50],
      );
    });

    it("an empty value still clears a field", async () => {
      const list = await fx.shelf(owner, "restaurant", [bea]);
      const id = await fx.item(list, "restaurant", owner, "Koya", {
        notes: "n",
        link: "https://koya.example/",
        address: "a",
        cuisine: "Udon",
      });
      await write.updatePlace(
        owner,
        { type: "restaurant", id },
        { notes: null, link: "", address: "" },
      );
      const it = await itemOf("restaurant", id);
      assert.deepEqual([it.notes, it.link, it.address, it.cuisine], [null, null, null, "Udon"]);
      const books = await fx.shelf(owner, "book");
      const book = await fx.item(books, "book", owner, "Dune", { author: "x", pageCount: 9 });
      await write.updateBook(owner, { type: "book", id: book }, { author: null, pageCount: null });
      const b = await itemOf("book", book);
      assert.deepEqual([b.title, b.author, b.pageCount], ["Dune", null, null]);
    });

    it("the route's body takes one field, and refuses none or another type's", async () => {
      const { shelfPatchBody } = await import("@/lib/api/schemas/shelves");
      assert.deepEqual(shelfPatchBody.parse({ cuisine: "Udon" }), { cuisine: "Udon" });
      assert.deepEqual(shelfPatchBody.parse({ author: null }), { author: null });
      assert.equal(shelfPatchBody.safeParse({}).success, false);
      assert.equal(shelfPatchBody.safeParse({ status: "nonsense" }).success, false);
      assert.equal(shelfPatchBody.safeParse({ title: " " }).success, false);
      const list = await fx.shelf(owner, "book");
      const id = await fx.item(list, "book", owner, "Dune");
      await refused(400, () => write.updateBook(owner, { type: "book", id }, { cuisine: "Udon" }));
    });

    it("saving a page doesn't put back an old page count", async () => {
      const list = await fx.shelf(owner, "book", [bea]);
      const id = await fx.item(list, "book", owner, "Dune", { pageCount: 300 });
      await write.updateBook(bea, { type: "book", id }, { pageCount: 400 });
      const saved = await write.setBookProgress(owner, id, { mode: "pages", currentPage: 100 });
      assert.deepEqual([saved.status, saved.percent], ["in_progress", 25]);
      assert.equal((await itemOf("book", id)).pageCount, 400);
      await refused(400, () =>
        write.setBookProgress(owner, id, { mode: "pages", currentPage: 401 }),
      );
      // An app from before still sends both.
      await write.setBookProgress(owner, id, { mode: "pages", currentPage: 50, pageCount: 500 });
      assert.equal((await itemOf("book", id)).pageCount, 500);
    });

    it("a status waits for a page being saved, and sees what it did", async () => {
      const list = await fx.shelf(owner, "book", [bea]);
      const id = await fx.item(list, "book", owner, "Dune", { pageCount: 100 });
      const { books } = fx.schema;
      let status;
      await fx.db.transaction(async (tx) => {
        await tx
          .update(books)
          .set({ status: "done", currentPage: 100, progressPercent: 100 })
          .where(eq(books.id, id));
        status = write.setShelfItemStatus(bea, { type: "book", id, status: "to_try" });
        await pause(150);
      });
      await status;
      const b = await itemOf("book", id);
      assert.deepEqual([b.status, b.progressPercent], ["to_try", 0]);
    });

    it("a page waits for a page count being saved, and is worked out from it", async () => {
      const list = await fx.shelf(owner, "book", [bea]);
      const id = await fx.item(list, "book", owner, "Dune", { pageCount: 300 });
      const { books } = fx.schema;
      let saved;
      await fx.db.transaction(async (tx) => {
        await tx.update(books).set({ pageCount: 400 }).where(eq(books.id, id));
        saved = write.setBookProgress(bea, id, { mode: "pages", currentPage: 100 });
        await pause(150);
      });
      assert.equal((await saved).percent, 25);
    });

    it("marking read while someone saves a page leaves one or the other, not a mix", async () => {
      const list = await fx.shelf(owner, "book", [bea]);
      const mixed = [];
      for (let i = 0; i < PAIRS; i++) {
        const id = await fx.item(list, "book", owner, `Dune ${i}`, { pageCount: 100 });
        await Promise.all([
          write.setShelfItemStatus(owner, { type: "book", id, status: "done" }),
          write.setBookProgress(bea, id, { mode: "pages", currentPage: 10 }),
        ]);
        const b = await itemOf("book", id);
        const state = `${b.status}/${b.currentPage}/${b.progressPercent}/${b.completedAt !== null}`;
        if (!["done/100/100/true", "in_progress/10/10/false"].includes(state)) mixed.push(state);
      }
      assert.deepEqual(mixed, []);
    });
  });

  describe("removing someone as they leave", () => {
    const CODE = "ABCDEFGHJKMNPQRS";

    it("never fails the owner, and always replaces the code", async (t) => {
      const seen = [];
      for (let i = 0; i < PAIRS; i++) {
        const id = await fx.shelf(owner, "movie", [bea], { joinCode: CODE });
        const memberId = await fx.memberId(id, bea);
        const [removed, left] = await Promise.all([
          outcome(shared.removeMember(owner, { id, memberId })),
          // Leaving after being removed is a plain "not found".
          // A few milliseconds apart, so that each of them is sometimes first.
          pause(i % 8).then(() => outcome(shared.leaveSharedShelf(bea, id))),
        ]);
        const code = await fx.code(id);
        assert.equal(await fx.memberId(id, bea), null);
        seen.push(`remove ${removed}, leave ${left}, code ${code === CODE ? "kept" : "replaced"}`);
        await shared.deleteSharedShelf(owner, id);
      }
      t.diagnostic(JSON.stringify(tally(seen)));
      const bad = seen.filter((s) => !/^remove ok, leave (ok|404), code replaced$/.test(s));
      assert.deepEqual(bad, []);
    });

    it("leaving waits for a change to the shelf's people that is under way", async () => {
      const id = await fx.shelf(owner, "movie", [bea], { joinCode: CODE });
      const { lists, listMembers } = fx.schema;
      let leaving;
      await fx.db.transaction(async (tx) => {
        await tx.select().from(lists).where(eq(lists.id, id)).for("no key update");
        leaving = shared.leaveSharedShelf(bea, id);
        await pause(150);
        const people = await tx.select().from(listMembers).where(eq(listMembers.listId, id));
        assert.equal(people.length, 2);
      });
      await leaving;
      assert.equal(await fx.memberId(id, bea), null);
    });

    it("still replaces a working code when they had already left", async () => {
      const id = await fx.shelf(owner, "movie", [bea], { joinCode: CODE });
      const memberId = await fx.memberId(id, bea);
      await shared.leaveSharedShelf(bea, id);
      assert.deepEqual(await shared.removeMember(owner, { id, memberId }), {
        removed: false,
        codeReplaced: true,
      });
      assert.notEqual(await fx.code(id), CODE);
      assert.deepEqual(await fx.actions(id), ["left"]);
    });

    it("makes no code when there was none", async () => {
      const id = await fx.shelf(owner, "movie", [bea]);
      const memberId = await fx.memberId(id, bea);
      await shared.leaveSharedShelf(bea, id);
      assert.deepEqual(await shared.removeMember(owner, { id, memberId }), {
        removed: false,
        codeReplaced: false,
      });
      assert.equal(await fx.code(id), null);
    });
  });

  describe("ticking episodes", () => {
    const series = async (values = {}) => {
      const list = await fx.shelf(owner, "tv", [bea]);
      const id = await fx.item(list, "tv", owner, "Severance", {
        tmdbId: Number(TMDB_SHOW),
        totalEpisodes: 4,
        ...values,
      });
      return { list, id };
    };
    const tick = (id, number) => ({
      id: crypto.randomUUID(),
      itemId: id,
      season: 1,
      number,
      watchedAt: new Date(),
    });

    it("counts a tick that commits while another is under way", async () => {
      const { id } = await series();
      const { tvShows, watchedEpisodes } = fx.schema;
      let other;
      await fx.db.transaction(async (tx) => {
        await tx.insert(watchedEpisodes).values(tick(id, 1));
        await tx.update(tvShows).set({ episodesWatched: 1 }).where(eq(tvShows.id, id));
        other = episodes.toggleEpisode(bea, { itemId: id, season: 1, number: 2, watched: true });
        await pause(150);
      });
      await other;
      assert.equal((await itemOf("tv", id)).episodesWatched, 2);
    });

    it("'mark all watched' waits for a clear under way, then really marks all", async () => {
      const { id } = await series();
      const { tvShows, watchedEpisodes } = fx.schema;
      let mark;
      await fx.db.transaction(async (tx) => {
        await tx.update(tvShows).set({ episodesWatched: 0 }).where(eq(tvShows.id, id));
        mark = episodes.setShowWatched(bea, { itemId: id, watched: true });
        await pause(200);
        await tx.delete(watchedEpisodes).where(eq(watchedEpisodes.itemId, id));
      });
      await mark;
      const show = await itemOf("tv", id);
      assert.deepEqual([show.status, show.episodesWatched], ["done", 4]);
    });

    it("'mark all watched' against 'clear' ends as one or the other", async (t) => {
      const { id } = await series();
      const { watchedEpisodes } = fx.schema;
      const seen = [];
      for (let i = 0; i < PAIRS; i++) {
        await Promise.all([
          episodes.setShowWatched(owner, { itemId: id, watched: true }),
          episodes.setShowWatched(bea, { itemId: id, watched: false }),
        ]);
        const show = await itemOf("tv", id);
        const ticks = await fx.db
          .select()
          .from(watchedEpisodes)
          .where(eq(watchedEpisodes.itemId, id));
        seen.push(`${show.status} ${show.episodesWatched}/${ticks.length}`);
      }
      t.diagnostic(JSON.stringify(tally(seen)));
      assert.deepEqual(
        seen.filter((s) => s !== "done 4/4" && s !== "to_try 0/0"),
        [],
      );
    });

    it("is a 404 when the series is deleted at the same moment", async () => {
      const { id } = await series();
      const { tvShows } = fx.schema;
      let ticking;
      await fx.db.transaction(async (tx) => {
        await tx.delete(tvShows).where(eq(tvShows.id, id));
        ticking = outcome(
          episodes.toggleEpisode(bea, { itemId: id, season: 1, number: 1, watched: true }),
        );
        await pause(150);
      });
      assert.equal(await ticking, 404);
    });
  });

  it("adding is a 404 when the shelf is deleted at the same moment", async () => {
    const id = await fx.shelf(owner, "movie", [bea]);
    const { lists } = fx.schema;
    let adding;
    await fx.db.transaction(async (tx) => {
      await tx.delete(lists).where(eq(lists.id, id));
      adding = outcome(shared.addSharedItem(bea, id, { title: "Heat", status: "to_try" }));
      await pause(150);
    });
    assert.equal(await adding, 404);
  });

  it("removing an item waits for a shelf being deleted before touching the item", async () => {
    const id = await fx.shelf(owner, "movie", [bea]);
    const item = await fx.item(id, "movie", owner, "Heat");
    const { lists, movies } = fx.schema;
    let removing;
    // What deleting a shelf does: its own row, then the items on it.
    await fx.db.transaction(async (tx) => {
      await tx.select().from(lists).where(eq(lists.id, id)).for("update");
      removing = outcome(write.deleteShelfItem(bea, { type: "movie", id: item }));
      await pause(150);
      await tx.select().from(movies).where(eq(movies.id, item)).for("update");
    });
    assert.equal(await removing, "ok");
  });

  it("removing an item as the shelf is deleted never fails with an error", async (t) => {
    const seen = [];
    for (let i = 0; i < PAIRS; i++) {
      const id = await fx.shelf(owner, "movie", [bea]);
      const item = await fx.item(id, "movie", owner, "Heat");
      const [deleted, removed] = await Promise.all([
        outcome(shared.deleteSharedShelf(owner, id)),
        outcome(write.deleteShelfItem(bea, { type: "movie", id: item })),
      ]);
      seen.push(`shelf ${deleted}, item ${removed}`);
    }
    t.diagnostic(JSON.stringify(tally(seen)));
    assert.deepEqual(
      seen.filter((s) => !/^shelf ok, item (ok|404)$/.test(s)),
      [],
    );
  });
});
