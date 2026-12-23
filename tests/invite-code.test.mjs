import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { keepInvite, keptInvite, takeInvite } from "../src/lib/invite-code.ts";

const KEPT = "ABCDEFGHJKMNPQRS";
const LINK = "0123456789ABCDEF";

describe("taking the invite out of the address", () => {
  const at = (hash) => {
    globalThis.window = {
      location: { hash, pathname: "/shelves/join" },
      history: {
        state: null,
        replaceState() {
          window.location.hash = "";
        },
      },
    };
  };
  beforeEach(() => {
    const store = new Map();
    globalThis.sessionStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    };
  });
  afterEach(() => {
    delete globalThis.window;
    delete globalThis.sessionStorage;
  });

  it("uses the link's code over one kept earlier, and clears the address", () => {
    keepInvite(KEPT);
    at(`#${LINK}`);
    assert.deepEqual(takeInvite(), { code: LINK, bad: false });
    assert.equal(window.location.hash, "");
    assert.deepEqual(takeInvite(), { code: LINK, bad: false });
  });

  it("falls back to the kept one only when the link has none", () => {
    keepInvite(KEPT);
    at("");
    assert.deepEqual(takeInvite(), { code: KEPT, bad: false });
  });

  it("a broken link is said to be broken, and never opens another invite", () => {
    keepInvite(KEPT);
    at("#0123-TRUNCATED");
    assert.deepEqual(takeInvite(), { code: null, bad: true });
    assert.equal(keptInvite(), null);
  });
});
