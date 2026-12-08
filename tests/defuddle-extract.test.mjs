import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { articleFromCapturedPage } from "../src/lib/extract.server.ts";

const para = (n) =>
  `<p>Paragraph ${n} explains the idea at some length, with enough real words that any extractor would count it as part of the article body.</p>`;

function blogPage() {
  return `<!doctype html><html><head>
<title>Shipping Small Changes | Dev Notes</title>
<meta property="og:title" content="Shipping Small Changes">
<meta property="og:site_name" content="Dev Notes">
<meta name="description" content="Why small changes ship faster.">
<script type="application/ld+json">{"@type":"BlogPosting","headline":"Shipping Small Changes","datePublished":"2025-03-01T09:00:00Z","author":{"@type":"Person","name":"Sam Coder"}}</script>
</head><body>
<nav><a href="/">Home</a> <a href="/about">About</a> <a href="/tags">Tags</a></nav>
<aside class="sidebar"><h3>Popular posts</h3><ul><li><a href="/a">Another post</a></li></ul></aside>
<article>
<h1>Shipping Small Changes</h1>
${para(1)}
<pre><code class="language-js">const total = items.reduce((sum, x) =&gt; sum + x, 0);</code></pre>
${para(2)}${para(3)}${para(4)}
</article>
<footer><p>© Dev Notes. Subscribe to the newsletter.</p></footer>
</body></html>`;
}

describe("Defuddle extraction", () => {
  it("keeps the article, its code and metadata, and drops the chrome", () => {
    const article = articleFromCapturedPage({
      url: "https://devnotes.example.com/posts/small-changes",
      title: "fallback title",
      html: blogPage(),
    });
    assert.equal(article.title, "Shipping Small Changes");
    assert.equal(article.author, "Sam Coder");
    assert.equal(article.siteName, "Dev Notes");
    assert.ok(article.published, "published date read from JSON-LD");
    assert.match(article.contentHtml, /<pre/);
    assert.match(article.contentHtml, /items\.reduce/);
    assert.match(article.contentHtml, /Paragraph 4/);
    assert.doesNotMatch(article.contentHtml, /Popular posts/);
    assert.doesNotMatch(article.contentHtml, /Subscribe to the newsletter/);
  });

  it("falls back to a plain import when the page has no article", () => {
    assert.throws(() =>
      articleFromCapturedPage({
        url: "https://devnotes.example.com/empty",
        title: "Empty",
        html: "<html><body><nav><a href='/'>Home</a></nav></body></html>",
      }),
    );
  });
});

describe("metadata Defuddle gets wrong", () => {
  const words =
    "<p>Some real words that make up a paragraph in the article body for counting.</p>".repeat(6);
  const capture = (head) =>
    articleFromCapturedPage({
      url: "https://ex.example.com/p",
      title: "",
      html: `<html><head>${head}</head><body><article><h1>Post</h1>${words}</article></body></html>`,
    });

  it("does not report the author as the site in a JSON-LD @graph", () => {
    const article = capture(
      `<script type="application/ld+json">{"@graph":[{"@type":"WebSite","name":"Site"},{"@type":"BlogPosting","headline":"Graph Head","author":{"@type":"Person","name":"Gee"},"image":"https://ex.example.com/g.png"}]}</script>`,
    );
    assert.equal(article.author, "Gee");
    assert.notEqual(article.siteName, "Gee");
    assert.equal(article.heroImage, "https://ex.example.com/g.png");
  });

  it("reads a plain-string JSON-LD author", () => {
    const article = capture(
      `<script type="application/ld+json">{"@type":"Article","headline":"H","author":"Plain Name"}</script>`,
    );
    assert.equal(article.author, "Plain Name");
  });

  it("ignores an article:author profile URL", () => {
    const article = capture(
      `<meta property="og:title" content="X"><meta property="article:author" content="https://facebook.com/someone">`,
    );
    assert.equal(article.author, "");
  });
});

describe("content Defuddle would lose", () => {
  const words =
    "<p>Some real words that make up a paragraph in the article body for counting.</p>".repeat(6);

  it("keeps a short list at the end of a post", () => {
    const article = articleFromCapturedPage({
      url: "https://jane.example.com/posts/sqlite/",
      title: "",
      html: `<html><head><title>SQLite</title></head><body><main><h1>SQLite</h1>${words}<ul><li>Back up with <code>.backup</code></li><li>Use <code>busy_timeout</code></li></ul><p class="tags">Tags: <a href="/tags/sqlite">sqlite</a></p></main></body></html>`,
    });
    assert.match(article.contentHtml, /busy_timeout/);
  });

  it("keeps math as LaTeX instead of dropping it", () => {
    const article = articleFromCapturedPage({
      url: "https://math.example.com/post",
      title: "",
      html: `<html><head><title>Math</title></head><body><article><h1>Math</h1>${words}<p>The identity <math alttext="e^{i\\pi}+1=0"><semantics><mrow><mi>e</mi></mrow><annotation encoding="application/x-tex">e^{i\\pi}+1=0</annotation></semantics></math> is famous.</p>${words}</article></body></html>`,
    });
    assert.match(article.contentHtml, /<code>e\^\{i\\pi\}\+1=0<\/code>/);
    assert.doesNotMatch(article.contentHtml, /<math/i);
  });
});
