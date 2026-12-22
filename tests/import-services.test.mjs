import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { ApiError } from "../src/lib/api/client.ts";
import { runLinkImport, runMovieImport } from "../src/lib/import/run.ts";
import {
  importTags,
  pickTmdbMovie,
  planFolders,
  prepareImportLinks,
  resolveMovieImport,
} from "../src/lib/import/plan.ts";

describe("prepareImportLinks", () => {
  const out = prepareImportLinks([
    { url: "https://example.com/a" },
    { url: "https://example.com/a" },
    { url: "instapaper-private://abc" },
    { url: "http://localhost:3000/x" },
    { url: "http://192.168.0.4/x" },
    { url: "not a url" },
    { url: "https://example.com/b#frag", title: "B" },
  ]);

  it("normalizes addresses and keeps the first of a repeated URL", () => {
    assert.deepEqual(
      out.ready.map((r) => r.href),
      ["https://example.com/a", "https://example.com/b#frag"],
    );
    assert.equal(out.repeated, 1);
  });

  it("reports private, local and malformed addresses without throwing", () => {
    assert.deepEqual(
      out.errors.map((e) => e.url),
      ["instapaper-private://abc", "http://localhost:3000/x", "http://192.168.0.4/x", "not a url"],
    );
  });
});

describe("planFolders", () => {
  it("reuses existing folders case-insensitively and creates new ones once", () => {
    const plan = planFolders(
      ["Recipes", "recipes", "Reading", undefined, " "],
      [{ name: "RECIPES" }],
    );
    assert.deepEqual(plan.create, ["Reading"]);
    assert.equal(plan.unfiled.size, 0);
  });

  it("stops creating at the folder cap and leaves the overflow unfiled", () => {
    const existing = Array.from({ length: 22 }, (_, i) => ({ name: `f${i}` }));
    const plan = planFolders(["a", "b", "c", "A"], existing, 24);
    assert.deepEqual(plan.create, ["a", "b"]);
    assert.deepEqual([...plan.unfiled], ["c"]);
  });

  it("cuts long names to the folder-name limit", () => {
    const [name] = planFolders(["x".repeat(60)], []).create;
    assert.equal(name.length, 32);
  });
});

describe("importTags", () => {
  it("trims, de-dupes case-insensitively and caps the list", () => {
    assert.deepEqual(importTags([" ai ", "AI", "", "web  dev"]), ["ai", "web dev"]);
    assert.equal(importTags(Array.from({ length: 40 }, (_, i) => `t${i}`)).length, 12);
  });
});

const hit = (title, year, id) => ({
  title,
  imageUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
  link: `https://www.themoviedb.org/movie/${id}`,
  metadata: { year: String(year), tmdbId: String(id), tmdbKind: "movie", genre: "Drama" },
});

describe("pickTmdbMovie", () => {
  const results = [hit("Heat", 1986, 1), hit("Heat", 1995, 2), hit("Heat Wave", 1995, 3)];

  it("prefers the release year, then an exact title within it", () => {
    assert.equal(pickTmdbMovie(results, "Heat", 1995)?.metadata.tmdbId, "2");
    assert.equal(pickTmdbMovie(results, "Heat Wave", 1995)?.metadata.tmdbId, "3");
  });

  it("accepts a year match even when TMDB's title differs", () => {
    assert.equal(
      pickTmdbMovie([hit("Le Fabuleux Destin", 2001, 9)], "Amelie", 2001)?.metadata.tmdbId,
      "9",
    );
  });

  it("rejects an unrelated same-year film that TMDB did not rank first", () => {
    const fuzzy = [hit("Up", 1960, 1), hit("Drag Me to Hell", 2009, 2), hit("Up", 2009, 3)];
    assert.equal(pickTmdbMovie(fuzzy, "Up", 2009)?.metadata.tmdbId, "3");
    assert.equal(
      pickTmdbMovie([hit("Up", 1960, 1), hit("Drag Me to Hell", 2009, 2)], "Up", 2009)?.metadata
        .tmdbId,
      "1",
    );
    assert.equal(
      pickTmdbMovie([hit("Moon", 2008, 1), hit("Avatar", 2009, 2)], "Ronin", 2009),
      null,
    );
  });

  it("falls back to the exact normalized title nearest the year, else null", () => {
    assert.equal(pickTmdbMovie(results, "heat!", 1990)?.metadata.tmdbId, "1");
    assert.equal(pickTmdbMovie(results, "Heat", undefined)?.metadata.tmdbId, "1");
    assert.equal(pickTmdbMovie(results, "Ronin", 1998), null);
    assert.equal(pickTmdbMovie([], "Heat", 1995), null);
  });
});

// lookup.ts pulls in the database module, which wants a URL at import time (no connection is made).
process.env.DATABASE_URL ??= "postgres://offline:offline@127.0.0.1:1/offline";
const { matchTmdbMovie } = await import("../src/server/services/lookup.ts");

