/**
 * Where text read from an image lives in an article: a marked quote placed
 * right after the image. It is part of the body, so it can be searched,
 * highlighted, narrated and summarised like any other text.
 *
 * `withoutImageText` is the exact inverse of `addImageText`, which lets a save
 * recognise a client echoing the body it had before the images were read.
 */

export const IMAGE_TEXT_OPENING = "<blockquote><p><strong>Text in image</strong></p>";
/** The inside is built by `ocrToHtml`, which never nests a quote. */
const BLOCK = /<blockquote><p><strong>Text in image<\/strong><\/p>[\s\S]*?<\/blockquote>/g;

/** Stands before the first image not yet read, when one go wasn't enough for all. */
export const UNREAD_IMAGES_NOTE =
  "<blockquote><p><em>Images below this point have not been read yet.</em></p></blockquote>";

/**
 * Mark image text for styling. Added when shown: stored bodies carry no
 * classes, and a post's own quotes can open the same way.
 */
export function markImageText(contentHtml: string): string {
  return contentHtml.replaceAll(
    IMAGE_TEXT_OPENING,
    IMAGE_TEXT_OPENING.replace("<blockquote>", '<blockquote class="image-text">'),
  );
}

export function hasImageText(contentHtml: string): boolean {
  return contentHtml.includes(IMAGE_TEXT_OPENING);
}

/** Whether there are images still waiting for their turn. */
export function canReadImages(contentHtml: string): boolean {
  if (!/<img\b/i.test(contentHtml)) return false;
  return contentHtml.includes(UNREAD_IMAGES_NOTE) || !hasImageText(contentHtml);
}

export function withoutImageText(contentHtml: string): string {
  return contentHtml.replaceAll(UNREAD_IMAGES_NOTE, "").replace(BLOCK, "");
}
