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

const {
  OFFLINE_WINDOW_MS,
  confirmedOnThisPage,
  endOfflineUser,
  forgetOfflineUser,
  lastOfflineUser,
  readOfflineUser,
  rememberOfflineUser,
} = await import("@/lib/pwa/offline-library");

const KEY = "kami.offline.user";
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 1);
const WEEK_LATER = NOW + 7 * 24 * HOUR;

const confirm = (until, now) => rememberOfflineUser("alice", until, "ready", true, now);

describe("offline user", () => {
  beforeEach(() => mem.clear());

  it("is the last confirmed user for 24 hours", () => {
    assert.equal(OFFLINE_WINDOW_MS, 24 * HOUR);
    confirm(WEEK_LATER, NOW);
    assert.equal(readOfflineUser(NOW), "alice");
    assert.equal(readOfflineUser(NOW + 24 * HOUR - 1), "alice");
    assert.equal(readOfflineUser(NOW + 24 * HOUR), null);
    // Still known as the last one here, so a switch to someone else is noticed.
    assert.equal(lastOfflineUser(), "alice");
  });

  it("ends with the session when that comes sooner", () => {
    confirm(NOW + HOUR, NOW);
    assert.equal(readOfflineUser(NOW + HOUR - 1), "alice");
    assert.equal(readOfflineUser(NOW + HOUR), null);
  });

  it("counts from the latest confirmation, not from reading it", () => {
    confirm(WEEK_LATER, NOW);
    readOfflineUser(NOW + 23 * HOUR);
    assert.equal(readOfflineUser(NOW + 25 * HOUR), null);
    confirm(WEEK_LATER, NOW + 20 * HOUR);
    assert.equal(readOfflineUser(NOW + 25 * HOUR), "alice");
  });

  it("is not renewed offline, or when Clerk is guessing", () => {
    confirm(WEEK_LATER, NOW);
    const later = NOW + 20 * HOUR;
    assert.equal(rememberOfflineUser("alice", WEEK_LATER, "ready", false, later), false);
    assert.equal(rememberOfflineUser("alice", WEEK_LATER, "degraded", true, later), false);
    assert.equal(rememberOfflineUser("alice", WEEK_LATER, undefined, true, later), false);
    assert.equal(readOfflineUser(NOW + 24 * HOUR), null);
  });

  it("does not honour an entry stored before the limit", () => {
    mem.set(KEY, JSON.stringify({ id: "alice", until: WEEK_LATER }));
    assert.equal(readOfflineUser(NOW), null);
    assert.equal(lastOfflineUser(), "alice");
  });

  it("stays ended when the clock is set back", () => {
    confirm(WEEK_LATER, NOW);
    // A small correction is fine; before the confirmation itself is not.
    assert.equal(readOfflineUser(NOW - 60_000), "alice");
    assert.equal(readOfflineUser(NOW - HOUR), null);
    assert.equal(endOfflineUser(NOW + 25 * HOUR), true);
    assert.equal(readOfflineUser(NOW + HOUR), null);
    assert.equal(lastOfflineUser(), "alice");
  });

  it("does not end a window that is still open", () => {
    confirm(WEEK_LATER, NOW);
    assert.equal(endOfflineUser(NOW + HOUR), false);
    assert.equal(readOfflineUser(NOW + HOUR), "alice");
    assert.equal(confirmedOnThisPage("alice"), true);
    endOfflineUser(NOW + 25 * HOUR);
    assert.equal(confirmedOnThisPage("alice"), false);
  });

  it("is nobody after sign-out, or when the record is damaged", () => {
    confirm(WEEK_LATER, NOW);
    forgetOfflineUser();
    assert.equal(readOfflineUser(NOW), null);
    assert.equal(lastOfflineUser(), null);
    for (const bad of [
      "{",
      "null",
      "{}",
      '{"id":"alice"}',
      '{"id":1,"confirmedAt":1,"until":9}',
      '{"id":"alice","confirmedAt":"1","until":9}',
    ]) {
      mem.set(KEY, bad);
      assert.equal(readOfflineUser(1), null);
    }
  });
});
