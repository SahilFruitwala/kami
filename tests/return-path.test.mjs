import test from "node:test";
import assert from "node:assert/strict";
import { authPath, currentReturnPath, safeReturnPath } from "../src/lib/auth/return-path.ts";

test("keeps same-origin relative paths with their query", () => {
  assert.equal(safeReturnPath("/share?url=https%3A%2F%2Fa.com"), "/share?url=https%3A%2F%2Fa.com");
});

test("refuses absolute, protocol-relative and odd targets", () => {
  for (const bad of [
    "https://evil.com",
    "//evil.com/x",
    "/\\evil.com",
    // Tabs and newlines are dropped, and dot segments resolved, when a URL is read.
    "/\t/evil.com",
    "\n//evil.com",
    "/.//evil.com",
    "/%2e//evil.com",
    "/share/..//evil.com",
    "javascript:alert(1)",
    "",
    null,
    undefined,
    42,
  ]) {
    assert.equal(safeReturnPath(bad), "/app");
  }
});

test("sign-in and sign-up links carry only a safe target", () => {
  assert.equal(authPath("/sign-up", "/shelves/join"), "/sign-up?redirect_url=%2Fshelves%2Fjoin");
  assert.equal(authPath("/login", "/app"), "/login");
  for (const bad of ["https://evil.com", "//evil.com", "javascript:alert(1)"])
    assert.equal(authPath("/sign-up", bad), "/sign-up");
});

test("the page's own target is read from its address, and checked", () => {
  const had = globalThis.window;
  const at = (search) => {
    globalThis.window = { location: { search } };
    return currentReturnPath();
  };
  try {
    assert.equal(at("?redirect_url=%2Fshelves%2Fjoin"), "/shelves/join");
    assert.equal(at("?redirect_url=https%3A%2F%2Fevil.com"), "/app");
    assert.equal(at(""), "/app");
  } finally {
    globalThis.window = had;
  }
});
