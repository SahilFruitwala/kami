import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COLLECTION_LIMITS,
  addToOrder,
  anchorsAfter,
  anchorsAt,
  applyCollectionOp,
  cleanCollectionName,
  dropArticle,
  moveInOrder,
  nextInCollection,
  placesOf,
  replaceArticle,
  upNextOf,
  viewCollection,
} from "@/lib/collections";
import { dropIndex } from "@/hooks/use-drag-order";
import { parseLibraryJson, toLibraryJson } from "@/lib/export";
import { replayOnArticles, replayOnCollections, renameArticles } from "@/lib/library-ops";

const col = (articleIds, extra = {}) => ({
  id: "c",
  name: "C",
  isUpNext: false,
  articleIds,
  ...extra,
});
const lib = (...rows) =>
  new Map(
    rows
      .map((r) => (r.endsWith("*") ? r.slice(0, -1) : r))
      .map((id, i) => [id, { id, archived: rows[i].endsWith("*") }]),
  );
const run = (list, ...ops) => ops.reduce(applyCollectionOp, list);

describe("placing by intent", () => {
  it("puts an article after another, or first", () => {
    assert.deepEqual(moveInOrder(["a", "b", "c"], "a", ["c"]), ["b", "c", "a"]);
    assert.deepEqual(moveInOrder(["a", "b", "c"], "c", [null]), ["c", "a", "b"]);
  });

  it("falls back to what was above a missing neighbour, and stays put when nothing is left", () => {
    assert.deepEqual(moveInOrder(["a", "b", "d"], "d", ["gone", "a"]), ["a", "d", "b"]);
    assert.deepEqual(moveInOrder(["a", "b"], "b", ["gone"]), ["a", "b"]);
    assert.deepEqual(addToOrder(["a", "b"], ["x"], ["gone"]), ["a", "b", "x"]);
  });

  it("never lists an article twice", () => {
    assert.deepEqual(addToOrder(["a", "b"], ["b", "x", "x"]), ["a", "b", "x"]);
  });

  it("carries a bounded number of neighbours, and the top only when it is really next", () => {
    const order = Array.from({ length: 100 }, (_, i) => `n${i}`);
    assert.ok(anchorsAt(order, 90).length <= COLLECTION_LIMITS.anchors);
    assert.ok(anchorsAt(order, 19).length <= COLLECTION_LIMITS.anchors);
    assert.equal(anchorsAt(order, 90)[0], "n89");
    assert.equal(anchorsAt(order, 90).includes(null), false);
    assert.deepEqual(anchorsAt(order, 2), ["n1", "n0", null]);
    assert.deepEqual(anchorsAfter(["a", "b", "c"], "a", "b"), ["b", null]);
    assert.equal(anchorsAfter(["a"], "a", "gone"), null);
  });

  it("two moves of different articles come out the same in either order", () => {
    const start = [col(["a", "b", "c", "d", "e"])];
    const x = { kind: "collectionMove", id: "c", articleId: "e", after: [null] };
    const y = { kind: "collectionMove", id: "c", articleId: "b", after: ["d", "c", "a", null] };
    assert.deepEqual(run(start, x, y)[0].articleIds, ["e", "a", "c", "d", "b"]);
    assert.deepEqual(run(start, y, x)[0].articleIds, ["e", "a", "c", "d", "b"]);
  });
});

describe("collection ops", () => {
  it("replaying a whole session changes nothing", () => {
    const ops = [
      { kind: "collectionCreate", collection: { id: "n", name: "New" } },
      { kind: "collectionAdd", id: "n", articleIds: ["a", "b", "c"] },
      { kind: "collectionPatch", id: "n", patch: { upNext: true } },
      { kind: "collectionMove", id: "n", articleId: "c", after: [null] },
      { kind: "collectionRemove", id: "n", articleId: "b" },
    ];
    const once = run([col(["z"], { isUpNext: true })], ...ops);
    assert.deepEqual(once[1].articleIds, ["c", "a"]);
    assert.equal(upNextOf(once).id, "n");
    assert.equal(once[0].isUpNext, false);
    const again = run(once, ...ops);
    assert.deepEqual(again[1].articleIds, ["c", "a"]);
    assert.equal(again.length, 2);
  });

  it("ignores ops it doesn't know", () => {
    const list = [col(["a"])];
    assert.equal(applyCollectionOp(list, { kind: "collectionShare", id: "c" }), list);
  });

  it("puts several removed articles back where they were, in any sequence", () => {
    for (const sequence of ["bcd", "bdc", "cbd", "cdb", "dbc", "dcb"]) {
      let list = [col(["a", "b", "c", "d", "e"])];
      const places = {};
      for (const id of ["b", "c", "d"]) {
        places[id] = placesOf(list, id)[0].after;
        list = run(list, { kind: "collectionRemove", id: "c", articleId: id });
      }
      for (const id of sequence) {
        list = run(list, { kind: "collectionAdd", id: "c", articleIds: [id], after: places[id] });
      }
      assert.deepEqual(list[0].articleIds, ["a", "b", "c", "d", "e"], sequence);
    }
  });

  it("gives a merged article's place to the survivor, once", () => {
    assert.deepEqual(replaceArticle([col(["a", "b", "c"])], "b", "x")[0].articleIds, [
      "a",
      "x",
      "c",
    ]);
    assert.deepEqual(replaceArticle([col(["a", "b", "c"])], "c", "a")[0].articleIds, ["a", "b"]);
  });

  it("drops a deleted article everywhere", () => {
    const list = dropArticle([col(["a", "b"]), col(["b"], { id: "d" })], "b");
    assert.deepEqual(
      list.map((c) => c.articleIds),
      [["a"], []],
    );
  });

  it("cleans names", () => {
    assert.equal(cleanCollectionName("  Week \n end  "), "Week end");
    assert.equal(cleanCollectionName("x".repeat(200)).length, COLLECTION_LIMITS.name);
  });
});

