import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addImageText } from "../src/lib/add-image-text.ts";
import { sanitizeHtml } from "../src/lib/sanitize-html.server.ts";
import { hasImageText, withoutImageText } from "../src/lib/image-text.ts";
import { onSave } from "../src/lib/tidy-state.ts";

/** As stored: every saved body has been through the sanitizer. */
const BODY = sanitizeHtml(
  '<p>Look &amp; see.</p><figure><img src="https://a.test/1.png?x=1&amp;y=2" alt="Posted image"></figure><p>After.</p>',
  "https://a.test/",
);
const TEXTS = new Map([["https://a.test/1.png?x=1&y=2", "<p>Words in the picture</p>"]]);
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
    assert.equal(addImageText(BODY, new Map()), BODY);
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
});
