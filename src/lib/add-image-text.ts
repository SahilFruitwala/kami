import { parseHTML } from "linkedom";
import {
  IMAGE_TEXT_OPENING,
  isImageText,
  TEXT_FIRST_OPENING,
  UNREAD_IMAGES_NOTE,
} from "./image-text.ts";

/** Elements an image's text can't sit inside, so it goes after them instead. */
const KEEP_OUTSIDE = new Set(
  "A B BLOCKQUOTE CODE EM FIGURE H1 H2 H3 H4 H5 H6 I LI OL P PRE SPAN STRONG TABLE TBODY TD TH THEAD TR UL".split(
    " ",
  ),
);

/** What one go at an article's images found. */
export type ImageReading = {
  /** An image's `src` to the HTML of the text read from it. */
  texts: ReadonlyMap<string, string>;
  /** The `src`s of images that are mostly text. */
  textFirst?: ReadonlySet<string>;
  /** The `src` of the first image there was no time or room for, if any. */
  unreadFrom: string | null;
};

/** The top-level (or `div`-level) element an image's text goes next to. */
function anchor(img: Element, root: Element): Element {
  let target = img;
  while (target.parentElement !== root && KEEP_OUTSIDE.has(target.parentElement!.tagName)) {
    target = target.parentElement!;
  }
  return target;
}

export function addImageText(
  contentHtml: string,
  { texts, textFirst, unreadFrom }: ImageReading,
): string {
  const body = contentHtml.replaceAll(UNREAD_IMAGES_NOTE, "");
  if (!texts.size && unreadFrom === null) return body;
  const { document } = parseHTML(`<div id="root">${body}</div>`);
  const root = document.getElementById("root")!;
  const images = Array.from(root.querySelectorAll("img"));
  const make = (html: string) => {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    return holder.firstElementChild!;
  };
  for (const img of images) {
    const src = img.getAttribute("src") ?? "";
    const text = texts.get(src);
    if (!text) continue;
    const opening = textFirst?.has(src) ? TEXT_FIRST_OPENING : IMAGE_TEXT_OPENING;
    const block = make(`${opening}${text}</blockquote>`);
    // After any text already there, so several images keep their reading order.
    let after = anchor(img, root);
    let present = false;
    while (isImageText(after.nextElementSibling?.outerHTML ?? "")) {
      after = after.nextElementSibling!;
      present ||= after.outerHTML === block.outerHTML;
    }
    if (!present) after.parentNode!.insertBefore(block, after.nextSibling);
  }
  const unread = images.find((img) => img.getAttribute("src") === unreadFrom);
  if (unread) {
    const target = anchor(unread, root);
    target.parentNode!.insertBefore(make(UNREAD_IMAGES_NOTE), target);
  }
  return root.innerHTML;
}
