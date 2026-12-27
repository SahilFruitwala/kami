import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { inlineScriptHashes, PAGES, pageRoutes, withAuthPreloads } from "../scripts/prerender.mjs";

const sha = (text) => `sha256-${createHash("sha256").update(text).digest("base64")}`;
const routes = pageRoutes(
  Object.entries(PAGES).map(([file, { path, src }]) => ({
    file,
    src: src ?? (path === "/" ? "^/$" : `^${path}/?$`),
    html: `<script>${file}</script>`,
  })),
);
const serving = (path) => routes.find((route) => new RegExp(route.src).test(path));

describe("static pages", () => {
  it("cover every page route, so none waits for the server", () => {
    const tree = readFileSync(new URL("../src/routeTree.gen.ts", import.meta.url), "utf8");
    const listed = tree.match(/interface FileRoutesByTo \{([\s\S]*?)\n\}/)[1];
    const paths = [...listed.matchAll(/^ {2}'([^']+)':/gm)].map(([, path]) => path);
    const pages = paths.filter((path) => !path.startsWith("/api/"));
    assert.ok(pages.length > 15, `found only ${pages.length} pages`);
    for (const page of pages) {
      const example = page.replace(/\$\w*/, "some-id");
      assert.ok(serving(example)?.dest, `${page} has no static page in scripts/prerender.mjs`);
    }
  });

  it("leave everything else to the server", () => {
    for (const path of ["/api/library", "/api/warm", "/nowhere", "/collections/a/b", "/sw.js"]) {
      assert.equal(serving(path), undefined, path);
    }
  });

  it("answer only at the page's own path, where the policy is", () => {
    assert.equal(serving("/_pages/app.html").status, 404);
    assert.equal(serving("/_pages").status, 404);
  });

  it("allow exactly the inline scripts they contain", () => {
    const policy = serving("/app").headers["content-security-policy"];
    assert.ok(policy.includes(`'${sha("app")}'`));
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/);
    assert.doesNotMatch(policy, /'nonce-/);
  });
});

describe("inline script hashes", () => {
  it("skip external and empty scripts, and repeats", () => {
    const html = `<script src="/a.js"></script><script></script><script>x()</script><script id="b">x()</script>`;
    assert.deepEqual(inlineScriptHashes(html), [sha("x()")]);
  });

  it("match what the browser hashes: NUL and line endings are changed while parsing", () => {
    assert.deepEqual(inlineScriptHashes("<script>a\0b\r\nc\rd</script>"), [sha("a\uFFFDb\nc\nd")]);
  });
});

describe("sign-in preloads", () => {
  it("name the chunk and everything it imports, once", () => {
    const assets = new Map([
      ["provider-x1.js", `import{a}from"./dep-1.js";import"./shared-2.js"`],
      ["dep-1.js", `import{b}from"./shared-2.js";import("./later-3.js")`],
      ["shared-2.js", ""],
      ["later-3.js", ""],
    ]);
    const html = withAuthPreloads(`<head><link href="/assets/shared-2.js"/></head>`, assets);
    assert.deepEqual(
      [...html.matchAll(/modulepreload" href="([^"]+)"/g)].map(([, href]) => href),
      ["/assets/provider-x1.js", "/assets/dep-1.js"],
    );
  });
});
