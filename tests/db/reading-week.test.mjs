import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { compassFixtures } from "../support/compass.mjs";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("this week", { skip: skipWithoutDb }, () => {
  let user;
  let other;
  let fx;
  let lib;
  let folders;
  let imports;
  let week;
  before(async () => {
    lib = await import("@/server/services/library");
    folders = await import("@/server/services/library-folders");
    imports = await import("@/server/services/library-import");
    week = (await import("@/server/services/reading-week")).getReadingWeek;
  });
  beforeEach(async () => {
    await user?.cleanup();
    await other?.cleanup();
    user = await testUser();
    other = await testUser();
    fx = await compassFixtures(user.id);
  });
  after(async () => {
    await user?.cleanup();
    await other?.cleanup();
    await closeDb();
  });

  /** An item body as a client sends it. */
  const body = (extra = {}) => {
    const url = `https://example.test/${randomUUID()}`;
    return lib.libraryItemBody.parse({
      id: url,
      url,
      canonicalUrl: url,
      title: "T",
      savedAt: Date.now() - 30 * DAY,
      ...extra,
    });
  };
  const save = async (extra, userId = user.id) =>
    (await lib.upsertLibraryItem(userId, body(extra))).id;
  const insert = async (values, userId = user.id) => {
    const id = await save({}, userId);
    await fx.db.update(fx.schema.articles).set(values).where(eq(fx.schema.articles.id, id));
    return id;
  };
  const patch = (id, p) => lib.patchLibraryItem(user.id, id, lib.libraryItemPatch.parse(p));
  const at = async (id) => {
    const { articles } = fx.schema;
    const [row] = await fx.db.select().from(articles).where(eq(articles.id, id));
    return row.archivedAt?.getTime() ?? null;
  };
  const near = (ms, want, slack = 10_000) =>
    assert.ok(ms !== null && Math.abs(ms - want) < slack, `${ms} is not near ${want}`);
  const counts = async (now, timezone = "UTC", userId = user.id) => {
    const { archived, highlights, books } = await week(userId, { timezone }, now);
    return { archived, highlights, books };
  };
  const mark = (createdAt, extra) => ({
    id: randomUUID(),
    text: randomUUID(),
    note: "",
    color: "bamboo",
    createdAt,
    ...extra,
  });

  describe("archived_at", () => {
    it("is set on archive, kept on archiving again, cleared on unarchive", async () => {
      const id = await save();
      assert.equal(await at(id), null);
      const item = await patch(id, { archived: true });
      const first = await at(id);
      near(first, Date.now());
      assert.equal(item.archivedAt, first);

      await patch(id, { archived: true, archivedAgoMs: DAY });
      await patch(id, { note: "hello", tagOps: [{ op: "add", tag: "x" }] });
      assert.equal(await at(id), first);
      assert.equal((await lib.getArticle(user.id, id)).archivedAt, first);

      await patch(id, { archived: false });
      assert.equal(await at(id), null);
    });

    it("is when the reader acted offline, within reason", async () => {
      const ago = async (archivedAgoMs, savedAt = Date.now() - 30 * DAY) => {
        const id = await save({ savedAt });
        await patch(id, { archived: true, archivedAgoMs });
        return Date.now() - (await at(id));
      };
      near(await ago(2 * DAY), 2 * DAY);
      near(await ago(400 * DAY), 7 * DAY);
      near(await ago(-DAY), 0);
      near(await ago(2 * DAY, Date.now() - HOUR), HOUR);
    });

    it("survives another save of the same article, and its archive state decides", async () => {
      const item = body();
      await lib.upsertLibraryItem(user.id, item);
      await patch(item.id, { archived: true });
      const first = await at(item.id);
      await lib.upsertLibraryItem(user.id, { ...item, archived: true });
      await lib.upsertLibraryItem(user.id, { ...item, archived: true, archivedAt: 5 });
      assert.equal(await at(item.id), first);
      await lib.upsertLibraryItem(user.id, { ...item, archived: false, archivedAt: first });
      assert.equal(await at(item.id), null);
    });

    it("comes back with a backup, and is unknown when the backup doesn't say", async () => {
      const then = Date.now() - 90 * DAY;
      const dated = await save({ archived: true, archivedAt: then });
      assert.equal(await at(dated), then);
      assert.equal(await at(await save({ archived: true })), null);
      assert.equal(await at(await save({ archived: true, archivedAt: "last May" })), null);
      const { library } = await lib.exportLibrary(user.id);
      assert.equal(library.find((i) => i.id === dated).archivedAt, then);

      const [a, b] = [body({ archived: true, archivedAt: then }), body({ archived: true })];
      await folders.importLibrarySnapshot(other.id, { library: [a, b], folders: [] });
      assert.equal(await at(a.id), then);
      assert.equal(await at(b.id), null);
    });

    it("is never made up for an import or for an article archived before dates were kept", async () => {
      const url = `https://example.test/${randomUUID()}`;
      await imports.importLinks(user.id, {
        links: [{ url, archived: true, highlights: [{ text: "From another app" }] }],
      });
      assert.equal(await at(url), null);

      const old = await insert({ archived: true, archivedAt: null });
      await patch(old, { archived: true });
      await patch(old, { favorited: true });
      assert.equal(await at(old), null);
      assert.deepEqual(await counts(), { archived: 0, highlights: 0, books: 0 });
    });
  });

  it("starts empty, on the reader's own first day of the week", async () => {
    // Sunday 15 March 2026.
    const now = new Date("2026-03-15T12:00:00Z");
    const res = await week(user.id, {}, now);
    assert.deepEqual([res.today, res.weekStart], ["2026-03-15", "2026-03-09"]);
    assert.deepEqual(await counts(now), { archived: 0, highlights: 0, books: 0 });
    await fx.compass.updateSettings(user.id, { weekStart: 0, timezone: "Asia/Tokyo" });
    const sunday = await week(user.id, {}, now);
    assert.equal(sunday.weekStart, "2026-03-15");
    // The browser's zone wins; one that doesn't exist falls back to the saved one.
    const day = async (timezone) =>
      (await week(user.id, { timezone }, new Date("2026-03-15T16:00:00Z"))).today;
    assert.equal(await day("UTC"), "2026-03-15");
    assert.equal(await day("Mars/Olympus"), "2026-03-16");
  });

  it("cuts the week at local midnight, far from UTC and across DST", async () => {
    const both = async (iso) => {
      const when = new Date(iso);
      await insert({ archived: true, archivedAt: when, highlights: [mark(when.getTime())] });
    };
    // Auckland (UTC+13): Monday 9 March begins 11:00 UTC on Sunday.
    await both("2026-03-08T10:59:59Z");
    await both("2026-03-08T11:00:00Z");
    assert.deepEqual(await counts(new Date("2026-03-10T00:00:00Z"), "Pacific/Auckland"), {
      archived: 1,
      highlights: 1,
      books: 0,
    });
    // New York springs forward on Sunday 8 March: that week ends at 04:00 UTC, not 05:00.
    await both("2026-03-02T05:00:00Z");
    await both("2026-03-09T03:59:59Z");
    await both("2026-03-09T04:00:00Z");
    const newYork = (iso) => counts(new Date(iso), "America/New_York");
    assert.equal((await newYork("2026-03-09T03:59:59Z")).archived, 4);
    assert.equal((await newYork("2026-03-09T04:00:00Z")).archived, 1);
  });

  it("counts what is still archived and still kept, and nobody else's", async () => {
    const now = Date.now();
    await insert({ archived: true, archivedAt: new Date(now) }, other.id);
    await insert({ highlights: [mark(now), mark(now)] }, other.id);
    // Left behind by code that doesn't know the column.
    await insert({ archived: false, archivedAt: new Date(now) });
    await insert({
      highlights: [
        mark(now),
        mark(now - 30 * DAY),
        mark(now, { undated: true }),
        mark(now + 30 * DAY),
        { ...mark(now), createdAt: String(now) },
        null,
      ],
    });
    await insert({ highlights: { not: "a list" } });
    assert.deepEqual(await counts(), { archived: 0, highlights: 1, books: 0 });
    assert.deepEqual(await counts(undefined, "UTC", other.id), {
      archived: 1,
      highlights: 2,
      books: 0,
    });
  });

  it("keeps an imported highlight undated through later edits", async () => {
    const url = `https://example.test/${randomUUID()}`;
    await imports.importLinks(user.id, {
      links: [{ url, highlights: [{ text: "No date" }, { text: "Dated", createdAt: Date.now() }] }],
    });
    assert.equal((await counts()).highlights, 1);
    const { highlights } = await lib.getArticle(user.id, url);
    const undated = highlights.find((h) => h.text === "No date");
    await patch(url, { highlightOps: [{ op: "update", id: undated.id, note: "mine" }] });
    assert.equal((await counts()).highlights, 1);
  });

  describe("books", () => {
    const read = (id, p) =>
      fx.shelves.setBookProgress(
        user.id,
        id,
        Array.isArray(p)
          ? { mode: "pages", currentPage: p[0], pageCount: p[1] }
          : { mode: "percent", percent: p },
      );
    const set = (id, status) =>
      fx.shelves.setShelfItemStatus(user.id, { type: "book", id, status });
    const moved = async () => (await counts()).books;
    /** Pretend everything logged so far happened `days` earlier. */
    const age = (id, days) =>
      fx.db.execute(sql`update books set progress_log = (
        select jsonb_agg(jsonb_set(m, '{at}', to_jsonb((m->>'at')::bigint - ${days * DAY}::bigint)))
        from jsonb_array_elements(progress_log) m) where id = ${id}`);

    it("are counted once each, finished ones too", async () => {
      const a = await fx.item("book", "A");
      const b = await fx.item("book", "B", { pages: "300" });
      await fx.item("book", "Untouched");
      await fx.item("book", "Read long ago, added today", {}, "done");
      assert.equal(await moved(), 0);
      await read(a, 10);
      await read(a, 20);
      assert.equal(await moved(), 1);
      await set(b, "done");
      assert.equal(await moved(), 2);
      await set(b, "to_try");
      assert.equal(await moved(), 1, "a finish taken back");
      await set(b, "done");
      await set(b, "in_progress");
      assert.equal(await moved(), 1, "even to reading");
      await read(a, 0);
      assert.equal(await moved(), 0, "progress taken back");
      await read(b, 0);
      await read(a, 30);
      // Someone else's reading is theirs alone.
      const theirs = await compassFixtures(other.id);
      for (const title of ["X", "Y"]) {
        const id = await theirs.item("book", title);
        await theirs.shelves.setBookProgress(other.id, id, { mode: "percent", percent: 50 });
      }
      assert.equal(await moved(), 1);
      assert.equal((await counts(undefined, "UTC", other.id)).books, 2);
    });

    it("are compared with where the week began, not with last week", async () => {
      const id = await fx.item("book", "C");
      await read(id, [100, 300]);
      await age(id, 8);
      assert.equal(await moved(), 0);
      await read(id, [150, 300]);
      await read(id, [100, 300]);
      assert.equal(await moved(), 0);
      await read(id, [101, 300]);
      assert.equal(await moved(), 1);
    });

    it("keep only a short log, and no page is sent it", async () => {
      const id = await fx.item("book", "D");
      await read(id, 10);
      await age(id, 10);
      await read(id, 20);
      const { books } = fx.schema;
      const [row] = await fx.db.select().from(books).where(eq(books.id, id));
      assert.deepEqual(
        row.progressLog.map(({ page, percent }) => [page, percent]),
        [[null, 10]],
      );
      const { getShelfItem } = await import("@/server/services/shelves");
      assert.equal((await getShelfItem(user.id, { type: "book", id })).item.progressLog, null);
    });

    const edit = (id, pageCount) =>
      fx.shelves.updateBook(
        user.id,
        { type: "book", id },
        { title: "Edited", author: null, publishYear: null, overview: null, pageCount },
      );
    const log = async (id) => {
      const { books } = fx.schema;
      const [row] = await fx.db.select().from(books).where(eq(books.id, id));
      return row.progressLog;
    };

    it("read again count from the restart to the second finish", async () => {
      const id = await fx.item("book", "Again", { pages: "300" }, "done");
      await set(id, "to_try");
      await set(id, "done");
      assert.equal(await moved(), 0, "undone and redone");
      await set(id, "to_try");
      await read(id, [50, 300]);
      assert.equal(await moved(), 1);
      await read(id, [250, 300]);
      assert.equal(await moved(), 1);
      await set(id, "done");
      assert.equal(await moved(), 1);
    });

    it("aren't moved by a new number of pages alone", async () => {
      const id = await fx.item("book", "Editions");
      await read(id, [150, 300]);
      await age(id, 8);
      await read(id, [300, 600]);
      assert.equal(await moved(), 0);
      await read(id, [200, 300]);
      assert.equal(await moved(), 1);
    });

    it("aren't moved by editing the page count, whichever way it goes", async () => {
      const id = await fx.item("book", "Typo");
      await read(id, [250, 300]);
      await age(id, 8);
      await edit(id, 300);
      assert.equal((await log(id)).length, 1, "nothing changed, nothing kept");
      await edit(id, 30);
      assert.equal(await moved(), 0);
      await edit(id, 300);
      assert.equal(await moved(), 0);
      await read(id, [250, 300]);
      assert.equal(await moved(), 0);
      // A bigger edition, entered in the form before the new page is saved.
      await edit(id, 600);
      await read(id, [500, 600]);
      assert.equal(await moved(), 0);
      await read(id, [520, 600]);
      assert.equal(await moved(), 1);
    });

    it("with a damaged log still save, load and count", async () => {
      const damaged = [
        "null",
        "{}",
        '"text"',
        "7",
        '[null, "x", 3, {}, [], {"at": "soon"}, {"at": null}, {"at": {"a": 1}}]',
        '[{"at": 1.5, "page": 1, "percent": 1}, {"at": 1e300, "page": 1, "percent": 1}]',
        '{"at": 99999999999999, "page": 1, "percent": 1}',
      ];
      const { getShelfItem } = await import("@/server/services/shelves");
      for (const json of damaged) {
        const id = await fx.item("book", json, { pages: "300" });
        const damage = () =>
          fx.db.execute(sql`update books set progress_log = ${json}::jsonb where id = ${id}`);
        await damage();
        assert.equal(await moved(), 0, json);
        await getShelfItem(user.id, { type: "book", id });
        await read(id, [10, 300]);
        assert.equal(await moved(), 1, json);
        assert.deepEqual(
          (await log(id)).map((m) => m.percent),
          [0],
          json,
        );
        await damage();
        await edit(id, 400);
        await damage();
        await set(id, "done");
        await fx.shelves.deleteShelfItem(user.id, { type: "book", id });
      }
      // A good mark isn't lost behind a bad one.
      const id = await fx.item("book", "Mixed");
      await read(id, 10);
      await fx.db.execute(
        sql`update books set progress_log = progress_log || '[null]'::jsonb where id = ${id}`,
      );
      assert.equal(await moved(), 1);
    });

    it("on a shared shelf don't count", async () => {
      const id = await fx.item("book", "Shared");
      await read(id, 50);
      assert.equal(await moved(), 1);
      const { books, lists } = fx.schema;
      const [row] = await fx.db.select().from(books).where(eq(books.id, id));
      await fx.db
        .update(lists)
        .set({ sharedAt: new Date(), isDefault: false })
        .where(eq(lists.id, row.listId));
      assert.equal(await moved(), 0);
    });

    it("from an import don't count", async () => {
      await fx.shelves.importBooks(user.id, {
        source: "goodreads",
        books: [
          { title: "Imported", status: "done", dateRead: new Date().toISOString().slice(0, 10) },
        ],
      });
      assert.equal(await moved(), 0);
    });
  });

  it("says so in the week it began counting, to those who were here before", async () => {
    const { rows } = await fx.db.execute(
      sql`select applied_at from _migrations where name = '0035_reading_stats.sql'`,
    );
    const began = new Date(rows[0].applied_at);
    const { localDay } = await import("@/lib/compass/dates.ts");
    const from = async (now) => (await week(user.id, { timezone: "UTC" }, now)).countedFrom;
    assert.equal(await from(began), null, "a new account missed nothing");
    await fx.db
      .update(fx.schema.user)
      .set({ createdAt: new Date(0) })
      .where(eq(fx.schema.user.id, user.id));
    assert.equal(await from(began), localDay("UTC", began));
    assert.equal(await from(new Date(began.getTime() + 7 * DAY)), null);
  });

  it("is cached in halves that each write drops", async () => {
    const { setCacheClientForTests } = await import("@/lib/cache.server");
    const kv = new Map();
    const pipe = () => {
      const p = {
        set: (k, v) => (kv.set(k, structuredClone(v)), p),
        sadd: (k, v) => (kv.set(k, [...new Set([...(kv.get(k) ?? []), v])]), p),
        srem: (k, ...vs) => (
          kv.set(
            k,
            (kv.get(k) ?? []).filter((v) => !vs.includes(v)),
          ),
          p
        ),
        del: (...ks) => (ks.forEach((k) => kv.delete(k)), p),
        expire: () => p,
        exec: async () => [],
      };
      return p;
    };
    setCacheClientForTests({
      get: async (k) => kv.get(k) ?? null,
      smembers: async (k) => kv.get(k) ?? [],
      pipeline: pipe,
    });
    try {
      const id = await save();
      const book = await fx.item("book", "Cached");
      assert.deepEqual(await counts(), { archived: 0, highlights: 0, books: 0 });
      // Behind the cache's back: still the kept answer.
      await fx.db.execute(
        sql`update articles set archived = true, archived_at = now() where id = ${id}`,
      );
      assert.equal((await counts()).archived, 0);
      await patch(id, { favorited: true });
      await fx.shelves.setBookProgress(user.id, book, { mode: "percent", percent: 5 });
      assert.deepEqual(await counts(), { archived: 1, highlights: 0, books: 1 });
      await patch(id, { archived: false });
      assert.equal((await counts()).archived, 0);
    } finally {
      setCacheClientForTests(null);
    }
  });
});
