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

export function hasImageText(contentHtml: string): boolean {
  return contentHtml.includes(IMAGE_TEXT_OPENING);
}

export function withoutImageText(contentHtml: string): string {
  return contentHtml.replace(BLOCK, "");
}
