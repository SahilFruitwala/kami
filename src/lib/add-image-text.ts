import { parseHTML } from "linkedom";
import { hasImageText, IMAGE_TEXT_OPENING } from "./image-text.ts";

/** Elements an image's text can't sit inside, so it goes after them instead. */
const KEEP_OUTSIDE = new Set(
  "A B BLOCKQUOTE CODE EM FIGURE H1 H2 H3 H4 H5 H6 I LI OL P PRE SPAN STRONG TABLE TBODY TD TH THEAD TR UL".split(
    " ",
  ),
);

/** `texts` maps an image's `src` to the HTML of the text read from it. */
export function addImageText(contentHtml: string, texts: ReadonlyMap<string, string>): string {
  if (!texts.size || hasImageText(contentHtml)) return contentHtml;
  const { document } = parseHTML(`<div id="root">${contentHtml}</div>`);
  const root = document.getElementById("root")!;
  const placed = new Map<Element, Element>();
  let added = false;
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const text = texts.get(img.getAttribute("src") ?? "");
    if (!text) continue;
    let target: Element = img;
    while (target.parentElement !== root && KEEP_OUTSIDE.has(target.parentElement!.tagName)) {
      target = target.parentElement!;
    }
    const holder = document.createElement("div");
    holder.innerHTML = `${IMAGE_TEXT_OPENING}${text}</blockquote>`;
    const block = holder.firstElementChild!;
    // Several images in one element keep their reading order.
    const after = placed.get(target) ?? target;
    after.parentNode!.insertBefore(block, after.nextSibling);
    placed.set(target, block);
    added = true;
  }
  return added ? root.innerHTML : contentHtml;
}
