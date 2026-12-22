import test from "node:test";
import assert from "node:assert/strict";
import { safeReturnPath } from "../src/lib/auth/return-path.ts";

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
