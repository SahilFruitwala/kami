import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { strToU8, zipSync } from "fflate";
import { parseInstapaperCsv } from "../src/lib/import/instapaper.ts";
import { parseLetterboxd, parseLetterboxdFile } from "../src/lib/import/letterboxd.ts";
import { parseMatter } from "../src/lib/import/matter.ts";
import { parseOmnivoreJson } from "../src/lib/import/omnivore.ts";
import { parsePocketCsv, parsePocketHtml } from "../src/lib/import/pocket.ts";
import { detectCsvSource, parseReadLaterFile } from "../src/lib/import/read-later.ts";
import { chunkLinks } from "../src/lib/import/run.ts";

const bytes = (text) => strToU8(text);
const zip = (files) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

const POCKET_CSV = [
  "title,url,time_added,tags,status",
  "Hello World,https://example.com/a,1700000000,rust|web dev,unread",
  '"Comma, ""quoted"" title",https://example.com/b,1600000000,,archive',
  "Repeat,https://example.com/a#frag,1700000001,extra,unread",
  "No address,,1700000002,,unread",
  "Mailto,mailto:me@example.com,1700000003,,unread",
].join("\n");

describe("Pocket", () => {
  const parsed = parsePocketCsv(POCKET_CSV);

  it("maps url, title, time_added, pipe tags and status=archive", () => {
    assert.equal(parsed.source, "pocket");
    assert.deepEqual(parsed.links[0], {
      url: "https://example.com/a",
      title: "Hello World",
      savedAt: 1700000000_000,
      tags: ["rust", "web dev"],
    });
    assert.deepEqual(parsed.links[1], {
      url: "https://example.com/b",
      title: 'Comma, "quoted" title',
      savedAt: 1600000000_000,
      archived: true,
    });
  });

  it("counts invalid rows and merges repeats of one URL", () => {
    assert.equal(parsed.links.length, 2);
    assert.equal(parsed.invalid, 2);
    assert.equal(parsed.duplicates, 1);
    // The richer (tagged) first row wins over the repeat.
    assert.deepEqual(parsed.links[0].tags, ["rust", "web dev"]);
  });

  it("rejects a CSV without Pocket columns", () => {
    assert.throws(() => parsePocketCsv("a,b\n1,2"), /Pocket/);
  });

  it("reads the legacy ril_export.html with unread and archive sections", () => {
    const html = `<!DOCTYPE html><html><body><h1>Unread</h1><ul>
      <li><a href="https://example.com/x?a=1&amp;b=2" time_added="1700000000" tags="one,two">Fish &amp; Chips</a></li>
      </ul><h1>Read Archive</h1><ul>
      <li><a href="https://example.com/y" time_added="1500000000" tags="">Old</a></li></ul></body></html>`;
    const out = parsePocketHtml(html);
    assert.deepEqual(out.links, [
      {
        url: "https://example.com/x?a=1&b=2",
        title: "Fish & Chips",
        savedAt: 1700000000_000,
        tags: ["one", "two"],
      },
      { url: "https://example.com/y", title: "Old", savedAt: 1500000000_000, archived: true },
    ]);
  });
});

const INSTAPAPER = [
  "URL,Title,Selection,Folder,Timestamp",
  "https://example.com/1,One,,Unread,1700000000",
  "https://example.com/2,Two,a clip,Archive,1700000001",
  "https://example.com/3,Three,,Starred,1700000002",
  "https://example.com/4,Four,,Recipes,1700000003",
  "instapaper-private://abc,Secret,,Unread,1700000004",
].join("\n");

describe("Instapaper", () => {
  const parsed = parseInstapaperCsv(INSTAPAPER);
  it("maps folders to archived / favorited / a named folder", () => {
    assert.equal(parsed.source, "instapaper");
    const [one, two, three, four] = parsed.links;
    assert.equal(one.archived, undefined);
    assert.equal(one.folderName, undefined);
    assert.equal(two.archived, true);
    assert.equal(three.favorited, true);
    assert.equal(four.folderName, "Recipes");
    assert.equal(four.savedAt, 1700000003_000);
  });
  it("ignores Selection and skips private saves", () => {
    assert.equal(parsed.links.length, 4);
    assert.equal(parsed.invalid, 1);
    assert.equal(JSON.stringify(parsed.links).includes("a clip"), false);
  });
});

const MATTER_HISTORY = [
  "Title,Author,Publisher,URL,Tags,In Queue,Favorited,Last Interaction Date,File Id",
  'Deep Work,Cal Newport,Blog,https://example.com/deep,"focus;books",false,true,2024-03-05T10:00:00Z,abc123',
  "Queued,Someone,Site,https://example.com/queued,,true,false,2024-01-01T00:00:00Z,",
].join("\n");
const MATTER_HIGHLIGHTS = [
  "Title,Author,Highlight,Note,Date",
  "Deep Work,Cal Newport,Focus is a skill.,great,2024-03-06T09:00:00Z",
  "deep  work,Cal Newport,Second one,,",
  "Unknown article,X,Orphan,,",
].join("\n");

