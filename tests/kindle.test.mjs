import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { describe, it } from "node:test";
import { parseKindleAddress } from "../src/lib/kindle/address.ts";
import { buildEpub, epubFileName } from "../src/lib/kindle/epub.server.ts";
import { kindleMailConfig, mailEpub } from "../src/lib/kindle/mail.server.ts";

/** Read a zip back through its local headers. */
function unzip(bytes) {
  const buf = Buffer.from(bytes);
  const files = new Map();
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const name = buf.toString("utf8", at + 30, at + 30 + nameLen);
    const body = buf.subarray(at + 30 + nameLen, at + 30 + nameLen + size);
    files.set(name, buf.readUInt16LE(at + 8) ? inflateRawSync(body) : body);
    at += 30 + nameLen + size;
  }
  return files;
}

const article = (contentHtml, heroImage = null) => ({
  id: "a1",
  title: "Salt & <Light>",
  author: "Ann",
  siteName: "Example",
  url: "https://example.com/p?a=1&b=2",
  contentHtml,
  heroImage,
});
const image = (mime, size = 10) => ({ ok: true, bytes: new Uint8Array(size), mime });
const build = async (html, load, maxImageBytes = 1000, hero = null) =>
  unzip(await buildEpub(article(html, hero), { loadImage: load, maxImageBytes }));
const body = (files) => files.get("OEBPS/article.xhtml").toString();

describe("parseKindleAddress", () => {
  it("accepts Kindle addresses, normalized", () => {
    assert.equal(parseKindleAddress(" Reader_42@Kindle.com "), "reader_42@kindle.com");
    assert.equal(parseKindleAddress("a.b@free.kindle.com"), "a.b@free.kindle.com");
  });
  it("refuses any other recipient", () => {
    for (const raw of [
      "me@gmail.com",
      "me@kindle.com.evil.test",
      "me@evilkindle.com",
      "me@kindle.com,you@gmail.com",
      "me@kindle.com\nbcc:you@gmail.com",
      "",
    ]) {
      assert.equal(parseKindleAddress(raw), null, raw);
    }
  });
});

describe("buildEpub", () => {
  const none = async () => ({ ok: false, error: "nope", status: 404 });

  it("puts the uncompressed mimetype first", async () => {
    const files = await build("<p>Hi</p>", none);
    assert.equal([...files.keys()][0], "mimetype");
    assert.equal(files.get("mimetype").toString(), "application/epub+zip");
  });

  it("escapes text and keeps only allowed markup", async () => {
    const out = body(
      await build(
        '<p class="x" onclick="a()">a &amp; b &lt; c<br><a href="javascript:x">bad</a> <a href="https://e.com">ok</a></p><script>alert(1)</script><custom-el>kept text</custom-el>',
        none,
      ),
    );
    assert.match(out, /<h1>Salt &amp; &lt;Light&gt;<\/h1>/);
    assert.match(
      out,
      /<p>a &amp; b &lt; c<br\/><a>bad<\/a> <a href="https:\/\/e.com">ok<\/a><\/p>/,
    );
    assert.match(out, /kept text/);
    assert.doesNotMatch(out, /script|alert|onclick|custom-el/);
  });

  it("embeds images Kindle can show and falls back to alt text otherwise", async () => {
    const files = await build(
      '<img src="https://e.com/a.png" alt="A"><img src="https://e.com/b.webp" alt="B"><img src="https://e.com/c.png" alt="C">',
      async (url) =>
        url.endsWith("a.png")
          ? image("image/png")
          : url.endsWith("b.webp")
            ? image("image/webp")
            : Promise.reject(new Error("offline")),
    );
    const out = body(files);
    assert.match(out, /<img src="images\/1.png" alt="A"\/>/);
    assert.match(out, /\[Image: B\]/);
    assert.match(out, /\[Image: C\]/);
    assert.ok(files.has("OEBPS/images/1.png"));
    assert.match(files.get("OEBPS/content.opf").toString(), /href="images\/1.png"/);
  });

  it("stays inside the image budget", async () => {
    const files = await build(
      '<img src="https://e.com/1"><img src="https://e.com/2">',
      async () => image("image/jpeg", 600),
      1000,
    );
    assert.equal([...files.keys()].filter((n) => n.includes("images/")).length, 1);
  });

  it("adds the hero image only when the body doesn't open with one", async () => {
    const load = async () => image("image/jpeg");
    const without = await build("<p>text</p>", load, 1000, "https://e.com/hero.jpg");
    assert.match(body(without), /<img src="images\/1.jpg" alt=""\/>/);
    const withLead = await build(
      '<img src="https://e.com/lead.jpg">',
      load,
      1000,
      "https://e.com/hero.jpg",
    );
    assert.equal([...withLead.keys()].filter((n) => n.includes("images/")).length, 1);
  });
});

describe("epubFileName", () => {
  it("drops characters that aren't safe in a file name", () => {
    assert.equal(epubFileName('a/b: "c"\r\n'), "a b c.epub");
    assert.equal(epubFileName(" "), "article.epub");
  });
});

describe("mail", () => {
  it("is off unless both variables are set", () => {
    assert.equal(kindleMailConfig({ RESEND_API_KEY: "re_x" }), null);
    assert.equal(kindleMailConfig({ KINDLE_FROM_EMAIL: "k@e.com" }), null);
  });

  it("sends the EPUB as an attachment to the one address", async () => {
    let sent;
    await mailEpub(
      { apiKey: "re_x", from: "k@e.com" },
      { to: "me@kindle.com", title: "T", filename: "T.epub", epub: new Uint8Array([1, 2]) },
      async (url, init) => {
        sent = { url, body: JSON.parse(init.body) };
        return new Response("{}");
      },
    );
    assert.equal(sent.url, "https://api.resend.com/emails");
    assert.deepEqual(sent.body.to, ["me@kindle.com"]);
    assert.equal(sent.body.attachments[0].content, "AQI=");
  });

  it("throws when the provider refuses", async () => {
    await assert.rejects(
      mailEpub(
        { apiKey: "re_x", from: "k@e.com" },
        { to: "me@kindle.com", title: "T", filename: "T.epub", epub: new Uint8Array() },
        async () => new Response("domain not verified", { status: 403 }),
      ),
      /403/,
    );
  });
});
