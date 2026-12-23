/** Forms on shared things: what is typed survives a refetch, and only changes are sent. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changedFields } from "../src/lib/changed-fields.ts";
import { progressForm, progressToSave, settleDraft } from "../src/lib/book-progress-form.ts";

describe("changedFields", () => {
  it("is only what differs, clearing included", () => {
    const before = { title: "Koya", notes: "n", link: null, year: 1965 };
    assert.deepEqual(changedFields(before, { ...before }), {});
    assert.deepEqual(changedFields(before, { ...before, notes: null, year: 1966 }), {
      notes: null,
      year: 1966,
    });
  });
});

describe("the page form", () => {
  const saved = { currentPage: 10, pageCount: 300, percent: 3 };

  it("follows the saved values until something is typed", () => {
    assert.deepEqual(progressForm(saved, {}), {
      mode: "pages",
      page: "10",
      total: "300",
      pct: "3",
    });
    assert.equal(progressForm({ ...saved, currentPage: 20 }, {}).page, "20");
  });

  it("keeps what is typed when someone else saves meanwhile", () => {
    const draft = { mode: "pages", page: "57" };
    const later = { currentPage: 90, pageCount: 400, percent: 22 };
    assert.deepEqual(progressForm(later, draft), {
      mode: "pages",
      page: "57",
      total: "400",
      pct: "22",
    });
  });

  it("keeps an emptied field empty", () => {
    assert.equal(progressForm(saved, { page: "" }).page, "");
  });

  it("stays on percent if a page count turns up while typing one", () => {
    const none = { currentPage: null, pageCount: null, percent: 0 };
    assert.equal(progressForm(none, {}).mode, "percent");
    assert.equal(progressForm(saved, { mode: "percent", pct: "40" }).mode, "percent");
  });

  it("sends the page count only when it was typed", () => {
    assert.deepEqual(progressToSave(saved, { page: "57" }), {
      data: { mode: "pages", currentPage: 57 },
    });
    assert.deepEqual(progressToSave(saved, { page: "57", total: "320" }), {
      data: { mode: "pages", currentPage: 57, pageCount: 320 },
    });
    assert.deepEqual(progressToSave(saved, { mode: "percent", pct: "40" }), {
      data: { mode: "percent", percent: 40 },
    });
  });

  it("explains what is wrong", () => {
    const error = (draft, from = saved) => progressToSave(from, draft).error;
    assert.match(error({ page: "" }), /page you're on/);
    assert.match(error({ page: "301" }), /only has 300 pages/);
    assert.match(error({ total: "" }), /how many pages/);
    assert.match(error({ mode: "percent", pct: "101" }), /0 to 100/);
  });

  it("after a save, drops what was saved and keeps what was typed since", () => {
    assert.deepEqual(settleDraft({ page: "57" }, { page: "57" }), {});
    assert.deepEqual(settleDraft({ page: "58" }, { page: "57" }), { page: "58" });
  });
});
