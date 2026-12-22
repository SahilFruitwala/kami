import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

const mem = new Map();
globalThis.window ??= {
  localStorage: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => void mem.set(k, String(v)),
    removeItem: (k) => void mem.delete(k),
  },
};

const { forgetOfflineUser, lastOfflineUser, readOfflineUser, rememberOfflineUser } =
  await import("@/lib/pwa/offline-library");

describe("offline user", () => {
  beforeEach(() => mem.clear());

  it("is the last confirmed user, only until their session ends", () => {
    rememberOfflineUser("alice", 1000);
    assert.equal(readOfflineUser(999), "alice");
    assert.equal(readOfflineUser(1000), null);
    // Still known as the last one here, so a switch to someone else is noticed.
    assert.equal(lastOfflineUser(), "alice");
  });

  it("is nobody after sign-out, or when the record is damaged", () => {
    rememberOfflineUser("alice", 1000);
    forgetOfflineUser();
    assert.equal(readOfflineUser(1), null);
    for (const bad of ["{", "null", "{}", '{"id":"alice"}', '{"id":1,"until":9}']) {
      mem.set("kami.offline.user", bad);
      assert.equal(readOfflineUser(1), null);
    }
  });
});