describe("Matter", () => {
  it("maps history rows and attaches highlights by title", () => {
    const parsed = parseMatter({ history: MATTER_HISTORY, highlights: MATTER_HIGHLIGHTS });
    const [deep, queued] = parsed.links;
    assert.equal(parsed.source, "matter");
    assert.equal(deep.author, "Cal Newport");
    assert.deepEqual(deep.tags, ["focus", "books"]);
    assert.equal(deep.archived, true); // not in queue
    assert.equal(deep.favorited, true);
    assert.equal(deep.savedAt, Date.parse("2024-03-05T10:00:00Z"));
    assert.deepEqual(deep.highlights, [
      { text: "Focus is a skill.", note: "great", createdAt: Date.parse("2024-03-06T09:00:00Z") },
      { text: "Second one" },
    ]);
    assert.equal(queued.archived, undefined);
    assert.equal(queued.highlights, undefined);
  });

  it("reads a zip: offline content_<File Id>.html and the highlights csv", () => {
    const data = zip({
      "export/_matter_history.csv": MATTER_HISTORY,
      "export/_matter_highlights.csv": MATTER_HIGHLIGHTS,
      "export/content_abc123.html": "<p>Offline body</p>",
      "__MACOSX/export/content_abc123.html": "junk",
    });
    const parsed = parseReadLaterFile("matter.zip", data);
    assert.equal(parsed.source, "matter");
    assert.equal(parsed.links[0].contentHtml, "<p>Offline body</p>");
    assert.equal(parsed.links[0].highlights?.length, 2);
    assert.equal(parsed.links[1].contentHtml, undefined);
  });

  it("accepts the history CSV on its own and detects it", () => {
    assert.equal(detectCsvSource(MATTER_HISTORY), "matter");
    const parsed = parseReadLaterFile("_matter_history.csv", bytes(MATTER_HISTORY));
    assert.equal(parsed.links.length, 2);
  });
});

const OMNIVORE = JSON.stringify([
  {
    id: "1",
    title: "Saved page",
    url: "https://example.com/o1",
    author: "A",
    state: "ARCHIVED",
    savedAt: "2023-05-01T12:00:00.000Z",
    labels: [{ name: "reading" }, "plain"],
    highlights: [{ quote: "ignored in v1" }],
  },
  { id: "2", title: "No url" },
  { id: "3", title: "Other", canonicalUrl: "https://example.com/o3", createdAt: 1690000000000 },
]);

describe("Omnivore", () => {
  it("maps metadata and ignores highlights", () => {
    const parsed = parseOmnivoreJson([OMNIVORE]);
    assert.equal(parsed.source, "omnivore");
    assert.deepEqual(parsed.links[0], {
      url: "https://example.com/o1",
      title: "Saved page",
      author: "A",
      savedAt: Date.parse("2023-05-01T12:00:00.000Z"),
      tags: ["reading", "plain"],
      archived: true,
    });
    assert.equal(parsed.links[1].url, "https://example.com/o3");
    assert.equal(parsed.links[1].savedAt, 1690000000000);
    assert.equal(parsed.invalid, 1);
  });

  it("reads standalone JSON and metadata_*.json files in a zip", () => {
    assert.equal(parseReadLaterFile("metadata_0_to_1.json", bytes(OMNIVORE)).links.length, 2);
    const data = zip({
      "metadata_0_to_1.json": OMNIVORE,
      "metadata_2_to_3.json": JSON.stringify([{ title: "Z", url: "https://example.com/z" }]),
      "content/1.html": "<p>ignored</p>",
    });
    const parsed = parseReadLaterFile("omnivore.zip", data);
    assert.equal(parsed.source, "omnivore");
    assert.equal(parsed.links.length, 3);
    assert.equal(
      parsed.links.some((l) => l.contentHtml),
      false,
    );
  });

  it("rejects JSON that isn't an Omnivore export", () => {
    assert.throws(() => parseReadLaterFile("x.json", bytes('{"a":1}')), /Omnivore/);
  });
});

