import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addImageText } from "../src/lib/add-image-text.ts";
import { sanitizeHtml } from "../src/lib/sanitize-html.server.ts";
import {
  canReadImages,
  hasImageText,
  UNREAD_IMAGES_NOTE,
  withoutImageText,
} from "../src/lib/image-text.ts";
import { onSave } from "../src/lib/tidy-state.ts";

/** As stored: every saved body has been through the sanitizer. */
const BODY = sanitizeHtml(
  '<p>Look &amp; see.</p><figure><img src="https://a.test/1.png?x=1&amp;y=2" alt="Posted image"></figure><p>After.</p>',
  "https://a.test/",
);
const TEXTS = {
  texts: new Map([["https://a.test/1.png?x=1&y=2", "<p>Words in the picture</p>"]]),
  unreadFrom: null,
};
const NOTHING = { texts: new Map(), unreadFrom: null };
const BLOCK =
  "<blockquote><p><strong>Text in image</strong></p><p>Words in the picture</p></blockquote>";

describe("addImageText", () => {
  it("puts the text right after the image's figure", () => {
    assert.equal(addImageText(BODY, TEXTS), BODY.replace("</figure>", `</figure>${BLOCK}`));
  });

  it("goes after a paragraph or quote holding the image, never inside", () => {
    const quoted = sanitizeHtml(
      '<blockquote><p><img src="https://a.test/1.png?x=1&amp;y=2"></p></blockquote>',
      "https://a.test/",
    );
    assert.equal(addImageText(quoted, TEXTS), `${quoted}${BLOCK}`);
  });

  it("adds nothing twice, and nothing without text", () => {
    const once = addImageText(BODY, TEXTS);
    assert.equal(addImageText(once, TEXTS), once);
    assert.equal(addImageText(BODY, NOTHING), BODY);
    assert.equal(hasImageText(BODY), false);
  });

  it("is exactly undone by withoutImageText", () => {
    assert.equal(withoutImageText(addImageText(BODY, TEXTS)), BODY);
  });

  it("survives a client echoing the body from before the text was read", () => {
    const stored = {
      contentHtml: addImageText(BODY, TEXTS),
      originalHtml: null,
      tidyState: "tidied",
    };
    assert.equal(onSave(stored, BODY), stored);
  });

  it("marks where a go stopped, and carries on from there", () => {
    const two = sanitizeHtml(
      '<figure><img src="https://a.test/1.png"></figure><figure><img src="https://a.test/2.png"></figure>',
      "https://a.test/",
    );
    const read = (n, unreadFrom) => ({
      texts: new Map([[`https://a.test/${n}.png`, `<p>Picture ${n}</p>`]]),
      unreadFrom,
    });
    const part = addImageText(two, read(1, "https://a.test/2.png"));
    assert.ok(part.indexOf("Picture 1") < part.indexOf(UNREAD_IMAGES_NOTE));
    assert.ok(part.indexOf(UNREAD_IMAGES_NOTE) < part.indexOf("2.png"));
    assert.equal(canReadImages(part), true);

    const all = addImageText(part, read(2, null));
    assert.equal(all.includes(UNREAD_IMAGES_NOTE), false);
    assert.equal(canReadImages(all), false);
    assert.equal(withoutImageText(all), two);
    // A client still holding the half-read body must not undo the rest.
    const stored = { contentHtml: all, originalHtml: null, tidyState: "tidied" };
    assert.equal(onSave(stored, part), stored);
  });
});
