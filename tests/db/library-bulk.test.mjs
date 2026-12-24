import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

const article = (url, extra = {}) => ({
  url,
  canonicalUrl: url,
  title: `Title of ${url}`,
  author: "",
  siteName: "example.com",
  published: null,
  excerpt: "",
  contentHtml: "<p>Body</p>",
  wordCount: 100,
  readingMinutes: 1,
  source: "blog",
  heroImage: null,
  ...extra,
});

describe("bulkSaveLinks", { skip: skipWithoutDb }, () => {
  let user;
  let other;
  let svc;
  let db;
  let schema;
  let eq;
  const read = [];
  const extract = async (url) => {
    read.push(url);
    if (url.includes("blocked")) {
      return { ok: false, error: "Could not reach that page. The page returned 403." };
    }
    if (url.includes("leaky")) {
      return { ok: false, error: "Could not reach that page. connect ECONNREFUSED 10.0.0.4:443" };
    }
    if (url.includes("throws")) throw new Error("boom at 10.0.0.4");
    if (url.includes("moved")) {
      return { ok: true, article: article(url, { canonicalUrl: "https://example.com/home" }) };
    }
    return { ok: true, article: article(url) };
  };
  const run = (body, who = user) => svc.bulkSaveLinks(who.id, body, extract);
  const rows = (who = user) =>
    db.select().from(schema.articles).where(eq(schema.articles.userId, who.id));
  const folder = async (who, name) => {
    const { addLibraryFolder } = await import("@/server/services/library-folders");
    return (await addLibraryFolder(who.id, { name })).id;
  };

  before(async () => {
    svc = await import("@/server/services/library-bulk");
    schema = await import("@/lib/schema");
    ({ eq } = await import("drizzle-orm"));
    db = await (await import("@/lib/db.server")).getDb();
    user = await testUser();
    other = await testUser();
  });
  after(async () => {
    await user?.cleanup();
    await other?.cleanup();
    await closeDb();
  });

  it("saves into the chosen folder with tidy tags", async () => {
    const folderId = await folder(user, "Tea");
    const res = await run({
      urls: ["https://example.com/tea"],
      folderId,
      tags: [" green ", "Green", "", "x".repeat(60)],
    });
    assert.equal(res.saved.length, 1);
    const [row] = (await rows()).filter((r) => r.url === "https://example.com/tea");
    assert.equal(row.folderId, folderId);
    assert.deepEqual(row.tags, ["green", "x".repeat(28)]);
    assert.equal(res.saved[0].folderId, folderId);
  });

  it("refuses someone else's folder before reading or saving anything", async () => {
    const theirs = await folder(other, "Private");
    const before = (await rows()).length;
    read.length = 0;
    for (const folderId of [theirs, "no-such-folder"]) {
      await assert.rejects(run({ urls: ["https://example.com/secret"], folderId }), (err) => {
        assert.equal(err.status, 404);
        assert.doesNotMatch(err.message, /Private/);
        return true;
      });
    }
    assert.equal((await rows()).length, before);
    assert.deepEqual(read, []);
  });

  it("saves a page it couldn't read as a link, and says why", async () => {
    const urls = ["blocked", "leaky", "throws", "fine"].map((p) => `https://example.com/${p}`);
    const res = await run({ urls });
    assert.equal(res.saved.length, 4);
    assert.deepEqual(res.errors, []);
    assert.deepEqual(
      res.unread.map((u) => u.url),
      urls.slice(0, 3),
    );
    assert.match(res.unread[0].reason, /403/);
    assert.doesNotMatch(JSON.stringify(res), /10\.0\.0\.4|ECONN|boom/);
  });

  it("reports bad addresses one by one and saves the others", async () => {
    const long = `https://example.com/${"a".repeat(3000)}`;
    const bad = ["http://127.0.0.1/x", "http://10.1.2.3/", "javascript:alert(1)", "nope", long];
    const res = await run({ urls: [...bad, "https://example.com/good"] });
    assert.deepEqual(
      res.errors.map((e) => e.url),
      bad,
    );
    assert.ok(res.errors.every((e) => e.error && !e.retry));
    assert.equal(res.saved.length, 1);
  });

  it("answers a repeated request with `skipped`, and leaves the article alone", async () => {
    const urls = ["https://example.com/again"];
    await run({ urls, tags: ["first"] });
    const folderId = await folder(user, "Later");
    const res = await run({ urls, tags: ["second"], folderId });
    assert.deepEqual(res, { saved: [], skipped: urls, errors: [], unread: [] });
    const [row] = (await rows()).filter((r) => r.url === urls[0]);
    assert.deepEqual(row.tags, ["first"]);
    assert.equal(row.folderId, null);
  });

  it("accounts for links that differ only in case, or lead to the same article", async () => {
    const res = await run({
      urls: [
        "https://example.com/watch?v=abC",
        "https://example.com/watch?v=aBc",
        "https://example.com/moved-1",
        "https://example.com/moved-2",
      ],
    });
    assert.equal(res.saved.length, 3);
    assert.deepEqual(res.skipped, ["https://example.com/moved-2"]);
  });

  it("reads a link given twice only once", async () => {
    read.length = 0;
    const url = "https://example.com/twice";
    const res = await run({ urls: [url, url, url] });
    assert.equal(res.saved.length, 1);
    assert.equal(res.skipped.length, 2);
    assert.deepEqual(read, [url]);
  });

  it("counts each new page against the reader's limit, and stops past it", async () => {
    const guest = await testUser();
    try {
      const urls = (from) =>
        Array.from({ length: 50 }, (_, i) => `https://example.com/limit/${from + i}`);
      await run({ urls: urls(0) }, guest);
      await run({ urls: urls(0) }, guest); // already there: costs nothing
      await run({ urls: urls(50) }, guest);
      read.length = 0;
      await assert.rejects(run({ urls: urls(100) }, guest), (err) => err.status === 429);
      assert.deepEqual(read, []);
      assert.equal((await rows(guest)).length, 100);
    } finally {
      await guest.cleanup();
    }
  });

  it("keeps the same link apart for two people", async () => {
    const urls = ["https://example.com/shared"];
    assert.equal((await run({ urls })).saved.length, 1);
    assert.equal((await run({ urls }, other)).saved.length, 1);
  });

  it("reports one article that can't be stored without hiding the rest", async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const res = await svc.bulkSaveLinks(
        user.id,
        { urls: ["https://example.com/nul", "https://example.com/after"] },
        // Postgres refuses NUL in text.
        async (url) => ({
          ok: true,
          article: article(url, url.endsWith("nul") ? { title: "a\u0000b" } : {}),
        }),
      );
      assert.deepEqual(
        res.saved.map((i) => i.url),
        ["https://example.com/after"],
      );
      assert.equal(res.errors[0].retry, true);
      assert.doesNotMatch(res.errors[0].error, /insert|sql|0x00/i);
    } finally {
      console.error = quiet;
    }
  });
});
