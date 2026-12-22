/**
 * Who can read and change what on a shared shelf. Every service that takes a
 * shelf item or a shelf id is listed once in `ITEM_PATHS` / `SHELF_PATHS`, and
 * each kind of person is run through all of them.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { compassFixtures } from "../support/compass.mjs";
import { closeDb, skipWithoutDb } from "../support/db.mjs";
import { fakeRedis } from "../support/redis.mjs";
import { refused, sharingFixtures, stubTmdb, TMDB_SHOW } from "../support/sharing.mjs";

const BOOK_EDIT = { title: "Edited", author: null, publishYear: null, overview: null };
const PLACE_EDIT = { title: "Edited", notes: null, link: null, imageUrl: null };

describe("shared shelf access", { skip: skipWithoutDb }, () => {
  let fx, svc, restore;
  let owner, editor, stranger;
  /** One shared shelf per type, each holding one item. */
  let shelf, item;

  /** Every service call that starts from an item: [name, type, call]. */
  const ITEM_PATHS = [
    ["get movie", "movie", (u, id) => svc.read.getShelfItem(u, { type: "movie", id })],
    ["get series", "tv", (u, id) => svc.read.getShelfItem(u, { type: "tv", id })],
    ["get book", "book", (u, id) => svc.read.getShelfItem(u, { type: "book", id })],
    ["get wish", "wishlist", (u, id) => svc.read.getShelfItem(u, { type: "wishlist", id })],
    ["get place", "place", (u, id) => svc.read.getShelfItem(u, { type: "place", id })],
    [
      "get restaurant",
      "restaurant",
      (u, id) => svc.read.getShelfItem(u, { type: "restaurant", id }),
    ],
    ["seasons", "tv", (u, id) => svc.episodes.getShowSeasons(u, id)],
    ["episodes", "tv", (u, id) => svc.episodes.getSeasonEpisodes(u, { itemId: id, season: 1 })],
    [
      "set status",
      "movie",
      (u, id) => svc.write.setShelfItemStatus(u, { type: "movie", id, status: "done" }),
    ],
    [
      "edit book",
      "book",
      (u, id) => svc.write.updateBook(u, { type: "book", id }, { ...BOOK_EDIT, pageCount: 200 }),
    ],
    [
      "book progress",
      "book",
      (u, id) => svc.write.setBookProgress(u, id, { mode: "percent", percent: 40 }),
    ],
    ["book pages", "book", (u, id) => svc.lookup.fillBookPageCount(u, id)],
    ["book synopsis", "book", (u, id) => svc.lookup.fillBookOverview(u, id)],
    ["edit place", "place", (u, id) => svc.write.updatePlace(u, { type: "place", id }, PLACE_EDIT)],
    [
      "edit restaurant",
      "restaurant",
      (u, id) => svc.write.updatePlace(u, { type: "restaurant", id }, PLACE_EDIT),
    ],
    [
      "tick episode",
      "tv",
      (u, id) => svc.episodes.toggleEpisode(u, { itemId: id, season: 1, number: 1, watched: true }),
    ],
    [
      "tick season",
      "tv",
      (u, id) =>
        svc.episodes.setSeasonWatched(u, { itemId: id, season: 1, numbers: [1, 2], watched: true }),
    ],
    ["tick series", "tv", (u, id) => svc.episodes.setShowWatched(u, { itemId: id, watched: true })],
  ];
  /** Every call any member may make that starts from a shelf id. */
  const MEMBER_PATHS = [
    ["get shelf", (u, id) => svc.shared.getSharedShelf(u, id)],
    ["list items", (u, id) => svc.shared.listSharedItems(u, id, { q: "", limit: 60, offset: 0 })],
    ["duplicates", (u, id) => svc.shared.findSharedDuplicates(u, id, { title: "Heat" })],
    ["activity", (u, id) => svc.shared.listShelfActivity(u, id, { limit: 30, offset: 0 })],
    [
      "add item",
      (u, id) =>
        svc.shared.addSharedItem(u, id, { title: `New ${Math.random()}`, status: "to_try" }),
    ],
  ];
  /** Every call only the owner may make. */
  const OWNER_PATHS = [
    ["rename", (u, id) => svc.shared.renameSharedShelf(u, id, { name: "Renamed" })],
    ["make a code", (u, id) => svc.shared.rotateJoinCode(u, id)],
    [
      "remove member",
      async (u, id) => svc.shared.removeMember(u, { id, memberId: await fx.memberId(id, editor) }),
    ],
    ["revoke code", (u, id) => svc.shared.revokeJoinCode(u, id)],
    ["delete shelf", (u, id) => svc.shared.deleteSharedShelf(u, id)],
  ];

  before(async () => {
    restore = stubTmdb();
    svc = {
      read: await import("@/server/services/shelves"),
      write: await import("@/server/services/shelves-write"),
      episodes: await import("@/server/services/episodes"),
      lookup: await import("@/server/services/lookup"),
      links: await import("@/server/services/reading-links"),
      review: await import("@/server/services/compass-review"),
      // Imported late so a missing module fails its own tests, not all of them.
      get shared() {
        return shared;
      },
    };
    fx = await sharingFixtures();
  });
  let shared;
  before(async () => {
    shared = await import("@/server/services/shared-shelves").catch(() => null);
  });
  beforeEach(async () => {
    await fx.cleanup();
    owner = await fx.person("Olive Owner", { sharing: true });
    editor = await fx.person("Ed Editor");
    stranger = await fx.person("Sam Stranger", { sharing: true });
    shelf = {};
    item = {};
    for (const type of ["movie", "tv", "book", "wishlist", "place", "restaurant"]) {
      shelf[type] = await fx.shelf(owner, type, [editor]);
      item[type] = await fx.item(shelf[type], type, owner, "Heat", {
        notes: "ours",
        ...(type === "tv" ? { tmdbId: Number(TMDB_SHOW) } : {}),
      });
    }
  });
  after(async () => {
    restore?.();
    await fx?.cleanup();
    await closeDb();
  });

  const statusOf = async (type) =>
    (await svc.read.getShelfItem(owner, { type, id: item[type] })).item.status;

  /** `who` gets 404 from every path, and nothing on the shelf has moved. */
  async function shutOut(who, label) {
    for (const [name, type, call] of ITEM_PATHS)
      await refused(404, () => call(who, item[type]), `${label}: ${name}`);
    for (const [name, call] of [...MEMBER_PATHS, ...OWNER_PATHS])
      await refused(404, () => call(who, shelf.movie), `${label}: ${name}`);
    await refused(404, () => svc.shared.leaveSharedShelf(who, shelf.movie), `${label}: leave`);
    // Deleting something that isn't yours has always been a quiet no-op.
    for (const type of Object.keys(item))
      assert.deepEqual(await svc.write.deleteShelfItem(who, { type, id: item[type] }), {
        deleted: false,
      });
    for (const type of ["movie", "tv", "book"]) assert.equal(await statusOf(type), "to_try");
    assert.equal((await svc.shared.listSharedShelves(who)).shelves.length, 0);
  }

  it("someone who isn't a member can't see or change anything", async () => {
    await shutOut(stranger, "stranger");
  });

  it("an editor can do everything to items", async () => {
    for (const [name, type, call] of ITEM_PATHS)
      await assert.doesNotReject(() => call(editor, item[type]), `editor: ${name}`);
    for (const [name, call] of MEMBER_PATHS)
      await assert.doesNotReject(() => call(editor, shelf.movie), `editor: ${name}`);
    for (const type of Object.keys(item))
      assert.deepEqual(await svc.write.deleteShelfItem(editor, { type, id: item[type] }), {
        deleted: true,
      });
  });

  it("an editor can't manage the shelf", async () => {
    for (const [name, call] of OWNER_PATHS)
      await refused(403, () => call(editor, shelf.movie), `editor: ${name}`);
    assert.ok(await fx.memberId(shelf.movie, editor));
    assert.equal(await fx.code(shelf.movie), null);
  });

  it("the owner can do everything except leave", async () => {
    for (const [name, type, call] of ITEM_PATHS)
      await assert.doesNotReject(() => call(owner, item[type]), `owner: ${name}`);
    await refused(400, () => svc.shared.leaveSharedShelf(owner, shelf.movie), "owner leaves");
    const self = await fx.memberId(shelf.movie, owner);
    await refused(
      400,
      () => svc.shared.removeMember(owner, { id: shelf.movie, memberId: self }),
      "owner removes themselves",
    );
    for (const [name, call] of [...MEMBER_PATHS, ...OWNER_PATHS])
      await assert.doesNotReject(() => call(owner, shelf.movie), `owner: ${name}`);
  });

  it("a removed member loses everything at once", async () => {
    const { setCacheClientForTests } = await import("@/lib/cache.server");
    const redis = fakeRedis();
    setCacheClientForTests(redis);
    try {
      // Read everything first, so anything wrongly cached would still be served.
      for (const [name, type, call] of ITEM_PATHS)
        if (/^(get|seasons|episodes)/.test(name)) await call(editor, item[type]);
      assert.deepEqual(
        [...redis.kv.keys()].filter((k) => k.includes(editor)),
        [],
        "nothing about a shared shelf is cached",
      );
      for (const id of Object.values(shelf)) {
        const memberId = await fx.memberId(id, editor);
        await svc.shared.removeMember(owner, { id, memberId });
      }
      await shutOut(editor, "removed");
    } finally {
      setCacheClientForTests(undefined);
    }
  });

  it("someone who leaves loses everything, and what they added stays", async () => {
    const mine = await fx.item(shelf.movie, "movie", editor, "Ran");
    for (const id of Object.values(shelf)) await svc.shared.leaveSharedShelf(editor, id);
    await shutOut(editor, "left");
    const detail = await svc.read.getShelfItem(owner, { type: "movie", id: mine });
    assert.equal(detail.item.title, "Ran");
  });

  it("a member's deleted account leaves their items on the shelf", async () => {
    const mine = await fx.item(shelf.movie, "movie", editor, "Ran");
    await fx.deletePerson(editor);
    const detail = await svc.read.getShelfItem(owner, { type: "movie", id: mine });
    assert.equal(detail.item.title, "Ran");
    assert.equal(detail.shelf.addedBy, null);
  });

  describe("the owner's sharing flag", () => {
    it("off hides the shelf from editors, and on brings it back", async () => {
      await fx.flag(owner, false);
      await shutOut(editor, "flag off");
      await fx.flag(owner, true);
      await svc.shared.getSharedShelf(editor, shelf.movie);
      assert.equal((await svc.shared.listSharedShelves(editor)).shelves.length, 6);
    });

    it("off still lets the owner see, edit and delete, but not invite or make shelves", async () => {
      await fx.flag(owner, false);
      for (const [name, type, call] of ITEM_PATHS)
        await assert.doesNotReject(() => call(owner, item[type]), `owner: ${name}`);
      for (const [, call] of MEMBER_PATHS) await call(owner, shelf.movie);
      await refused(403, () => svc.shared.rotateJoinCode(owner, shelf.movie), "code");
      await refused(
        403,
        () => svc.shared.createSharedShelf(owner, { name: "Another", type: "movie" }),
        "create",
      );
      await svc.shared.deleteSharedShelf(owner, shelf.movie);
    });

    it("doesn't matter for the person invited", async () => {
      await fx.flag(editor, false);
      await svc.shared.getSharedShelf(editor, shelf.movie);
      assert.equal((await svc.shared.listSharedShelves(editor)).canCreate, false);
    });
  });

  describe("mixed-up ids", () => {
    it("an item is looked up only in its own type", async () => {
      await refused(
        404,
        () => svc.read.getShelfItem(editor, { type: "book", id: item.movie }),
        "type",
      );
    });

    it("a member of one shelf reaches nothing on another", async () => {
      const other = await fx.shelf(owner, "movie", [stranger]);
      const theirs = await fx.item(other, "movie", owner, "Secret");
      await refused(
        404,
        () => svc.read.getShelfItem(editor, { type: "movie", id: theirs }),
        "item",
      );
      await refused(404, () => svc.shared.getSharedShelf(editor, other), "shelf");
    });

    it("a member id from another shelf removes no one", async () => {
      const other = await fx.shelf(owner, "movie", [stranger]);
      const memberId = await fx.memberId(other, stranger);
      await refused(
        404,
        () => svc.shared.removeMember(owner, { id: shelf.movie, memberId }),
        "member",
      );
      assert.ok(await fx.memberId(other, stranger));
    });

    it("an ordinary shelf can't be reached as a shared one, by its owner or an old member", async () => {
      const { listId } = await svc.write.addShelfItem(owner, {
        type: "movie",
        title: "Mine",
        status: "to_try",
      });
      // The older app's import brought memberships over; they give no access here.
      await fx.member(listId, editor);
      for (const [name, call] of [...MEMBER_PATHS, ...OWNER_PATHS]) {
        await refused(404, () => call(owner, listId), `default as shared: ${name}`);
        await refused(404, () => call(editor, listId), `old member: ${name}`);
      }
      const [show] = [await fx.item(listId, "tv", owner, "Old show")];
      await refused(
        404,
        () => svc.episodes.toggleEpisode(editor, { itemId: show, season: 1, number: 1 }),
        "tick",
      );
    });
  });

  describe("what a member can learn about the others", () => {
    it("never includes an email, account id or picture", async () => {
      const mail = await fx.person("someone@private.test");
      await fx.member(shelf.movie, mail);
      await fx.item(shelf.movie, "movie", mail, "Theirs");
      await svc.write.setShelfItemStatus(mail, { type: "movie", id: item.movie, status: "done" });
      const seen = JSON.stringify([
        await svc.shared.getSharedShelf(editor, shelf.movie),
        await svc.shared.listSharedShelves(editor),
        await svc.shared.listSharedItems(editor, shelf.movie, { q: "", limit: 60, offset: 0 }),
        await svc.shared.listShelfActivity(editor, shelf.movie, { limit: 30, offset: 0 }),
        await svc.read.getShelfItem(editor, { type: "movie", id: item.movie }),
        await svc.shared.addSharedItem(editor, shelf.movie, { title: "Alien", status: "to_try" }),
      ]);
      assert.doesNotMatch(seen, /@|private\.test|example\.test/);
      for (const id of [owner, editor, mail, stranger]) assert.ok(!seen.includes(id), "account id");
      assert.match(seen, /A member/);
      assert.match(seen, /Olive Owner/);
    });

    it("an editor isn't given the join code", async () => {
      const { code } = await svc.shared.rotateJoinCode(owner, shelf.movie);
      const seen = JSON.stringify([
        await svc.shared.getSharedShelf(editor, shelf.movie),
        await svc.shared.listSharedShelves(editor),
      ]);
      assert.ok(!seen.includes(code));
      assert.equal((await svc.shared.getSharedShelf(owner, shelf.movie)).code, code);
    });
  });

  describe("personal shelves", () => {
    it("don't show shared items, or count or import into them", async () => {
      for (const u of [owner, editor]) {
        assert.deepEqual(
          await svc.read.listShelfItems(u, { type: "movie", q: "", limit: 60, offset: 0 }),
          [],
        );
        assert.equal((await svc.read.getShelfCounts(u)).movie, 0);
        // The same title is free on their own shelf.
        assert.deepEqual(
          await svc.write.findShelfDuplicates(u, { type: "movie", title: "Heat" }),
          [],
        );
      }
      const r = await svc.write.importBooks(owner, {
        source: "goodreads",
        books: [{ title: "Heat", status: "to_try" }],
      });
      assert.deepEqual(r, { imported: 1, skipped: 0 });
      const onShelf = await svc.shared.listSharedItems(owner, shelf.book, {
        q: "",
        limit: 60,
        offset: 0,
      });
      assert.equal(onShelf.length, 1);
    });

    it("stay out of the weekly review", async () => {
      await svc.write.setShelfItemStatus(owner, {
        type: "book",
        id: item.book,
        status: "abandoned",
      });
      await svc.episodes.toggleEpisode(owner, { itemId: item.tv, season: 1, number: 1 });
      const pack = await svc.review.getReviewPack(owner);
      assert.deepEqual([pack.paused, pack.seasons], [[], []]);
    });
  });

  describe("Compass", () => {
    it("refuses to link a shared item, even for the owner", async () => {
      for (const u of [owner, editor]) {
        const cfx = await compassFixtures(u);
        const habit = await cfx.habit();
        for (const type of ["movie", "tv", "book"])
          await refused(404, () => cfx.link(type, item[type], "habit", habit), `${type} link`);
      }
    });

    it("no one's action touches anyone's habits, even through a link that shouldn't exist", async () => {
      const { entityLinks, compassLogContributions: made, compassMilestones } = fx.schema;
      const people = [];
      for (const u of [owner, editor]) {
        const cfx = await compassFixtures(u);
        const habit = await cfx.habit();
        const milestone = await cfx.milestone();
        for (const type of ["movie", "tv", "book"]) {
          for (const [targetType, targetId] of [
            ["habit", habit],
            ["milestone", milestone.id],
          ]) {
            await fx.db.insert(entityLinks).values({
              id: `l_${u}_${type}_${targetType}`,
              userId: u,
              sourceType: type,
              sourceId: item[type],
              targetType,
              targetId,
              mode: "auto",
            });
          }
        }
        people.push({ u, milestone });
      }
      for (const actor of [owner, editor]) {
        const results = [
          await svc.write.setShelfItemStatus(actor, {
            type: "movie",
            id: item.movie,
            status: "done",
          }),
          await svc.write.setBookProgress(actor, item.book, { mode: "percent", percent: 100 }),
          await svc.episodes.setShowWatched(actor, { itemId: item.tv, watched: true }),
          await svc.episodes.toggleEpisode(actor, { itemId: item.tv, season: 1, number: 1 }),
          await svc.episodes.setSeasonWatched(actor, {
            itemId: item.tv,
            season: 1,
            numbers: [1],
            watched: true,
          }),
          await svc.write.setShelfItemStatus(actor, {
            type: "movie",
            id: item.movie,
            status: "to_try",
          }),
        ];
        for (const r of results)
          assert.deepEqual(r.links ?? { applied: [], suggestions: [] }, {
            applied: [],
            suggestions: [],
          });
      }
      for (const { u, milestone } of people) {
        assert.equal((await fx.db.select().from(made).where(eq(made.userId, u))).length, 0);
        const [m] = await fx.db
          .select()
          .from(compassMilestones)
          .where(eq(compassMilestones.id, milestone.id));
        assert.equal(m.doneAt, null);
      }
    });
  });

  describe("two people ticking at once", () => {
    it("the same episode stays ticked", async () => {
      const tick = (u) =>
        svc.episodes.toggleEpisode(u, { itemId: item.tv, season: 1, number: 1, watched: true });
      const both = await Promise.all([tick(owner), tick(editor)]);
      assert.deepEqual(
        both.map((r) => r.watched),
        [true, true],
      );
      const eps = await svc.episodes.getSeasonEpisodes(owner, { itemId: item.tv, season: 1 });
      assert.deepEqual(
        eps.map((e) => e.watched),
        [true, false],
      );
      // One tick, one line in the feed.
      assert.equal((await fx.actions(shelf.tv)).filter((a) => a === "watched").length, 1);
    });

    it("different episodes are all counted", async () => {
      await Promise.all(
        [
          [owner, 1, 1],
          [editor, 1, 2],
          [owner, 2, 1],
          [editor, 2, 2],
        ].map(([u, season, number]) =>
          svc.episodes.toggleEpisode(u, { itemId: item.tv, season, number, watched: true }),
        ),
      );
      const { item: show } = await svc.read.getShelfItem(owner, { type: "tv", id: item.tv });
      assert.equal(show.episodesWatched, 4);
    });

    it("without `watched`, an older app still toggles", async () => {
      const data = { itemId: item.tv, season: 1, number: 1 };
      assert.equal((await svc.episodes.toggleEpisode(owner, data)).watched, true);
      assert.equal((await svc.episodes.toggleEpisode(owner, data)).watched, false);
    });
  });
});
