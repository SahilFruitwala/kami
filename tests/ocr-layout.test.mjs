import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ocrToHtml } from "../src/lib/ocr-layout.ts";

/** A line 10px per character, starting `indent` characters in. */
const line = (text, indent = 0, confidence = 92) => ({
  text,
  confidence,
  x0: 100 + indent * 10,
  x1: 100 + (indent + text.length) * 10,
});

describe("ocrToHtml", () => {
  it("joins wrapped lines into a paragraph and escapes them", () => {
    assert.equal(
      ocrToHtml([[line("Small teams ship <faster> because"), line("they hand off less.")]]),
      "<p>Small teams ship &lt;faster&gt; because they hand off less.</p>",
    );
  });

  it("turns bullets split across paragraphs into one list", () => {
    assert.equal(
      ocrToHtml([[line("« Keep one owner")], [line("+ Release every week")]]),
      "<ul><li>Keep one owner</li><li>Release every week</li></ul>",
    );
  });

  it("keeps code indentation", () => {
    const html = ocrToHtml([
      [line("def retry(fn, times=3):"), line("for i in range(times):", 4), line("return fn()", 9)],
    ]);
    assert.equal(
      html,
      "<pre><code>def retry(fn, times=3):\n    for i in range(times):\n        return fn()</code></pre>",
    );
  });

  it("builds a table from evenly gapped rows", () => {
    assert.equal(
      ocrToHtml([[line("Name     Latency     Price"), line("Redis     1 ms     $10")]]),
      "<table><thead><tr><th>Name</th><th>Latency</th><th>Price</th></tr></thead>" +
        "<tbody><tr><td>Redis</td><td>1 ms</td><td>$10</td></tr></tbody></table>",
    );
  });

  it("reads two columns of prose one after the other", () => {
    assert.equal(
      ocrToHtml([
        [
          line("One codebase and one deploy, easy     Many services deployed alone, so"),
          line("to debug and cheap while it is small.     teams move on their own schedule."),
        ],
      ]),
      "<p>One codebase and one deploy, easy to debug and cheap while it is small.</p>" +
        "<p>Many services deployed alone, so teams move on their own schedule.</p>",
    );
  });

  it("returns nothing for noise or a stray word", () => {
    assert.equal(ocrToHtml([[line("~ |. x", 0, 80)]]), "");
    assert.equal(ocrToHtml([[line("barely legible words here", 0, 20)]]), "");
    assert.equal(ocrToHtml([[line("SALE")]]), "");
  });
});
