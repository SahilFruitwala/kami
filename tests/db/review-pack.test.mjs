import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { compassFixtures } from "../support/compass.mjs";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY);
/** tmdb id → episodes per season; anything else fails. */
const SHOWS = {
  990_301: { 0: 2, 1: 9, 2: 10 },
  990_302: { 1: 6 },
  990_303: { 1: 3 },
};

describe("the weekly review's suggestions", { skip: skipWithoutDb }, () => {
  let user;
  let other;
  let fx;
  let pack;
  const real = globalThis.fetch;
  before(async () => {
    process.env.TMDB_API_TOKEN = "test";
    globalThis.fetch = async (url) => {
      const show = SHOWS[/\/tv\/(\d+)$/.exec(new URL(url).pathname)?.[1]];
      if (!show) return new Response("{}", { status: 500 });
      const seasons = Object.entries(show).map(([n, c]) => ({
        season_number: Number(n),
        episode_count: c,
      }));
      return Response.json({ seasons });
    };
    ({ getReviewPack: pack } = await import("@/server/services/compass-review"));
    user = await testUser();
    other = await testUser();
    fx = await compassFixtures(user.id);
  });
  after(async () => {
    globalThis.fetch = real;
    delete process.env.TMDB_API_TOKEN;
    await user?.cleanup();
    await other?.cleanup();
    await closeDb();
  });

  it("is empty for an empty library", async () => {
    assert.deepEqual(await pack(user.id), { paused: [], inbox: [], seasons: [] });
  });

  it("finds paused books, the oldest inbox articles and unfinished seasons", async () => {
    const { articles, books, tvShows, watchedEpisodes } = fx.schema;

    const pause = async (title, pausedAt) => {
      const id = await fx.item("book", title);
      await fx.db.update(books).set({ status: "abandoned", pausedAt }).where(eq(books.id, id));
      return id;
    };
    await pause("No date", null);
    await pause("Recent", ago(2));
    const long = await pause("Long ago", ago(90));
    await pause("Newest", ago(1));
    await fx.item("book", "Still reading");

    const save = (title, days, archived = false, userId = user.id) =>
      fx.db.insert(articles).values({
        id: `${title}-${userId}`,
        userId,
        url: `https://example.test/${title}`,
        canonicalUrl: `https://example.test/${title}`,
        title,
        savedAt: ago(days),
        archived,
      });
    await save("archived", 500, true);
    await save("not yours", 600, false, other.id);
    for (const [title, days] of [
      ["b", 200],
      ["a", 300],
      ["d", 1],
      ["c", 100],
    ])
      await save(title, days);

    const watch = async (title, tmdbId, ticks, daysAgo, status = "in_progress") => {
      const id = await fx.item("tv", title, { tmdbId: String(tmdbId) });
      await fx.db.update(tvShows).set({ status }).where(eq(tvShows.id, id));
      await fx.db.insert(watchedEpisodes).values(
        ticks.map(([season, number]) => ({
          id: `${id}:${season}:${number}`,
          itemId: id,
          season,
          number,
          watchedAt: ago(daysAgo),
        })),
      );
      return id;
    };
    const older = await watch("Older", 990_302, [[1, 1]], 30);
    const newer = await watch(
      "Newer",
      990_301,
      [
        [0, 1],
        [1, 9],
        [2, 1],
        [2, 2],
      ],
      3,
    );
    await watch(
      "Between seasons",
      990_303,
      [
        [1, 1],
        [1, 2],
        [1, 3],
      ],
      1,
    );
    await watch("TMDB is down", 990_304, [[1, 1]], 1);
    await watch("Dropped", 990_305, [[1, 1]], 1, "abandoned");

    const res = await pack(user.id);
    assert.deepEqual(
      res.paused.map((b) => [b.title, b.pausedOn]),
      [
        ["Long ago", fx.day(90)],
        ["Recent", fx.day(2)],
        ["Newest", fx.day(1)],
      ],
    );
    assert.equal(res.paused[0].id, long);
    assert.deepEqual(
      res.inbox.map((a) => [a.title, a.savedOn]),
      [
        ["a", fx.day(300)],
        ["b", fx.day(200)],
        ["c", fx.day(100)],
      ],
    );
    assert.deepEqual(res.seasons, [
      { showId: newer, title: "Newer", season: 2, watched: 2, total: 10 },
      { showId: older, title: "Older", season: 1, watched: 1, total: 6 },
    ]);

    // With no dated ones ahead of it, an undated book still shows, without a date.
    await fx.db.update(books).set({ status: "to_try" }).where(eq(books.title, "Recent"));
    const undated = (await pack(user.id)).paused.find((b) => b.title === "No date");
    assert.equal(undated.pausedOn, null);
  });

  it("changes nothing", async () => {
    const rows = async () => [
      await fx.db.select().from(fx.schema.tvShows),
      await fx.db.select().from(fx.schema.books),
    ];
    const mine = (all) => JSON.stringify(all.map((t) => t.filter((r) => r.addedBy === user.id)));
    const before = mine(await rows());
    await pack(user.id);
    assert.equal(mine(await rows()), before);
    assert.deepEqual(await pack(other.id).then((p) => p.paused), []);
  });
});
