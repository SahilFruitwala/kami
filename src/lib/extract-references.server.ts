/**
 * Repairs made to a page before Defuddle or Readability reads it. None changes a
 * word: they only stop markup the extractors misread from costing us text.
 */

type Doc = Document;

/** A link whose text is only a symbol (¶, #, ↩) is decoration. */
const hasWords = (value: string) => /[\p{L}\p{N}]/u.test(value);

/**
 * Defuddle deletes in-page links whose class contains "ref", meant for footnote
 * markers. Specifications and documentation (RFCs, Internet-Drafts, Quarto,
 * Sphinx) use such classes for cross references and section titles, so "see
 * Section 3" became "see ". Without the class the link stays.
 */
function keepCrossReferences(document: Doc) {
  for (const a of Array.from(document.querySelectorAll('a[href^="#"][class*="ref" i]'))) {
    const label = (a.textContent || "").trim();
    if (!hasWords(label)) continue;
    // Footnote markers, "3" or "[3]", which Defuddle knows how to number. It
    // would delete one with any other label, so those stay links.
    if (/^\W*\d{1,3}\W*$/.test(label)) continue;
    a.removeAttribute("class");
  }
}

/** The links Sphinx (`headerlink`) and Python's PEPs (`toc-backref`) put in headings. */
const DOC_HEADING_LINK = 'a.headerlink[href^="#"], a.toc-backref[href^="#"]';

/**
 * Documentation gives each section an id made from its title, and a heading
 * that links to it. Defuddle drops anything named "comments" or "related", by id
 * or by title, so a chapter called Comments or Related Work vanished. Only the
 * link classes documentation tools write count: blogs link the heading of their
 * comments box to itself too. The links become plain text, since Defuddle drops
 * them, title and all.
 */
function keepNamedSections(document: Doc) {
  for (const a of Array.from(document.querySelectorAll(DOC_HEADING_LINK))) {
    const heading = a.parentElement;
    if (!heading || !/^H[1-6]$/i.test(heading.tagName)) continue;
    const section = heading.parentElement;
    if (section?.id && a.getAttribute("href") === `#${section.id}`) {
      section.removeAttribute("id");
      // Also a name both extractors trust, as the title alone can condemn it.
      // The sanitizer drops it with every other class.
      section.setAttribute("class", "content");
    }
    if (hasWords(a.textContent || "")) {
      a.replaceWith(document.createTextNode(a.textContent || ""));
    }
  }
}

/**
 * reStructuredText footnotes (Sphinx documentation, Python's PEPs). Defuddle
 * dropped the [1] markers, and took ordinary paragraphs holding one for the
 * notes themselves, moving them to the end of the page. Written out as plain
 * superscripts and paragraphs, both stay where the author put them.
 */
function plainDocutilsFootnotes(document: Doc) {
  for (const ref of Array.from(document.querySelectorAll("a.footnote-reference"))) {
    const sup = document.createElement("sup");
    sup.textContent = (ref.textContent || "").trim();
    ref.replaceWith(sup);
  }
  for (const note of Array.from(document.querySelectorAll('aside.footnote[role="doc-footnote"]'))) {
    const label = note.querySelector(".label");
    const sup = document.createElement("sup");
    sup.textContent = (label?.textContent || "").replace(/\s+/g, "");
    label?.remove();
    const body = document.createElement("div");
    const only = note.children.length === 1 ? note.firstElementChild : null;
    const source = only?.tagName.toUpperCase() === "DD" ? only : note;
    if (source.querySelector("p")) {
      while (source.firstChild) body.appendChild(source.firstChild);
    } else {
      const p = document.createElement("p");
      while (source.firstChild) p.appendChild(source.firstChild);
      body.appendChild(p);
    }
    const first = body.querySelector("p");
    if (first && sup.textContent) {
      first.insertBefore(document.createTextNode(" "), first.firstChild);
      first.insertBefore(sup, first.firstChild);
    }
    note.replaceWith(body);
  }
  for (const list of Array.from(document.querySelectorAll("aside.footnote-list"))) {
    const div = document.createElement("div");
    while (list.firstChild) div.appendChild(list.firstChild);
    list.replaceWith(div);
  }
}

export function repairReferences(document: Doc) {
  plainDocutilsFootnotes(document);
  keepNamedSections(document);
  keepCrossReferences(document);
}
