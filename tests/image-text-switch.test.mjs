import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { addImageText } from "../src/lib/add-image-text.ts";
import { chooseImageView, setUpImageText } from "../src/lib/image-text-switch.ts";
import { hasImageText, markImageText, withoutImageText } from "../src/lib/image-text.ts";
import { sanitizeHtml } from "../src/lib/sanitize-html.server.ts";

const src = (n) => `https://a.test/${n}.png`;
const BODY = sanitizeHtml(`<figure><img src="${src(1)}"></figure><p>After.</p>`, "https://a.test/");

function render(body, texts, textFirst = [], views = new Map()) {
  const html = addImageText(body, {
    texts: new Map(texts.map((n) => [src(n), `<p>Picture ${n}</p>`])),
    textFirst: new Set(textFirst.map(src)),
    unreadFrom: null,
  });
  const { document } = parseHTML(`<div id="root">${markImageText(html)}</div>`);
  const root = document.getElementById("root");
  setUpImageText(root, views);
  const hidden = (selector) =>
    [...root.querySelectorAll(selector)].map((el) => el.hasAttribute("hidden"));
  const click = (label) =>
    chooseImageView(root.querySelector(`button[aria-label="${label}"]`), views);
  return {
    html,
    root,
    views,
    click,
    images: () => hidden("img"),
    texts: () => hidden("blockquote"),
  };
}

describe("setUpImageText", () => {
  it("shows the image, and swaps to the text on request", () => {
    const view = render(BODY, [1]);
    assert.deepEqual([view.images(), view.texts()], [[false], [true]]);
    assert.equal(view.click("Text"), true);
    assert.deepEqual([view.images(), view.texts()], [[true], [false]]);
    view.click("Image");
    assert.deepEqual([view.images(), view.texts()], [[false], [true]]);
  });

  it("opens a mostly-text image as text, unless the reader chose otherwise", () => {
    assert.deepEqual(render(BODY, [1], [1]).images(), [true]);
    assert.deepEqual(render(BODY, [1], [1], new Map([[src(1), "image"]])).images(), [false]);
  });

  it("adds one switch however often it runs, with no text of its own", () => {
    const { root, views } = render(BODY, [1]);
    const before = root.textContent;
    setUpImageText(root, views);
    assert.equal(root.querySelectorAll(".image-text-switch").length, 1);
    assert.equal(root.textContent, before);
  });

  it("never hides an image that had no text", () => {
    const two = sanitizeHtml(
      `<p><img src="${src(1)}"><img src="${src(2)}"></p>`,
      "https://a.test/",
    );
    const view = render(two, [1], [1]);
    assert.deepEqual([view.images(), view.texts()], [[false, false], [true]]);
    view.click("Show text");
    assert.deepEqual([view.images(), view.texts()], [[false, false], [false]]);
    view.click("Hide text");
    assert.deepEqual(view.texts(), [true]);
  });

  it("keeps the text-first marker through an import, and removes its block", () => {
    const { html } = render(BODY, [1], [1]);
    assert.equal(sanitizeHtml(html, "https://a.test/"), html);
    assert.equal(hasImageText(html), true);
    assert.equal(withoutImageText(html), BODY);
  });
});