describe("what to read next", () => {
  it("skips read articles without moving them, and comes back when one is unarchived", () => {
    const c = col(["a", "b", "c"]);
    const view = viewCollection(c, lib("a*", "b", "c"), true);
    assert.deepEqual(
      view.rows.map((r) => r.id),
      ["a", "b", "c"],
    );
    assert.equal(view.next.id, "b");
    assert.equal(viewCollection(c, lib("a", "b", "c"), true).next.id, "a");
  });

  it("is nothing when all is read or it is empty", () => {
    assert.equal(viewCollection(col(["a"]), lib("a*"), true).next, null);
    assert.equal(viewCollection(col([]), lib("a"), true).next, null);
  });

  it("waits for a row that is on its way rather than naming a later one", () => {
    const c = col(["old", "b"]);
    assert.equal(viewCollection(c, lib("b"), false).next, "loading");
    assert.equal(viewCollection(c, lib("b"), true).next.id, "b");
    assert.equal(viewCollection(col(["b", "old"]), lib("b"), false).next.id, "b");
  });

  it("carries on from the article being read, then wraps to what was skipped", () => {
    const c = col(["a", "b", "c"]);
    assert.equal(nextInCollection(c, lib("a", "b", "c"), "b").id, "c");
    assert.equal(nextInCollection(c, lib("a", "b", "c"), "c").id, "a");
    assert.equal(nextInCollection(c, lib("a*", "b", "c*"), "b"), null);
    assert.equal(nextInCollection(c, lib("a", "z"), "z"), null);
  });
});

describe("dragging", () => {
  const boxes = [0, 60, 120, 220].map((top, i) => ({ top, height: i === 2 ? 90 : 50 }));
  it("trades places once it is halfway over the next row", () => {
    assert.equal(dropIndex(boxes, 0, 34), 0);
    assert.equal(dropIndex(boxes, 0, 36), 1);
    assert.equal(dropIndex(boxes, 1, -36), 0);
    assert.equal(dropIndex(boxes, 0, 0), 0);
    assert.equal(dropIndex(boxes, 0, 61), 1);
    assert.equal(dropIndex(boxes, 0, 5000), 3);
    assert.equal(dropIndex(boxes, 3, -5000), 0);
  });
});

describe("queued changes over fresh rows", () => {
  const row = (id, extra = {}) => ({
    id,
    url: `u/${id}`,
    tags: [],
    highlights: [],
    archived: false,
    ...extra,
  });

  it("keeps an edit, a deletion and a save the page didn't have", () => {
    const ops = [
      { kind: "patch", id: "a", patch: { archived: true, tagOps: [{ op: "add", tag: "x" }] } },
      { kind: "remove", id: "b" },
      { kind: "upsert", item: row("new") },
    ];
    const rows = replayOnArticles([row("a"), row("b")], ops);
    assert.deepEqual(
      rows.map((r) => r.id),
      ["new", "a"],
    );
    assert.equal(rows[1].archived, true);
    assert.deepEqual(rows[1].tags, ["x"]);
    assert.deepEqual(
      replayOnArticles([row("c")], ops, { additions: false }).map((r) => r.id),
      ["c"],
    );
  });

  it("deleting then restoring keeps the article's place", () => {
    const ops = [
      { kind: "remove", id: "b" },
      { kind: "upsert", item: row("b") },
      { kind: "collectionAdd", id: "c", articleIds: ["b"], after: ["a", null] },
    ];
    assert.deepEqual(replayOnCollections([col(["a", "b", "z"])], ops)[0].articleIds, [
      "a",
      "b",
      "z",
    ]);
  });

  it("follows an article to its new id in every op that names it", () => {
    const to = (id) => (id === "old" ? "new" : id);
    for (const op of [
      { kind: "patch", id: "old", patch: {} },
      { kind: "remove", id: "old" },
      { kind: "collectionAdd", id: "c", articleIds: ["old"], after: ["old", null] },
      { kind: "collectionMove", id: "c", articleId: "old", after: ["old", null] },
      { kind: "collectionRemove", id: "c", articleId: "old" },
      { kind: "collectionReplace", from: "old", to: "x" },
      { kind: "collectionReplace", from: "x", to: "old" },
    ]) {
      const text = JSON.stringify(renameArticles(op, to));
      assert.ok(!text.includes('"old"') && text.includes('"new"'), text);
    }
  });
});

describe("export file", () => {
  const article = { id: "a", url: "https://a.test", title: "A" };
  it("carries collections there and back, leaving out articles it doesn't have", () => {
    const text = toLibraryJson([article], [], [col(["a", "ghost"], { isUpNext: true })]);
    assert.deepEqual(parseLibraryJson(text).collections, [
      { name: "C", isUpNext: true, articleIds: ["a"] },
    ]);
  });
  it("reads files from before there were collections, and skips broken ones", () => {
    assert.deepEqual(parseLibraryJson(JSON.stringify({ library: [article] })).collections, []);
    const odd = { library: [article], collections: [null, 3, { name: 1 }, { name: "x" }] };
    assert.deepEqual(parseLibraryJson(JSON.stringify(odd)).collections, []);
  });
});
