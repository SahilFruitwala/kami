import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isMostlyText, ocrToHtml } from "../src/lib/ocr-layout.ts";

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

  it("keeps wrapped lines inside their list item", () => {
    assert.equal(
      ocrToHtml([
        [line("1. Keep one owner for every"), line("problem you have.", 3)],
        [line("2. Release every week.")],
      ]),
      "<ol><li>Keep one owner for every problem you have.</li><li>Release every week.</li></ol>",
    );
  });

  it("keeps the numbers of a list broken by other text", () => {
    assert.equal(
      ocrToHtml([[line("1. Plan it"), line("Take an hour."), line("2. Do it")]]),
      '<ol><li>Plan it</li></ol><p>Take an hour.</p><ol start="2"><li>Do it</li></ol>',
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

describe("isMostlyText", () => {
  /** A screenshot's line: 600 wide, 40 tall. */
  const row = (confidence = 92) => ({
    text: "these are five plain words",
    confidence,
    x0: 0,
    x1: 600,
    y0: 0,
    y1: 40,
  });
  const rows = (n, confidence) => [Array.from({ length: n }, () => row(confidence))];

  it("is true for confident text that fills the picture", () => {
    assert.equal(isMostlyText(rows(6), 800 * 600), true);
  });

  it("is false for a few words, a doubtful read, or text in a corner", () => {
    assert.equal(isMostlyText(rows(2), 800 * 200), false);
    assert.equal(isMostlyText(rows(6, 70), 800 * 600), false);
    assert.equal(isMostlyText(rows(6), 2000 * 2000), false);
  });
});