describe("parseReadLaterFile", () => {
  it("detects Pocket and Instapaper CSVs by header, and Pocket HTML", () => {
    assert.equal(detectCsvSource(POCKET_CSV), "pocket");
    assert.equal(detectCsvSource(INSTAPAPER), "instapaper");
    assert.equal(detectCsvSource("a,b\n1,2"), null);
    assert.equal(parseReadLaterFile("export.csv", bytes(INSTAPAPER)).source, "instapaper");
    assert.equal(
      parseReadLaterFile("ril_export.html", bytes('<h1>Unread</h1><a href="https://e.com/1">x</a>'))
        .source,
      "pocket",
    );
  });

  it("finds the first Pocket CSV or HTML inside a zip", () => {
    assert.equal(
      parseReadLaterFile("pocket.zip", zip({ "part_000000.csv": POCKET_CSV })).source,
      "pocket",
    );
    assert.equal(
      parseReadLaterFile("p.zip", zip({ "ril_export.html": '<a href="https://e.com/1">x</a>' }))
        .source,
      "pocket",
    );
  });

  it("points a Letterboxd zip at the right button and rejects unknown files", () => {
    assert.throws(
      () =>
        parseReadLaterFile("l.zip", zip({ "ratings.csv": "Date,Name,Year,Letterboxd URI,Rating" })),
      /Letterboxd/,
    );
    assert.throws(() => parseReadLaterFile("x.csv", bytes("a,b\n1,2")), /Couldn't tell/);
    assert.throws(() => parseReadLaterFile("x.zip", bytes("not a zip")), /zip/);
  });
});

describe("chunkLinks", () => {
  it("splits by row count and by article-body size", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ url: `https://e.com/${i}` }));
    assert.deepEqual(
      chunkLinks(rows, 2).map((c) => c.length),
      [2, 2, 1],
    );
    const heavy = Array.from({ length: 3 }, (_, i) => ({
      url: `https://e.com/${i}`,
      contentHtml: "x".repeat(1_800_000),
    }));
    assert.deepEqual(
      chunkLinks(heavy, 500).map((c) => c.length),
      [1, 1, 1],
    );
  });
});

const RATINGS = [
  "Date,Name,Year,Letterboxd URI,Rating",
  "2024-01-02,Heat,1995,https://boxd.it/aaa,4.5",
  "2024-02-03,Alien,1979,https://boxd.it/bbb,3",
].join("\n");
const WATCHED = [
  "Date,Name,Year,Letterboxd URI",
  "2024-01-02,Heat,1995,https://boxd.it/aaa",
  "2023-05-05,Parasite,2019,https://boxd.it/ccc",
  "2023-06-06,Amélie!,2001,https://boxd.it/ddd",
].join("\n");
const WATCHLIST = [
  "Date,Name,Year,Letterboxd URI",
  "2024-03-03,Parasite,2019,https://boxd.it/ccc",
  "2024-03-04,Stalker,1979,https://boxd.it/eee",
  "2024-03-05,amelie,2001,https://boxd.it/ddd2",
].join("\n");

describe("Letterboxd", () => {
  const parsed = parseLetterboxd({ ratings: RATINGS, watched: WATCHED, watchlist: WATCHLIST });
  const byTitle = Object.fromEntries(parsed.movies.map((m) => [m.title, m]));

  it("prefers rating over watched over watchlist for the same title and year", () => {
    assert.deepEqual(byTitle.Heat, {
      title: "Heat",
      year: 1995,
      rating: 4.5,
      status: "done",
      letterboxdUri: "https://boxd.it/aaa",
      date: "2024-01-02",
    });
    assert.equal(byTitle.Parasite.status, "done");
    assert.equal(byTitle.Parasite.rating, undefined);
    assert.equal(byTitle.Stalker.status, "to_try");
    assert.equal(byTitle.Alien.rating, 3);
  });

  it("dedupes by normalized title + year and counts the merges", () => {
    // Heat (ratings+watched), Parasite (watched+watchlist), Amélie!/amelie differ by accent only.
    assert.equal(parsed.movies.length, 6);
    assert.equal(parsed.duplicates, 2);
  });

  it("reads the export zip and loose CSVs", () => {
    const data = zip({
      "letterboxd-me/ratings.csv": RATINGS,
      "letterboxd-me/watched.csv": WATCHED,
      "letterboxd-me/watchlist.csv": WATCHLIST,
      "letterboxd-me/diary.csv": "Date,Name,Year\n2024-01-01,Ignored,2000",
    });
    const fromZip = parseLetterboxdFile("letterboxd.zip", data);
    assert.equal(fromZip.movies.length, 6);
    assert.equal(
      fromZip.movies.some((m) => m.title === "Ignored"),
      false,
    );

    const loose = parseLetterboxdFile("watchlist.csv", bytes(WATCHLIST));
    assert.deepEqual([...new Set(loose.movies.map((m) => m.status))], ["to_try"]);
    assert.equal(parseLetterboxdFile("export.csv", bytes(RATINGS)).movies[0].rating, 4.5);
  });

  it("rejects files that aren't Letterboxd exports", () => {
    assert.throws(() => parseLetterboxdFile("x.csv", bytes("a,b\n1,2")), /Letterboxd/);
    assert.throws(() => parseLetterboxdFile("x.zip", zip({ "a.txt": "hi" })), /ratings\.csv/);
  });
});
