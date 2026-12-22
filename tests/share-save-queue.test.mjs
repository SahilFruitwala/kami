import assert from "node:assert/strict";
import { describe, it } from "node:test";

const store = new Map();
globalThis.window ??= {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
  },
  addEventListener() {},
};

globalThis.document ??= { addEventListener() {}, visibilityState: "visible" };

const { runShareSave, isShareSavePermanent } = await import("@/lib/share-save-queue");
const { ApiError } = await import("@/lib/api/client");

const op = { kind: "saveUrl", url: "https://a.com/x" };

describe("share save queue", () => {
  it("upserts the saved item on success", async () => {
    const item = { id: "1" };
    const upserted = [];
    await runShareSave(op, {
      saveUrl: async (url) => (url === op.url ? { ok: true, item, existed: false } : null),
      upsert: (i) => upserted.push(i),
    });
    assert.deepEqual(upserted, [item]);
  });

  it("treats ok:false as permanent", async () => {
    const err = await runShareSave(op, {
      saveUrl: async () => ({ ok: false, error: "nope" }),
      upsert: () => assert.fail("must not upsert"),
    }).catch((e) => e);
    assert.ok(err instanceof Error);
    assert.equal(isShareSavePermanent(err), true);
  });

  it("classifies http errors", () => {
    assert.equal(isShareSavePermanent(new ApiError(422, "bad")), true);
    assert.equal(isShareSavePermanent(new ApiError(429, "slow")), false);
    assert.equal(isShareSavePermanent(new ApiError(401, "out")), false);
    assert.equal(isShareSavePermanent(new ApiError(503, "down")), false);
  });

  it("keeps network errors retryable", async () => {
    const err = await runShareSave(op, {
      saveUrl: async () => {
        throw new TypeError("Failed to fetch");
      },
      upsert: () => {},
    }).catch((e) => e);
    assert.equal(isShareSavePermanent(err), false);
  });
});
