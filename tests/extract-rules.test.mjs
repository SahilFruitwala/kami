import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { articleFromCapturedPage } from "../src/lib/extract.server.ts";

// Saved page shapes with placeholder prose: the markup is each engine's, the
// words are ours. No test here touches the network.
const fixture = (name) =>
  readFileSync(new URL(`./fixtures/extract/${name}.html`, import.meta.url), "utf8");
const capture = (html, url = "https://talk.example.com/t/42") =>
  articleFromCapturedPage({ url, title: "", html });
const flat = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const ENGINES = {
  discourse: {
    lost: ["Likes", "unrelated linked topic", "Suggested topics", "Descaling", "88 KB", "position"],
    kept: [":wave:", "ada:", "A quoted line."],
    code: /<pre><code>const cups = 2;\n\nboil\(cups\);\n<\/code><\/pre>/,
  },
  xenforo: {
    lost: ["cookies", "Diamond Member", "52,766", "toaster", "Click to expand", "Similar threads"],
    kept: [":)", "ada said:", "A quoted line.", "It has a second part too."],
    code: /<pre><code>boil\(2\)\npour\(\)<\/code><\/pre>/,
  },
  phpbb: {
    lost: ["Post Reply", "1011", "toaster", "Select all", "Who is online", "Quote", "View topic"],
    kept: [":)", "ada wrote:", "A quoted line.", "It has a second part too."],
    code: /<pre><code>boil\(2\)\npour\(\)<\/code><\/pre>/,
  },
};

for (const [name, want] of Object.entries(ENGINES)) {
  describe(`${name} threads`, () => {
    const article = capture(fixture(name));
    const words = flat(article.contentHtml);

    it("takes title, author and date from the first post", () => {
      assert.equal(article.title, "Choosing a kettle");
      assert.equal(article.author, "ada");
      assert.equal(article.published, "2024-05-01T09:30:00.000Z");
    });

    it("says who wrote each post, in order", () => {
      const first = words.indexOf("ada · 2024-05-01 This placeholder paragraph");
      const second = words.indexOf("grace · 2024-05-02");
      assert.ok(first >= 0 && second > first, words);
      assert.match(words, /The second placeholder post answers the first/);
    });

    it("keeps quotes, emoticons and code as written", () => {
      for (const text of want.kept) assert.ok(words.includes(text), text);
      assert.match(article.contentHtml, want.code);
      assert.match(article.contentHtml, /<blockquote>/);
    });

    it("leaves the forum's furniture behind", () => {
      for (const text of want.lost) assert.ok(!words.includes(text), text);
    });

    it("sanitises what a post contains", () => {
      const html = fixture(name).replace(
        /The second placeholder post/,
        `<script>steal()</script><img src="x" onerror="steal()"><a href="javascript:steal()">tap</a><iframe src="https://evil.example"></iframe><svg onload="steal()"></svg>$&`,
      );
      const { contentHtml } = capture(html);
      assert.match(contentHtml, /The second placeholder post/);
      assert.doesNotMatch(contentHtml, /steal|<iframe|<svg|<script|onerror/i);
    });
  });
}

