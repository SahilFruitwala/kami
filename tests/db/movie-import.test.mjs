import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

const hit = (title, year, id, extra = {}) => ({
  title,
  imageUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
  link: `https://www.themoviedb.org/movie/${id}`,
  metadata: {
    year: String(year),
    tmdbId: String(id),
    tmdbKind: "movie",
    genre: "Crime, Drama",
    overview: `About ${title}`,
    ...extra,
  },
});

describe("importMovies", { skip: skipWithoutDb }, () => {
  let user;
  let shelves;
  let db;
  let schema;
  const catalog = {
    heat: [hit("Heat", 1986, 100), hit("Heat", 1995, 101)],
    alien: [hit("Alien", 1979, 102)],
  };
  const match = async (title, year) => {
    const { pickTmdbMovie } = await import("@/lib/import/plan.ts");
    return pickTmdbMovie(catalog[title.toLowerCase()] ?? [], title, year);
  };
  const run = (movies, dryRun) => shelves.importMovies(user.id, { movies, dryRun }, match);
  const shelved = async () => {
    const { eq } = await import("drizzle-orm");
    const rows = await db
      .select()
      .from(schema.movies)
      .innerJoin(schema.lists, eq(schema.movies.listId, schema.lists.id))
      .where(eq(schema.lists.ownerId, user.id));
    return rows.map((r) => r.movies);
  };

  before(async () => {
    shelves = await import("@/server/services/shelves-write");
    schema = await import("@/lib/schema");
    db = await (await import("@/lib/db.server")).getDb();
    user = await testUser();
  });
  after(async () => {
    await user?.cleanup();
    await closeDb();
  });

  it("dry-run matches and counts unmatched without writing (or creating a list)", async () => {
    const res = await run(
      [
        { title: "Heat", year: 1995, status: "done", rating: 4.5 },
        { title: "No Such Film", year: 2001, status: "to_try" },
      ],
      true,
    );
    assert.deepEqual(res, {
      imported: 1,
      skipped: 0,
      unmatched: 1,
      unmatchedTitles: ["No Such Film (2001)"],
    });
    assert.equal((await shelved()).length, 0);
  });

  it("imports with the release-year match, poster, overview, genres, rating and status", async () => {
    const res = await run([
      {
        title: "Heat",
        year: 1995,
        status: "done",
        rating: 4.5,
        date: "2024-01-02",
        letterboxdUri: "https://boxd.it/a",
      },
      { title: "Alien", year: 1979, status: "to_try" },
      { title: "No Such Film", year: 2001, status: "to_try" },
    ]);
    assert.equal(res.imported, 2);
    assert.equal(res.unmatched, 1);
    const rows = await shelved();
    const heat = rows.find((m) => m.title === "Heat");
    assert.equal(heat.tmdbId, 101); // 1995, not the 1986 namesake
    assert.equal(heat.releaseYear, 1995);
    assert.equal(heat.status, "done");
    assert.equal(heat.imageUrl, "https://image.tmdb.org/t/p/w342/101.jpg");
    assert.equal(heat.overview, "About Heat");
    assert.equal(heat.extraMetadata.rating, "4.5");
    assert.equal(heat.extraMetadata.source, "letterboxd");
    assert.equal(heat.completedAt.toISOString().slice(0, 10), "2024-01-02");
    assert.equal(rows.find((m) => m.title === "Alien").status, "to_try");
    const { eq } = await import("drizzle-orm");
    const genres = await db
      .select()
      .from(schema.movieGenres)
      .where(eq(schema.movieGenres.movieId, heat.id));
    assert.equal(genres.length, 2);
  });

  it("skips films already shelved and never overwrites their status or rating", async () => {
    const { eq } = await import("drizzle-orm");
    const before = (await shelved()).find((m) => m.title === "Alien");
    await db
      .update(schema.movies)
      .set({ status: "done", extraMetadata: { rating: "5" } })
      .where(eq(schema.movies.id, before.id));
    const res = await run([
      { title: "Alien", year: 1979, status: "to_try", rating: 1 },
      { title: "Heat", year: 1995, status: "to_try" },
    ]);
    assert.deepEqual(res, { imported: 0, skipped: 2, unmatched: 0, unmatchedTitles: [] });
    const after = (await shelved()).find((m) => m.title === "Alien");
    assert.equal(after.status, "done");
    assert.deepEqual(after.extraMetadata, { rating: "5" });
    assert.equal((await shelved()).length, 2);
  });
});
