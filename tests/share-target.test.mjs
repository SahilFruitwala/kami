import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { parseSharedUrl, buildSharePath } = await import("@/lib/share-target");

describe("parseSharedUrl", () => {
  it("takes the url param", () => {
    assert.equal(parseSharedUrl({ url: "https://x.com/a/status/1" }), "https://x.com/a/status/1");
  });
  it("finds a url embedded in text", () => {
    assert.equal(
      parseSharedUrl({ text: "Check this https://x.com/a/status/1 cool" }),
      "https://x.com/a/status/1",
    );
  });
  it("prefers url over text", () => {
    assert.equal(
      parseSharedUrl({ url: "https://a.com/1", text: "see https://b.com/2" }),
      "https://a.com/1",
    );
  });
  it("refuses non-http(s) schemes", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "intent://scan/#Intent;scheme=zxing;end",
    ]) {
      assert.equal(parseSharedUrl({ url: bad }), null, bad);
      assert.equal(parseSharedUrl({ text: `look ${bad}` }), null, bad);
    }
  });
  it("returns null when empty", () => {
    assert.equal(parseSharedUrl({}), null);
    assert.equal(parseSharedUrl({ url: "", text: "no link here" }), null);
  });
});

describe("buildSharePath", () => {
  it("only yields a same-origin /share path", () => {
    const path = buildSharePath({
      url: "https://evil.com/?x=//a",
      text: "hi & bye",
      title: "T",
    });
    assert.ok(path.startsWith("/share?"));
    const parsed = new URL(path, "https://kami.test");
    assert.equal(parsed.origin, "https://kami.test");
    assert.equal(parsed.searchParams.get("url"), "https://evil.com/?x=//a");
    assert.equal(parsed.searchParams.get("text"), "hi & bye");
  });
  it("handles no params", () => {
    assert.equal(buildSharePath({}), "/share");
  });
});
