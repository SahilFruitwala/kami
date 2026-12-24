/**
 * RFCs and Internet-Drafts in the IETF's HTML (made by xml2rfc; rfc-editor.org,
 * ietf.org and the IETF Datatracker). Scored like a blog post, RFC 9110 came
 * out as one of its 200 sections, and others lost their section titles, cross
 * references and contributors' names. The markup has been stable since 2019, so
 * we take the document whole and leave out only what surrounds it.
 *
 * Older RFCs are one long <pre> and already read well.
 */

type Doc = Document;

/** Running header, table of contents, ¶ links, and what becomes the title and byline. */
const NOT_BODY =
  "script, .ears, .document-information, #toc, .toplink, .pilcrow, h1#rfcnum, h1#title, br.noprint";

export type RfcExtract = {
  contentHtml: string;
  title: string;
  author: string;
  published: string;
};

const words = (el: Element) => (el.textContent || "").split(/\s+/).filter(Boolean).length;

const text = (el: Element | null | undefined) =>
  (el?.textContent || "").replace(/\s+/g, " ").trim();

/** The whole document, or null when it isn't one or much of it would be lost. May change `document`. */
export function extractRfc(document: Doc): RfcExtract | null {
  if (!document.querySelector("#identifiers") || !document.querySelector("h1#title")) return null;
  if (!document.querySelector('section[id^="section-"] a.pilcrow')) return null;
  const root = document.querySelector(".rfchtml") ?? document.querySelector("body");
  if (!root) return null;

  const number = text(document.querySelector("h1#rfcnum"));
  const title = [number, text(document.querySelector("h1#title"))].filter(Boolean).join(": ");
  const author = Array.from(document.querySelectorAll("#identifiers .author-name"))
    .map((el) => text(el).replace(/, Ed\.$/, ""))
    .filter(Boolean)
    .join(", ");
  // "2021-05" is a month; Date reads it as the first.
  const published =
    document.querySelector("#identifiers time.published")?.getAttribute("datetime") || "";

  // What is left out is small, and never a section. Otherwise this isn't the
  // markup we know.
  const removed = Array.from(root.querySelectorAll(NOT_BODY));
  if (removed.some((el) => el.id !== "toc" && el.querySelector('section[id^="section-"]'))) {
    return null;
  }
  const before = words(root);
  for (const el of removed) el.remove();
  if (words(root) * 2 < before) return null;

  // Section titles link to themselves.
  for (const a of Array.from(root.querySelectorAll("a.selfRef"))) {
    a.replaceWith(document.createTextNode(a.textContent || ""));
  }

  // The sanitizer has no definition lists or captions and would run them into
  // the text around them.
  for (const dt of Array.from(root.querySelectorAll("dt"))) {
    const p = document.createElement("p");
    const strong = document.createElement("strong");
    while (dt.firstChild) strong.appendChild(dt.firstChild);
    p.appendChild(strong);
    dt.replaceWith(p);
  }
  for (const dd of Array.from(root.querySelectorAll("dd"))) {
    if (!dd.firstChild) {
      dd.remove();
      continue;
    }
    const div = document.createElement("div");
    while (dd.firstChild) div.appendChild(dd.firstChild);
    dd.replaceWith(div);
  }
  for (const caption of Array.from(root.querySelectorAll("table > caption"))) {
    const p = document.createElement("p");
    while (caption.firstChild) p.appendChild(caption.firstChild);
    caption.parentElement?.before(p);
    caption.remove();
  }

  return { contentHtml: root.innerHTML, title, author, published };
}
