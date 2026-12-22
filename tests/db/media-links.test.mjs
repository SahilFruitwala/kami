/**
 * Series and movies feeding Compass: opt-in, one tick a day however many
 * episodes, and exact when something is unticked. TMDB is stubbed.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { compassFixtures } from "../support/compass.mjs";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

const NONE = { applied: [], suggestions: [] };

/** A show with specials (season 0) and two seasons of three. */
const SEASONS = { 0: 1, 1: 3, 2: 3 };
const TMDB_ID = 990_129;
function stubTmdb() {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    const season = /\/tv\/\d+\/season\/(\d+)$/.exec(path)?.[1];
    if (season !== undefined) {
      const episodes = Array.from({ length: SEASONS[season] }, (_, i) => ({
        season_number: Number(season),
        episode_number: i + 1,
      }));
      return Response.json({ episodes });
    }
    assert.match(path, new RegExp(`/tv/${TMDB_ID}$`));
    return Response.json({
      seasons: Object.entries(SEASONS).map(([n, episode_count]) => ({
        season_number: Number(n),
        episode_count,
      })),
    });
  };
  return () => (globalThis.fetch = real);
}

describe("media links", { skip: skipWithoutDb }, () => {
  let user;
  let fx;
  let episodes;
  let restore;
  before(async () => {
    process.env.TMDB_API_TOKEN = "test";
    restore = stubTmdb();
    episodes = await import("@/server/services/episodes");
  });
  beforeEach(async () => {
    await user?.cleanup();
    user = await testUser();
    fx = await compassFixtures(user.id);
  });
  after(async () => {
    restore?.();
    delete process.env.TMDB_API_TOKEN;
    await user?.cleanup();
    await closeDb();
  });

  const show = (title = "Severance") => fx.item("tv", title, { tmdbId: String(TMDB_ID) });
  const toggle = (itemId, season, number) =>
    episodes.toggleEpisode(user.id, { itemId, season, number });
  const season = (itemId, n, watched, numbers = [1, 2, 3]) =>
    episodes.setSeasonWatched(user.id, { itemId, season: n, numbers, watched });
  const whole = (itemId, watched) => episodes.setShowWatched(user.id, { itemId, watched });
  const movie = (title = "Heat") => fx.item("movie", title);
  const setMovie = (id, status) =>
    fx.shelves.setShelfItemStatus(user.id, { type: "movie", id, status });
  const amounts = async (linkId) => (await fx.recorded(linkId)).map((r) => [r.day, r.amount]);
  /** Pretend everything this link counted today happened `back` days ago. */
  const age = (linkId, back) =>
    fx.db
      .update(fx.schema.compassLogContributions)
      .set({ day: fx.day(back) })
      .where(
        and(
          eq(fx.schema.compassLogContributions.linkId, linkId),
          eq(fx.schema.compassLogContributions.day, fx.today),
        ),
      );
  const linksOf = (sourceType, sourceId) => fx.links.listLinks(user.id, { sourceType, sourceId });

  describe("episodes and habits", () => {
    it("do nothing without a link", async () => {
      const habit = await fx.habit();
      const id = await show();
      assert.deepEqual((await toggle(id, 1, 1)).links, NONE);
      assert.deepEqual((await season(id, 1, true)).links, NONE);
      assert.deepEqual((await whole(id, true)).links, NONE);
      assert.equal(await fx.tick(habit), null);
    });

    it("tick once a day when automatic, and unticking takes back only its own", async () => {
      const habit = await fx.habit("Watch");
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit, "auto");

      const first = await toggle(id, 1, 1);
      assert.deepEqual(first.links.applied, [
        {
          kind: "habit",
          linkId: link.id,
          habitId: habit,
          habitName: "Watch",
          day: fx.today,
          delta: 1,
          unit: "episodes",
          items: ["1:1"],
          label: "Severance",
        },
      ]);
      assert.deepEqual((await toggle(id, 1, 2)).links, { ...NONE, changed: true });
      assert.deepEqual(await fx.recorded(link.id), [
        { day: fx.today, amount: 2, unit: "episodes", counted: true, label: "Severance" },
      ]);
      assert.equal(await fx.tick(habit), "auto");
      assert.equal(await fx.manual(habit), null);

      await toggle(id, 1, 1);
      assert.equal(await fx.tick(habit), "auto", "episode 2 was still watched today");
      const last = await toggle(id, 1, 2);
      assert.equal(last.links.changed, true);
      assert.deepEqual(await fx.recorded(link.id), []);
      assert.equal(await fx.tick(habit), null);
    });

    it("leave a check-in made by hand alone, both ways", async () => {
      const habit = await fx.habit();
      const id = await show();
      await fx.link("tv", id, "habit", habit, "auto");
      await fx.compass.putLog(user.id, { habitId: habit, day: fx.today, value: 1 });
      assert.deepEqual((await toggle(id, 1, 1)).links.applied, []);
      await toggle(id, 1, 1);
      assert.equal(await fx.manual(habit), 1);
      assert.equal(await fx.tick(habit), "manual");
    });

    it("never take back an episode that wasn't counted", async () => {
      const habit = await fx.habit();
      const id = await show();
      await toggle(id, 1, 1); // before the link existed
      const link = await fx.link("tv", id, "habit", habit, "auto");
      await toggle(id, 1, 2);
      await toggle(id, 1, 1);
      assert.deepEqual(await amounts(link.id), [[fx.today, 1]]);
      // Undone, then unticked: nothing left to take.
      await fx.links.applyContribution(user.id, link.id, {
        day: fx.today,
        items: ["1:2"],
        counted: false,
      });
      assert.equal(await fx.tick(habit), null);
      await toggle(id, 1, 2);
      assert.deepEqual(await amounts(link.id), []);
    });

    it("undo sticks: the undone episode doesn't come back with the next one", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit, "auto");
      const { applied } = (await toggle(id, 1, 1)).links;
      const undo = { day: applied[0].day, items: applied[0].items, counted: false };
      await fx.links.applyContribution(user.id, link.id, undo);
      await fx.links.applyContribution(user.id, link.id, undo);
      assert.equal(await fx.tick(habit), null);
      assert.equal((await toggle(id, 1, 2)).links.applied.length, 1);
      await toggle(id, 1, 2);
      assert.equal(await fx.tick(habit), null, "episode 1 stays undone");
    });

    it("are offered when the link asks; a yes covers the rest of the day", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit);
      const { links } = await toggle(id, 1, 1);
      assert.deepEqual(links.applied, []);
      assert.equal(links.suggestions[0].delta, 1);
      assert.equal(await fx.tick(habit), null);

      const yes = { day: fx.today, items: links.suggestions[0].items, counted: true };
      await fx.links.applyContribution(user.id, link.id, yes);
      await fx.links.applyContribution(user.id, link.id, yes);
      assert.deepEqual(await amounts(link.id), [[fx.today, 1]]);

      assert.deepEqual((await toggle(id, 1, 2)).links, { ...NONE, changed: true });
      await toggle(id, 1, 1);
      assert.equal(await fx.tick(habit), "auto", "episode 2 keeps the day");
      await toggle(id, 1, 2);
      assert.equal(await fx.tick(habit), null);
    });

    it("a late yes counts only what is still ticked", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit);
      const { suggestions } = (await toggle(id, 1, 1)).links;
      await toggle(id, 1, 1);
      await fx.links.applyContribution(user.id, link.id, {
        day: fx.today,
        items: suggestions[0].items,
        counted: true,
      });
      assert.equal(await fx.tick(habit), null);
    });

    it("count nothing when the link is off, but still take back what it counted", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit, "auto");
      await toggle(id, 1, 1);
      await fx.links.updateLink(user.id, link.id, { mode: "off" });
      assert.deepEqual((await toggle(id, 1, 2)).links, NONE);
      assert.deepEqual(await amounts(link.id), [[fx.today, 1]]);
      await toggle(id, 1, 1);
      assert.equal(await fx.tick(habit), null);
    });

    it("take back an earlier day within the week, and leave older days alone", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit, "auto");
      await toggle(id, 1, 1);
      await age(link.id, 7);
      await toggle(id, 1, 2);
      await age(link.id, 6);
      await toggle(id, 1, 3);
      assert.equal((await amounts(link.id)).length, 3);

      // Clearing the show to watch it again: last week's streak is history now.
      await whole(id, false);
      assert.deepEqual(await amounts(link.id), [[fx.day(7), 1]]);
      // The rewatch counts afresh.
      await toggle(id, 1, 1);
      assert.deepEqual(await amounts(link.id), [
        [fx.day(7), 1],
        [fx.today, 1],
      ]);
    });

    it("keep every episode when several are ticked at once", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit, "auto");
      const all = [1, 2, 3].flatMap((n) => [
        [1, n],
        [2, n],
      ]);
      await Promise.all(all.map(([s, n]) => toggle(id, s, n)));
      assert.deepEqual(await amounts(link.id), [[fx.today, 6]]);
      await Promise.all(all.map(([s, n]) => toggle(id, s, n)));
      assert.deepEqual(await amounts(link.id), []);
    });

    it("skip archived habits", async () => {
      const id = await show();
      const habit = await fx.habit();
      const link = await fx.link("tv", id, "habit", habit, "auto");
      await fx.compass.updateHabit(user.id, habit, { archived: true });
      assert.deepEqual((await toggle(id, 1, 1)).links, NONE);
      assert.deepEqual(await amounts(link.id), []);
    });
  });

  describe("a whole season or show at once", () => {
    it("is one tick, and marking it again adds nothing", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit, "auto");
      const { links } = await season(id, 1, true);
      assert.equal(links.applied.length, 1);
      assert.equal(links.applied[0].delta, 3);
      assert.deepEqual((await season(id, 1, true)).links, NONE);
      assert.deepEqual(await amounts(link.id), [[fx.today, 3]]);

      assert.deepEqual((await whole(id, true)).links, { ...NONE, changed: true });
      assert.deepEqual((await whole(id, true)).links, NONE);
      assert.deepEqual(await amounts(link.id), [[fx.today, 7]]);

      await season(id, 1, false);
      await season(id, 1, false);
      assert.deepEqual(await amounts(link.id), [[fx.today, 4]]);
      await whole(id, false);
      assert.deepEqual(await amounts(link.id), []);
      assert.equal(await fx.tick(habit), null);
    });

    it("counts only the episodes that weren't ticked yet", async () => {
      const habit = await fx.habit();
      const id = await show();
      await season(id, 1, true, [1, 2]);
      const link = await fx.link("tv", id, "habit", habit, "auto");
      await season(id, 1, true);
      assert.deepEqual(await amounts(link.id), [[fx.today, 1]]);
    });

    it("can be undone in one go", async () => {
      const habit = await fx.habit();
      const id = await show();
      const link = await fx.link("tv", id, "habit", habit, "auto");
      const { applied } = (await whole(id, true)).links;
      assert.equal(applied[0].items.length, 7);
      await fx.links.applyContribution(user.id, link.id, {
        day: fx.today,
        items: applied[0].items,
        counted: false,
      });
      assert.equal(await fx.tick(habit), null);
    });
  });

  describe("finishing a series", () => {
    it("completes an automatic milestone on the last episode, once, with undo", async () => {
      const m = await fx.milestone("Finish it");
      const id = await show();
      await episodes.getShowSeasons(user.id, id); // stores the episode count
      const link = await fx.link("tv", id, "milestone", m.id, "auto");
      await season(id, 0, true, [1]);
      await season(id, 1, true);
      await season(id, 2, true, [1, 2]);
      assert.equal(await fx.milestoneDone(m.id), false);

      const { links } = await toggle(id, 2, 3);
      assert.deepEqual(links.applied, [
        {
          kind: "milestone",
          sourceType: "tv",
          linkId: link.id,
          milestoneId: m.id,
          milestoneTitle: "Finish it",
          label: "Severance",
        },
      ]);
      assert.equal(await fx.milestoneDone(m.id), true);
      await fx.links.completeLinkedMilestone(user.id, link.id, { done: false });
      assert.deepEqual((await whole(id, true)).links, NONE, "it was already finished");
      assert.equal(await fx.milestoneDone(m.id), false);
    });

    it("offers it when the link asks, and works for a show with no episode list", async () => {
      const m = await fx.milestone();
      const id = await fx.item("tv", "Home videos");
      const habit = await fx.habit();
      await fx.link("tv", id, "milestone", m.id);
      await fx.link("tv", id, "habit", habit, "auto");
      const { links } = await whole(id, true);
      assert.equal(links.suggestions[0].kind, "milestone");
      assert.equal(await fx.milestoneDone(m.id), false);
      assert.equal(await fx.tick(habit), null, "no episodes, nothing to count");
    });

    it("completes one when marked done by status, and stays done if later cleared", async () => {
      const m = await fx.milestone();
      const id = await show();
      await fx.link("tv", id, "milestone", m.id, "auto");
      const done = { type: "tv", id, status: "done" };
      assert.equal((await fx.shelves.setShelfItemStatus(user.id, done)).links.applied.length, 1);
      await whole(id, false);
      assert.equal(await fx.milestoneDone(m.id), true);
    });
  });

  describe("movies", () => {
    it("tick a habit and complete a milestone when watched", async () => {
      const habit = await fx.habit("Film night");
      const m = await fx.milestone("Watch Heat");
      const id = await movie();
      const toHabit = await fx.link("movie", id, "habit", habit, "auto");
      await fx.link("movie", id, "milestone", m.id, "auto");
      const { links } = await setMovie(id, "done");
      assert.deepEqual(
        links.applied.map((e) => [e.kind, e.unit ?? e.sourceType, e.label]),
        [
          ["habit", "movies", "Heat"],
          ["milestone", "movie", "Heat"],
        ],
      );
      assert.equal(await fx.tick(habit), "auto");
      assert.equal(await fx.milestoneDone(m.id), true);
      assert.equal((await setMovie(id, "done")).links, undefined, "already watched");
      assert.deepEqual(await amounts(toHabit.id), [[fx.today, 1]]);

      const back = await setMovie(id, "to_try");
      assert.equal(back.links.changed, true);
      assert.equal(await fx.tick(habit), null);
      assert.deepEqual(await amounts(toHabit.id), []);
    });

    it("ask first when the link asks, and can be undone", async () => {
      const habit = await fx.habit();
      const id = await movie();
      const link = await fx.link("movie", id, "habit", habit);
      const [event] = (await setMovie(id, "done")).links.suggestions;
      assert.equal(await fx.tick(habit), null);
      const answer = (counted) =>
        fx.links.applyContribution(user.id, link.id, {
          day: event.day,
          items: event.items,
          counted,
        });
      await answer(true);
      assert.equal(await fx.tick(habit), "auto");
      await answer(false);
      assert.equal(await fx.tick(habit), null);
    });

    it("say nothing without a link, or when nothing changed", async () => {
      const id = await movie();
      assert.deepEqual((await setMovie(id, "done")).links, NONE);
      assert.equal((await setMovie(id, "done")).links, undefined);
    });

    it("never tick from a Letterboxd import, even one that lists a linked movie", async () => {
      const habit = await fx.habit();
      const id = await movie("Heat");
      const link = await fx.link("movie", id, "habit", habit, "auto");
      const hit = (title) => ({ title, metadata: { tmdbId: title === "Heat" ? "1" : "2" } });
      const res = await fx.shelves.importMovies(
        user.id,
        {
          movies: [
            { title: "Heat", status: "done" },
            { title: "Alien", status: "done" },
          ],
        },
        async (title) => hit(title),
      );
      assert.deepEqual([res.imported, res.skipped], [1, 1]);
      assert.deepEqual(await amounts(link.id), []);
      assert.equal(await fx.tick(habit), null);
    });
  });

  describe("links", () => {
    it("need both ends to be yours, and the right kind of thing", async () => {
      const other = await testUser();
      try {
        const theirs = await compassFixtures(other.id);
        const habit = await fx.habit();
        const theirHabit = await theirs.habit();
        for (const type of ["tv", "movie"]) {
          const mine = await fx.item(type, "Mine");
          const their = await theirs.item(type, "Theirs");
          await assert.rejects(fx.link(type, their, "habit", habit), { status: 404 });
          await assert.rejects(fx.link(type, mine, "habit", theirHabit), { status: 404 });
          const link = await theirs.link(type, their, "habit", theirHabit);
          await assert.rejects(
            fx.links.applyContribution(user.id, link.id, {
              day: fx.today,
              items: ["movie"],
              counted: true,
            }),
            { status: 404 },
          );
          const wrong = type === "tv" ? "movie" : "tv";
          await assert.rejects(fx.link(wrong, mine, "habit", habit), { status: 404 });
        }
      } finally {
        await other.cleanup();
      }
    });

    it("only take the kind of amount they count", async () => {
      const habit = await fx.habit();
      const tv = await fx.link("tv", await show(), "habit", habit);
      const book = await fx.link("book", await fx.item("book", "Dune"), "habit", habit);
      const day = fx.today;
      await assert.rejects(
        fx.links.applyContribution(user.id, tv.id, { day, delta: 3, unit: "pages" }),
        { status: 400 },
      );
      await assert.rejects(
        fx.links.applyContribution(user.id, book.id, { day, items: ["1:1"], counted: true }),
        { status: 400 },
      );
      await assert.rejects(
        fx.links.applyContribution(user.id, tv.id, {
          day: fx.day(7),
          items: ["1:1"],
          counted: true,
        }),
        /6 days before/,
      );
    });

    it("list the series and movies feeding a habit, by title", async () => {
      const habit = await fx.habit();
      await fx.link("tv", await show(), "habit", habit);
      await fx.link("movie", await movie(), "habit", habit);
      const rows = await fx.links.listLinks(user.id, { targetType: "habit", targetId: habit });
      assert.deepEqual(rows.map((r) => [r.sourceType, r.sourceTitle, r.sourceStatus]).sort(), [
        ["movie", "Heat", "to_try"],
        ["tv", "Severance", "to_try"],
      ]);
    });

    it("go when the series, movie or book is deleted; the days it counted stay", async () => {
      const habit = await fx.habit();
      const tv = await show();
      await fx.link("tv", tv, "habit", habit, "auto");
      await toggle(tv, 1, 1);
      const others = [
        ["movie", await movie()],
        ["book", await fx.item("book", "Dune")],
      ];
      for (const [type, id] of others) await fx.link(type, id, "habit", habit);
      for (const [type, id] of [["tv", tv], ...others]) {
        await fx.shelves.deleteShelfItem(user.id, { type, id });
        assert.deepEqual(await linksOf(type, id), []);
      }
      assert.equal(await fx.tick(habit), "auto");
    });
  });
});