describe("matchTmdbMovie", () => {
  it("searches movies by name and applies the year preference", async () => {
    const calls = [];
    const search = async (q) => {
      calls.push(q);
      return [hit("Heat", 1986, 1), hit("Heat", 1995, 2)];
    };
    const got = await matchTmdbMovie("Heat", 1995, search);
    assert.equal(got?.metadata.tmdbId, "2");
    assert.deepEqual(calls, [{ q: "Heat", kind: "movie" }]);
  });

  it("works against the real searchTmdb with TMDB mocked at fetch", async () => {
    const realFetch = globalThis.fetch;
    const prior = process.env.TMDB_API_TOKEN;
    process.env.TMDB_API_TOKEN = "test-token";
    globalThis.fetch = async (url) => {
      assert.match(String(url), /api\.themoviedb\.org\/3\/search\/movie\?/);
      return Response.json({
        results: [
          { id: 10, title: "Dune", release_date: "1984-12-14", genre_ids: [878], overview: "old" },
          {
            id: 11,
            title: "Dune",
            release_date: "2021-09-15",
            poster_path: "/p.jpg",
            overview: "new",
            genre_ids: [878, 12],
          },
        ],
      });
    };
    try {
      const got = await matchTmdbMovie("Dune Unique Query For Test", 2021);
      assert.equal(got?.metadata.tmdbId, "11");
      assert.equal(got?.imageUrl, "https://image.tmdb.org/t/p/w342/p.jpg");
      assert.equal(got?.metadata.genre, "Sci-Fi, Adventure");
    } finally {
      globalThis.fetch = realFetch;
      if (prior === undefined) delete process.env.TMDB_API_TOKEN;
      else process.env.TMDB_API_TOKEN = prior;
    }
  });
});

describe("resolveMovieImport", () => {
  const catalog = {
    heat: hit("Heat", 1995, 2),
    alien: hit("Alien", 1979, 5),
  };
  const searched = [];
  const match = async (title) => {
    searched.push(title);
    return catalog[title.toLowerCase()] ?? null;
  };
  const row = (title, year, status = "done") => ({ title, year, status });
  afterEach(() => (searched.length = 0));

  it("skips shelved titles and TMDB ids without touching them, and reports unmatched", async () => {
    const out = await resolveMovieImport(
      [row("Heat", 1995), row("Alien", 1979), row("Ghost Film", 2001), row("Alien", 1979)],
      { titles: new Set(["alien"]), tmdbIds: new Set() },
      match,
    );
    assert.deepEqual(searched, ["Heat", "Ghost Film"]); // Alien never searched
    assert.deepEqual(
      out.matched.map((m) => m.tmdbId),
      [2],
    );
    assert.equal(out.skipped, 2); // shelved Alien + repeat
    assert.deepEqual(out.unmatched, [{ title: "Ghost Film", year: 2001 }]);
  });

  it("skips a film whose TMDB id is already shelved under another title", async () => {
    const out = await resolveMovieImport(
      [row("Heat", 1995)],
      { titles: new Set(), tmdbIds: new Set([2]) },
      match,
    );
    assert.equal(out.matched.length, 0);
    assert.equal(out.skipped, 1);
  });

  it("claims each TMDB id once within a request", async () => {
    const out = await resolveMovieImport(
      [row("Heat", 1995), row("heat", 1996)],
      { titles: new Set(), tmdbIds: new Set() },
      match,
    );
    assert.equal(out.matched.length, 1);
    assert.equal(out.skipped, 1);
  });
});

describe("chunked runners", () => {
  it("sums link results across chunks and reports progress", async () => {
    const links = Array.from({ length: 1200 }, (_, i) => ({ url: `https://e.com/${i}` }));
    const sizes = [];
    const progress = [];
    const totals = await runLinkImport(links, {
      dryRun: false,
      send: async (chunk) => {
        sizes.push(chunk.length);
        return {
          imported: chunk.length - 1,
          skipped: 1,
          errors: [{ url: "x", error: "e" }],
          warnings: ["w"],
        };
      },
      onProgress: (done, total) => progress.push(`${done}/${total}`),
    });
    assert.deepEqual(sizes, [500, 500, 200]);
    assert.deepEqual(progress, ["500/1200", "1000/1200", "1200/1200"]);
    assert.deepEqual(totals, { imported: 1197, skipped: 3, errors: 3, warnings: ["w"] });
  });

  it("waits and retries a movie chunk after a 429, but not other errors", async () => {
    const movies = [{ title: "Heat", status: "done" }];
    let calls = 0;
    const slept = [];
    const totals = await runMovieImport(movies, {
      dryRun: true,
      sleep: async (ms) => void slept.push(ms),
      send: async () => {
        if (++calls === 1) throw new ApiError(429, "Too many requests");
        return { imported: 1, skipped: 0, unmatched: 0, unmatchedTitles: [] };
      },
    });
    assert.equal(calls, 2);
    assert.equal(slept.length, 1);
    assert.equal(totals.imported, 1);
    await assert.rejects(
      runMovieImport(movies, {
        dryRun: true,
        send: async () => {
          throw new ApiError(500, "boom");
        },
      }),
      /boom/,
    );
  });
});