describe("forum rule limits", () => {
  it("treats a member's name as text, not markup", () => {
    const html = fixture("xenforo").replace(
      'data-author="ada"',
      'data-author="&lt;img src=x onerror=steal()&gt;"',
    );
    const { contentHtml } = capture(html);
    assert.match(contentHtml, /&lt;img src=x onerror=steal\(\)&gt; · 2024-05-01/);
    assert.doesNotMatch(contentHtml, /<img src="?x/);
  });

  it("says when a thread goes on to another page", () => {
    assert.match(
      capture(fixture("discourse"), "https://talk.example.com/t/choosing-a-kettle/42").contentHtml,
      /This thread continues\. <a href="https:\/\/talk\.example\.com\/t\/choosing-a-kettle\/42\?page=2">Read the next page<\/a>/,
    );
    assert.doesNotMatch(capture(fixture("phpbb")).contentHtml, /thread continues/);
  });

  it("goes by the engine's markup, not by what a page or its address is called", () => {
    const post =
      "A blog about forums says plenty of ordinary things in ordinary sentences. ".repeat(12);
    for (const url of [
      "https://discourse.example.com/post",
      "https://xenforo.com.evil.example/threads/1",
      "https://phpbb.example/viewtopic.php?t=1",
    ]) {
      const article = capture(
        `<html><head><title>On forums</title><meta name="generator" content="My Discourse theme"></head><body class="phpbb"><article><h1>On forums</h1><p>${post}</p><div class="crawler-post"><div class="post">${post}</div></div><div class="crawler-post"><div class="post">${post}</div></div></article></body></html>`,
        url,
      );
      assert.match(article.contentHtml, /ordinary sentences/);
      assert.doesNotMatch(article.contentHtml, /<hr>/);
    }
  });

  it("skips a post with nothing in it", () => {
    const html = fixture("xenforo").replace(
      '<article class="message message--post',
      '<article class="message message--post" data-author="ghost"><div class="message-body"><div class="bbWrapper"> </div></div></article>$&',
    );
    const article = capture(html);
    assert.equal(article.author, "ada");
    assert.doesNotMatch(article.contentHtml, /ghost/);
  });

  it("falls back when the markup matches but the posts are empty", () => {
    const prose = "The page still has a readable body of its own in ordinary sentences. ".repeat(
      12,
    );
    const article = capture(
      `<html id="XF"><head><title>Odd board</title></head><body><article class="message message--post" data-author="ada"><div class="message-body"><div class="bbWrapper"> </div></div></article><main><h1>Odd board</h1><p>${prose}</p><p>${prose}</p></main></body></html>`,
    );
    assert.match(article.contentHtml, /readable body of its own/);
  });

  it("falls back when the posts are too short to be an article", () => {
    const prose = "The page still has a readable body of its own in ordinary sentences. ".repeat(
      12,
    );
    const article = capture(
      `<html id="XF"><head><title>Odd board</title></head><body><article class="message message--post" data-author="ada"><div class="message-body"><div class="bbWrapper">ok</div></div></article><main><h1>Odd board</h1><p>${prose}</p><p>${prose}</p></main></body></html>`,
    );
    assert.match(article.contentHtml, /readable body of its own/);
  });
});

describe("RFCs and Internet-Drafts", () => {
  const article = capture(fixture("rfc"), "https://www.example.org/rfc/rfc9999.html");
  const words = flat(article.contentHtml);

  it("reads title, authors and date", () => {
    assert.equal(article.title, "RFC 9999: Kettle Protocol");
    assert.equal(article.author, "A. Example, G. Sample");
    assert.equal(article.published, "2024-05-01T00:00:00.000Z");
  });

  it("keeps every section, its title and its cross references", () => {
    for (const text of [
      "Abstract",
      "1. Comments",
      "2. Terms",
      "Acknowledgments",
      "Lin Tester",
      "see Section 2 and [ RFC2119 ]",
      "Table 1",
    ]) {
      assert.ok(words.includes(text), text);
    }
    assert.match(article.contentHtml, /kettle = lid\n {9}body\n<\/pre>/);
    assert.match(
      article.contentHtml,
      /<strong>lid:<\/strong><\/p>\s*<div>The part on top\.<\/div>/,
    );
  });

  it("leaves out the running header, contents list and ¶ links", () => {
    assert.doesNotMatch(words, /¶|▲|Table of Contents|Published:/);
  });

  it("sanitises like any other page", () => {
    const { contentHtml } = capture(
      fixture("rfc").replace(
        "Thanks to",
        '<img src=x onerror="steal()"><a href="data:text/html,steal">x</a>$&',
      ),
    );
    assert.match(contentHtml, /Thanks to/);
    assert.doesNotMatch(contentHtml, /steal/);
  });

  it("reads the page the usual way when only part of the markup is there", () => {
    const partial = fixture("rfc").replace('id="identifiers"', 'id="other"');
    const { contentHtml, author } = capture(partial);
    assert.match(contentHtml, /placeholder paragraph stands in/);
    // From the page's own metadata, not the rule's byline.
    assert.equal(author, "Ada Example");
  });
});

describe("documentation references", () => {
  const { contentHtml } = capture(fixture("docutils"), "https://docs.example.com/kettle.html");
  const words = flat(contentHtml);

  it("keeps numbered notes and the places that point to them", () => {
    assert.match(contentHtml, /cites a source <sup>\[1\]<\/sup> in passing/);
    assert.match(contentHtml, /Boiling twice <sup>\[2\]<\/sup>/);
    assert.match(contentHtml, /<sup>\[1\]<\/sup> The first note, about lids\./);
    assert.match(contentHtml, /<sup>\[2\]<\/sup> The second note, in the PEP style\./);
  });

  it("keeps the paragraph holding a marker where it was", () => {
    assert.ok(words.indexOf("cites a source") < words.indexOf("Comments"));
    assert.ok(words.indexOf("Boiling twice") < words.indexOf("Footnotes"));
  });

  it("keeps chapters called Comments and Related Work, and cross references", () => {
    assert.match(contentHtml, /<h2>Comments<\/h2>/);
    assert.match(contentHtml, /<h2>Related Work<\/h2>/);
    assert.match(words, /Teapots were described earlier/);
    assert.match(words, /See Figure 3 for the parts/);
  });

  it("still drops a comments box, whose heading does not link to it", () => {
    const { contentHtml: out } = capture(
      fixture("docutils").replace(
        '<section id="related-work">',
        '<section id="comments-box" class="comments"><h2>Comments <a href="#respond">Leave one</a></h2><p>First! Nice post.</p></section>$&',
      ),
    );
    assert.doesNotMatch(out, /First! Nice post/);
  });
});

describe("a long page of which little was found", () => {
  const section = (n) =>
    `<section><h2>Part ${n}</h2><p>${`Sentence ${n} explains one more property, with its values, its limits, and what happens otherwise. `.repeat(8)}</p></section>`;
  // The only <article> on the page is a short example box, as on CSS specs.
  const page = (rest) =>
    `<html><head><title>Long spec</title></head><body><div class="spec"><h1>Long spec</h1>${rest}<article><p>${"A small example box that merely shows how the property looks in use, nothing more. ".repeat(4)}</p></article>${rest}</div></body></html>`;

  it("takes Readability's fuller text", () => {
    const { contentHtml, wordCount } = capture(
      page(Array.from({ length: 20 }, (_, i) => section(i)).join("")),
    );
    assert.match(contentHtml, /Sentence 3 explains/);
    assert.ok(wordCount > 1500, String(wordCount));
  });
});

describe("title and site name", () => {
  const prose = "The list component renders rows lazily, in ordinary sentences like this. ".repeat(
    12,
  );
  const page = (h1) =>
    `<html><head><title>FlatList · Kettle Native</title></head><body><article><h1>${h1}</h1><p>${prose}</p></article></body></html>`;

  it("believes the page's heading over the order in <title>", () => {
    assert.equal(capture(page("FlatList")).title, "FlatList");
  });
});
