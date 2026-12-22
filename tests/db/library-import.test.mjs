import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

describe("importLinks", { skip: skipWithoutDb }, () => {
  let user;
  let svc;
  let lib;
  let db;
  let schema;
  const run = (links, dryRun) => svc.importLinks(user.id, { links, dryRun });
  const rowsByUrl = async () => {
    const { eq } = await import("drizzle-orm");
    const rows = await db.select().from(schema.articles).where(eq(schema.articles.userId, user.id));
    return Object.fromEntries(rows.map((r) => [r.url, r]));
  };

  before(async () => {
    svc = await import("@/server/services/library-import");
    lib = await import("@/server/services/library");
    schema = await import("@/lib/schema");
    db = await (await import("@/lib/db.server")).getDb();
    user = await testUser();
  });
  after(async () => {
    await user?.cleanup();
    await closeDb();
  });

  it("adds link-only stubs with tags, flags, dates and highlights", async () => {
    const res = await run([
      {
        url: "https://example.com/one",
        title: "One",
        tags: ["a", "A", "b"],
        archived: true,
        favorited: true,
        savedAt: 1_600_000_000_000,
        highlights: [{ text: "marked", note: "n" }],
      },
      { url: "https://example.com/two" },
    ]);
    assert.deepEqual(res, { imported: 2, skipped: 0, errors: [], warnings: [] });
    const rows = await rowsByUrl();
    const one = rows["https://example.com/one"];
    assert.equal(one.title, "One");
    assert.deepEqual(one.tags, ["a", "b"]);
    assert.equal(one.archived, true);
    assert.equal(one.favorited, true);
    assert.equal(one.savedAt.getTime(), 1_600_000_000_000);
    assert.equal(one.highlights.length, 1);
    // A stub: the reader re-extracts bodies containing this marker on open.
    assert.match(one.contentHtml, /Saved as a link\./);
    assert.equal(rows["https://example.com/two"].title, "example.com");
  });

  it("skips URLs already saved and never touches their tags, highlights or note", async () => {
    const url = "https://example.com/keep";
    const id = `https://example.com/keep`;
    await lib.upsertLibraryItem(
      user.id,
      lib.libraryItemBody.parse({
        id,
        url,
        canonicalUrl: url,
        title: "Mine",
        savedAt: Date.now(),
        tags: ["mine"],
        note: "my note",
        highlights: [{ id: "h1", text: "kept", note: "", createdAt: 1, color: "sumi" }],
      }),
    );
    const res = await run([
      { url, title: "Theirs", tags: ["theirs"], highlights: [{ text: "other" }], archived: true },
    ]);
    assert.deepEqual(res, { imported: 0, skipped: 1, errors: [], warnings: [] });
    const row = (await rowsByUrl())[url];
    assert.equal(row.title, "Mine");
    assert.deepEqual(row.tags, ["mine"]);
    assert.equal(row.note, "my note");
    assert.equal(row.archived, false);
    assert.deepEqual(
      row.highlights.map((h) => h.text),
      ["kept"],
    );
  });

  it("reports private and invalid URLs as errors without failing the rest", async () => {
    const res = await run([
      { url: "instapaper-private://abc" },
      { url: "http://127.0.0.1/admin" },
      { url: "https://example.com/fine" },
      { url: "https://example.com/fine" },
    ]);
    assert.equal(res.imported, 1);
    assert.equal(res.skipped, 1);
    assert.deepEqual(
      res.errors.map((e) => e.url),
      ["instapaper-private://abc", "http://127.0.0.1/admin"],
    );
  });

  it("dry-run counts new vs present and writes nothing", async () => {
    const res = await run(
      [
        { url: "https://example.com/keep" },
        { url: "https://example.com/dry-a", folderName: "Dry" },
        { url: "https://example.com/dry-b" },
      ],
      true,
    );
    assert.equal(res.imported, 2);
    assert.equal(res.skipped, 1);
    const rows = await rowsByUrl();
    assert.equal(rows["https://example.com/dry-a"], undefined);
    const { eq } = await import("drizzle-orm");
    const made = await db.select().from(schema.folders).where(eq(schema.folders.userId, user.id));
    assert.equal(
      made.some((f) => f.name === "Dry"),
      false,
    );
  });

  it("stores offline Matter HTML (sanitized) instead of a stub", async () => {
    await run([
      {
        url: "https://example.com/matter",
        title: "Offline",
        contentHtml: "<p>Hello offline <b>world</b></p><script>alert(1)</script>",
      },
    ]);
    const row = (await rowsByUrl())["https://example.com/matter"];
    assert.match(row.contentHtml, /Hello offline/);
    assert.doesNotMatch(row.contentHtml, /script/i);
    assert.doesNotMatch(row.contentHtml, /Saved as a link/);
    assert.equal(row.wordCount, 3);
  });

  it("reuses and creates folders by name, and files overflow past the cap as unfiled", async () => {
    const { eq } = await import("drizzle-orm");
    const { LIBRARY_LIMITS } = await import("@/lib/library-item");
    const other = await testUser();
    try {
      const names = Array.from({ length: LIBRARY_LIMITS.folders + 3 }, (_, i) => `Folder ${i}`);
      const links = names.map((folderName, i) => ({
        url: `https://example.com/f/${i}`,
        folderName,
      }));
      links.push({ url: "https://example.com/f/again", folderName: "folder 0" });
      const res = await svc.importLinks(other.id, { links });
      assert.equal(res.imported, links.length);
      assert.equal(res.warnings.length, 1);
      assert.match(res.warnings[0], /3 links left unfiled/);
      const made = await db
        .select()
        .from(schema.folders)
        .where(eq(schema.folders.userId, other.id));
      assert.equal(made.length, LIBRARY_LIMITS.folders);
      const rows = await db
        .select()
        .from(schema.articles)
        .where(eq(schema.articles.userId, other.id));
      assert.equal(rows.filter((r) => r.folderId === null).length, 3);
      const f0 = made.find((f) => f.name === "Folder 0").id;
      assert.equal(rows.filter((r) => r.folderId === f0).length, 2); // case-insensitive reuse
    } finally {
      await other.cleanup();
    }
  });

  it("caps highlights per article", async () => {
    const { LIBRARY_LIMITS } = await import("@/lib/library-item");
    await run([
      {
        url: "https://example.com/many",
        highlights: Array.from({ length: LIBRARY_LIMITS.highlights + 20 }, (_, i) => ({
          text: `h${i}`,
        })),
      },
    ]);
    assert.equal(
      (await rowsByUrl())["https://example.com/many"].highlights.length,
      LIBRARY_LIMITS.highlights,
    );
  });

  it("gives another account's id-colliding URL its own row", async () => {
    const url = "https://example.com/shared-url";
    const other = await testUser();
    try {
      await svc.importLinks(other.id, { links: [{ url }] });
      const res = await run([{ url }]);
      assert.equal(res.imported, 1);
      assert.ok((await rowsByUrl())[url]);
    } finally {
      await other.cleanup();
    }
  });
});
