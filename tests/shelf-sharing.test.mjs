import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { codeFromInput, formatJoinCode, inviteUrl, publicName } from "../src/lib/shelf-sharing.ts";

describe("names other members see", () => {
  it("are never an email address or an empty placeholder", () => {
    for (const bad of ["", "  ", "User", "user", "a@b.test", "Ann (ann@b.test)", null, undefined])
      assert.equal(publicName(bad), "A member");
  });
  it("are otherwise the person's name, trimmed and kept short", () => {
    assert.equal(publicName("  Ann Lee "), "Ann Lee");
    assert.equal(publicName("x".repeat(200)).length, 60);
  });
});

describe("join codes", () => {
  const code = "ABCD2345EFGH6789";
  it("are read from a code or an invite link", () => {
    for (const typed of [
      code,
      "abcd-2345-efgh-6789",
      " ABCD 2345 EFGH 6789 ",
      inviteUrl("https://kami.test", code),
      `kami.test/shelves/join#${code}`,
    ])
      assert.equal(codeFromInput(typed), code);
  });
  it("refuse anything else", () => {
    for (const bad of [
      "",
      "ABCD",
      `${code}Z`,
      "ABCD2345EFGH678U",
      "https://kami.test/shelves",
      null,
      7,
    ])
      assert.equal(codeFromInput(bad), null);
  });
  it("travel after the #, which browsers never send to a server", () => {
    const url = new URL(inviteUrl("https://kami.test", code));
    assert.deepEqual([url.pathname, url.search, url.hash], ["/shelves/join", "", `#${code}`]);
    assert.equal(formatJoinCode(code), "ABCD-2345-EFGH-6789");
  });
});
