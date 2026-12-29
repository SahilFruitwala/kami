/**
 * In the reader, show an image or the text read from it, not both. The body
 * holds both (see image-text.ts); this hides one side and adds the switch.
 * Tested in tests/image-text-switch.test.mjs.
 */

type View = "image" | "text";

/** What the reader picked, by the first image's `src`. Outlives a re-render. */
export type ImageViews = Map<string, View>;

type Group = { key: string; images: Element[]; blocks: Element[]; paired: boolean };

const SWITCH = "image-text-switch";
const groups = new WeakMap<Element, Group>();

const isBlock = (el: Element | null) => !!el?.matches("blockquote.image-text");

function show({ images, blocks, paired }: Group, control: Element, view: View) {
  for (const block of blocks) block.toggleAttribute("hidden", view === "image");
  // With an image that had no text in the group, hiding them would lose it.
  for (const img of images) img.toggleAttribute("hidden", paired && view === "text");
  for (const button of control.querySelectorAll("button")) {
    const own = button.getAttribute("data-view") as View;
    button.setAttribute("aria-pressed", String(own === view));
    if (!paired) {
      // One button: show the text under the images, or put it away.
      button.setAttribute("data-view", view === "text" ? "image" : "text");
      const label = view === "text" ? "Hide text" : "Show text";
      button.setAttribute("data-label", label);
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", "false");
    }
  }
}

function makeSwitch(document: Document, paired: boolean): Element {
  const control = document.createElement("div");
  control.setAttribute("class", SWITCH);
  control.setAttribute("role", "group");
  control.setAttribute("aria-label", "Image or its text");
  const options: [View, string][] = paired
    ? [
        ["image", "Image"],
        ["text", "Text"],
      ]
    : [["text", "Show text"]];
  for (const [view, label] of options) {
    const button = document.createElement("button");
    button.setAttribute("type", "button");
    button.setAttribute("data-view", view);
    button.setAttribute("data-label", label);
    button.setAttribute("aria-label", label);
    control.appendChild(button);
  }
  return control;
}

/** Add a switch to each image with text. Safe to run again on the same body. */
export function setUpImageText(root: Element, views: ImageViews): void {
  for (const first of root.querySelectorAll("blockquote.image-text")) {
    const anchor = first.previousElementSibling;
    // Only the first of a run of blocks, and only once.
    if (!anchor || isBlock(anchor) || anchor.previousElementSibling?.matches(`.${SWITCH}`))
      continue;
    const images = anchor.matches("img") ? [anchor] : Array.from(anchor.querySelectorAll("img"));
    if (!images.length) continue;
    const blocks = [first];
    while (isBlock(blocks.at(-1)!.nextElementSibling)) {
      blocks.push(blocks.at(-1)!.nextElementSibling!);
    }
    const paired = blocks.length >= images.length;
    const group = { key: images[0]!.getAttribute("src") ?? "", images, blocks, paired };
    if (paired) for (const block of blocks) block.setAttribute("data-paired", "");

    const control = makeSwitch(root.ownerDocument, paired);
    groups.set(control, group);
    anchor.parentNode!.insertBefore(control, anchor);

    const textFirst = paired && blocks.every((b) => b.getAttribute("data-image-text") === "first");
    // A highlight must not be hidden.
    const highlighted = blocks.some((b) => b.querySelector("mark"));
    show(group, control, views.get(group.key) ?? (textFirst || highlighted ? "text" : "image"));
  }
}

/** Handle a click on a switch. False when the click was on something else. */
export function chooseImageView(target: Element, views: ImageViews): boolean {
  const control = target.closest(`.${SWITCH}`);
  const group = control && groups.get(control);
  if (!control || !group) return false;
  const view = target.closest("button")?.getAttribute("data-view") as View | undefined;
  if (view) {
    views.set(group.key, view);
    show(group, control, view);
  }
  return true;
}
