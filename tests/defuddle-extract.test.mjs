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
