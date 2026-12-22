/**
 * Books and saved-post folders feeding Compass, end to end through the
 * services: what is counted, what is only offered, and what is left alone.
 */
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import { compassFixtures } from "../support/compass.mjs";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

const NONE = { applied: [], suggestions: [] };

describe("reading links", { skip: skipWithoutDb }, () => {
  let user;
  let fx;
  beforeEach(async () => {
    await user?.cleanup();
    user = await testUser();
    fx = await compassFixtures(user.id);
  });
  after(async () => {
    await user?.cleanup();
    await closeDb();
  });

  const book = (title = "Dune") => fx.item("book", title, { pages: "300" });
  const readTo = (id, currentPage) =>
    fx.shelves.setBookProgress(user.id, id, { mode: "pages", currentPage, pageCount: 300 });

  describe("books and habits", () => {
    it("does nothing without a link", async () => {
      const habit = await fx.habit("Read");
      const res = await readTo(await book(), 20);
      assert.deepEqual(res.links, NONE);
      assert.equal(await fx.tick(habit), null);
    });

    it("offers it when the link asks, and counts it only on a yes", async () => {
      const habit = await fx.habit("Read");
      const id = await book();
      const link = await fx.link("book", id, "habit", habit);
      assert.equal(link.mode, "ask");

      const { links } = await readTo(id, 20);
      assert.deepEqual(links.applied, []);
      assert.deepEqual(links.suggestions, [
        {
          kind: "habit",
          linkId: link.id,
          habitId: habit,
          habitName: "Read",
          day: fx.today,
          delta: 20,
          unit: "pages",
          label: "Dune",
        },
      ]);
      assert.equal(await fx.tick(habit), null);

      await fx.links.applyContribution(user.id, link.id, {
        day: fx.today,
        delta: 20,
        unit: "pages",
      });
      assert.equal(await fx.tick(habit), "auto");
      // The day is done now, so more reading is not offered again.
      assert.deepEqual((await readTo(id, 40)).links, NONE);
    });

    it("counts it when the link is automatic, tells once, and can be undone", async () => {
      const habit = await fx.habit("Read");
      const id = await book();
      const link = await fx.link("book", id, "habit", habit, "auto");

      const first = await readTo(id, 20);
      assert.equal(first.links.applied.length, 1);
      assert.equal(first.links.applied[0].delta, 20);
      assert.deepEqual((await readTo(id, 35)).links, NONE);
      assert.deepEqual(await fx.recorded(link.id), [
        { day: fx.today, amount: 35, unit: "pages", counted: true, label: "Dune" },
      ]);
      assert.equal(await fx.manual(habit), null, "never written as a manual check-in");

      await fx.links.applyContribution(user.id, link.id, {
        day: fx.today,
        delta: -35,
        unit: "pages",
      });
      assert.equal(await fx.tick(habit), null);
    });

    it("takes today's reading back when progress moves back, and never below zero", async () => {
      const habit = await fx.habit("Read");
      const id = await book();
      await readTo(id, 100);
      const link = await fx.link("book", id, "habit", habit, "auto");
      await readTo(id, 110);
      await readTo(id, 105);
      assert.equal((await fx.recorded(link.id))[0].amount, 5);
      await readTo(id, 50);
      assert.deepEqual(await fx.recorded(link.id), []);
      assert.equal(await fx.tick(habit), null);
    });

    it("leaves a manual check-in alone, and says nothing when there is one", async () => {
      const habit = await fx.habit("Read");
      const id = await book();
      const link = await fx.link("book", id, "habit", habit, "auto");
      await fx.compass.putLog(user.id, { habitId: habit, day: fx.today, value: 1 });
      assert.deepEqual((await readTo(id, 20)).links, NONE);
      assert.equal((await fx.recorded(link.id)).length, 1);
      assert.equal(await fx.tick(habit), "manual");
      await readTo(id, 0);
      assert.deepEqual(await fx.recorded(link.id), []);
      assert.equal(await fx.tick(habit), "manual");
    });

    it("stays quiet when the link is off, or removed; counted days stay", async () => {
      const habit = await fx.habit("Read");
      const id = await book();
      const link = await fx.link("book", id, "habit", habit, "off");
      assert.deepEqual((await readTo(id, 20)).links, NONE);
      await fx.links.updateLink(user.id, link.id, { mode: "auto" });
      await readTo(id, 30);
      await fx.links.deleteLink(user.id, link.id);
      assert.equal(await fx.tick(habit), "auto");
      assert.deepEqual((await readTo(id, 60)).links, NONE);
    });

    it("clearing a day by hand clears what reading added", async () => {
      const habit = await fx.habit("Read");
      const id = await book();
      const link = await fx.link("book", id, "habit", habit, "auto");
      await readTo(id, 20);
      await fx.compass.putLog(user.id, { habitId: habit, day: fx.today, value: 0 });
      assert.deepEqual(await fx.recorded(link.id), []);
    });

    it("can be logged for today and the 6 days before only", async () => {
      const habit = await fx.habit("Read");
      const link = await fx.link("book", await book(), "habit", habit);
      const log = (day) =>
        fx.links.applyContribution(user.id, link.id, { day, delta: 5, unit: "pages" });
      await log(fx.day(6));
      assert.equal(await fx.tick(habit, fx.day(6)), "auto");
      await assert.rejects(log(fx.day(7)), /6 days before/);
      await assert.rejects(log(fx.day(-1)), /6 days before/);
    });

    it("marking a book read does not tick a habit", async () => {
      const habit = await fx.habit("Read");
      const id = await book();
      await fx.link("book", id, "habit", habit, "auto");
      const res = await fx.shelves.setShelfItemStatus(user.id, {
        type: "book",
        id,
        status: "done",
      });
      assert.deepEqual(res.links, NONE);
      assert.equal(await fx.tick(habit), null);
    });
  });

  describe("books and milestones", () => {
    it("completes an automatic one when the book is finished, with undo", async () => {
      const m = await fx.milestone("Finish Dune");
      const id = await book();
      const link = await fx.link("book", id, "milestone", m.id, "auto");
      const res = await readTo(id, 300);
      assert.equal(res.status, "done");
      assert.equal(res.links.applied[0].kind, "milestone");
      assert.equal(res.links.applied[0].milestoneTitle, "Finish Dune");
      assert.equal(await fx.milestoneDone(m.id), true);
      await fx.links.completeLinkedMilestone(user.id, link.id, { done: false });
      assert.equal(await fx.milestoneDone(m.id), false);
    });

    it("only offers it when the link asks", async () => {
      const m = await fx.milestone("Finish Dune");
      const id = await book();
      const link = await fx.link("book", id, "milestone", m.id);
      const res = await fx.shelves.setShelfItemStatus(user.id, {
        type: "book",
        id,
        status: "done",
      });
      assert.equal(res.links.suggestions[0].linkId, link.id);
      assert.equal(await fx.milestoneDone(m.id), false);
      await fx.links.completeLinkedMilestone(user.id, link.id, { done: true });
      assert.equal(await fx.milestoneDone(m.id), true);
    });

    it("stays done when the book is marked unread", async () => {
      const m = await fx.milestone("Finish Dune");
      const id = await book();
      await fx.link("book", id, "milestone", m.id, "auto");
      for (const status of ["done", "to_try"])
        await fx.shelves.setShelfItemStatus(user.id, { type: "book", id, status });
      assert.equal(await fx.milestoneDone(m.id), true);
    });
  });

  describe("folders", () => {
    const article = async (folderId) => {
      const id = `a_${Math.random().toString(36).slice(2)}`;
      const url = `https://example.test/${id}`;
      await fx.db
        .insert(fx.schema.articles)
        .values({ id, userId: user.id, url, canonicalUrl: url, title: "Post", folderId });
      return id;
    };

    it("count an archived article, and take it back when it is unarchived", async () => {
      const { addLibraryFolder } = await import("@/server/services/library-folders");
      const { patchLibraryItem } = await import("@/server/services/library");
      const habit = await fx.habit("Read posts");
      const folder = await addLibraryFolder(user.id, { name: "Essays" });
      const link = await fx.link("folder", folder.id, "habit", habit, "auto");
      const [a, b] = [await article(folder.id), await article(folder.id)];
      const archive = (id, archived) => patchLibraryItem(user.id, id, { archived });

      await archive(a, true);
      await archive(b, true);
      assert.deepEqual(await fx.recorded(link.id), [
        { day: fx.today, amount: 2, unit: "articles", counted: true, label: "Essays" },
      ]);
      await archive(a, false);
      assert.equal(await fx.tick(habit), "auto");
      await archive(b, false);
      assert.equal(await fx.tick(habit), null);
    });

    it("tick automatically or not at all, and only toward a habit", async () => {
      const { addLibraryFolder } = await import("@/server/services/library-folders");
      const folder = await addLibraryFolder(user.id, { name: "Essays" });
      const habit = await fx.habit();
      const m = await fx.milestone();
      await assert.rejects(fx.link("folder", folder.id, "habit", habit, "ask"), /automatically/);
      await assert.rejects(fx.link("folder", folder.id, "milestone", m.id, "auto"), /only count/);
      const link = await fx.link("folder", folder.id, "habit", habit, "auto");
      await assert.rejects(fx.links.updateLink(user.id, link.id, { mode: "ask" }), /automatically/);
    });
  });

  describe("making links", () => {
    it("needs both ends to be yours", async () => {
      const other = await testUser();
      try {
        const theirs = await compassFixtures(other.id);
        const [habit, theirHabit] = [await fx.habit(), await theirs.habit()];
        const [mine, theirBook] = [await book(), await theirs.item("book", "Emma")];
        const theirMilestone = await theirs.milestone();
        await assert.rejects(fx.link("book", theirBook, "habit", habit), { status: 404 });
        await assert.rejects(fx.link("book", mine, "habit", theirHabit), { status: 404 });
        await assert.rejects(fx.link("book", mine, "milestone", theirMilestone.id), {
          status: 404,
        });
        const link = await theirs.link("book", theirBook, "habit", theirHabit);
        await assert.rejects(fx.links.updateLink(user.id, link.id, { mode: "auto" }), {
          status: 404,
        });
        await assert.rejects(fx.links.deleteLink(user.id, link.id), { status: 404 });
      } finally {
        await other.cleanup();
      }
    });

    it("keeps one link per pair, and refuses amount habits and finished milestones", async () => {
      const id = await book();
      const habit = await fx.habit();
      const first = await fx.link("book", id, "habit", habit);
      const again = await fx.link("book", id, "habit", habit, "auto");
      assert.equal(again.id, first.id);
      assert.equal(again.mode, "auto");

      const pages = await fx.habit("Pages", { kind: "count", target: 20, unit: "pages" });
      await assert.rejects(fx.link("book", id, "habit", pages), /done \/ not-done/);
      const m = await fx.milestone();
      await fx.compass.setMilestone(user.id, m.id, { done: true });
      await assert.rejects(fx.link("book", id, "milestone", m.id), /already done/);
    });

    it("lists a source's links and what feeds a habit, with titles", async () => {
      const id = await book();
      const habit = await fx.habit();
      const link = await fx.link("book", id, "habit", habit);
      const bySource = await fx.links.listLinks(user.id, { sourceType: "book", sourceId: id });
      const byTarget = await fx.links.listLinks(user.id, { targetType: "habit", targetId: habit });
      assert.deepEqual(bySource, [{ ...link, sourceTitle: "Dune", sourceStatus: "to_try" }]);
      assert.deepEqual(byTarget, bySource);
    });

    it("deleting a folder, or wiping the library, removes its links", async () => {
      const { addLibraryFolder, removeLibraryFolder, wipeLibrary } =
        await import("@/server/services/library-folders");
      const habit = await fx.habit();
      const feeding = () => fx.links.listLinks(user.id, { targetType: "habit", targetId: habit });
      await fx.link("book", await book(), "habit", habit);
      const [a, b] = [
        await addLibraryFolder(user.id, { name: "A" }),
        await addLibraryFolder(user.id, { name: "B" }),
      ];
      for (const f of [a, b]) await fx.link("folder", f.id, "habit", habit, "auto");
      await removeLibraryFolder(user.id, a.id);
      assert.deepEqual((await feeding()).map((l) => l.sourceTitle).sort(), ["B", "Dune"]);
      await wipeLibrary(user.id);
      assert.deepEqual(
        (await feeding()).map((l) => l.sourceTitle),
        ["Dune"],
      );
    });

    it("removing a milestone from its goal removes its links, and only its", async () => {
      const id = await book();
      const [gone, kept] = [await fx.milestone("Gone"), await fx.milestone("Kept")];
      for (const m of [gone, kept]) await fx.link("book", id, "milestone", m.id);
      await fx.compass.updateGoal(user.id, gone.goalId, {
        name: "Goal",
        color: "persimmon",
        milestones: [],
      });
      const left = await fx.links.listLinks(user.id, { sourceType: "book", sourceId: id });
      assert.deepEqual(
        left.map((l) => l.targetId),
        [kept.id],
      );
    });

    it("deleting a habit removes its links", async () => {
      const id = await book();
      const habit = await fx.habit();
      await fx.link("book", id, "habit", habit);
      await fx.compass.deleteHabit(user.id, habit);
      assert.deepEqual(await fx.links.listLinks(user.id, { sourceType: "book", sourceId: id }), []);
    });
  });
});
