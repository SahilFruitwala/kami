import { parseHTML } from "linkedom";
import { proxiedImageTarget } from "../image-url.ts";
import type { FetchedImage } from "../fetch-image.server.ts";
import { zip, type ZipEntry } from "./zip.server.ts";

/**
 * Turns a saved article into a one-chapter EPUB 3 for Kindle. The body is
 * re-serialized from the DOM through an allowlist, so the output is
 * well-formed XHTML whatever the stored HTML looks like. Images are embedded
 * (a Kindle never fetches them), up to a size budget; ones that can't be
 * loaded or that Kindle can't show fall back to their alt text.
 * Tested in tests/kindle.test.mjs.
 */

export type EpubArticle = {
  id: string;
  title: string;
  author: string;
  siteName: string;
  url: string;
  contentHtml: string;
  heroImage: string | null;
};

type Options = {
  loadImage: (target: string) => Promise<FetchedImage>;
  /** Total bytes of images to embed. */
  maxImageBytes: number;
  maxImages?: number;
  now?: Date;
};

/** What Send to Kindle converts reliably. WebP, AVIF and SVG are left out. */
const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
};

const TAGS = new Set(
  (
    "p h1 h2 h3 h4 h5 h6 blockquote pre code em strong b i u s sub sup small mark del ins " +
    "ul ol li dl dt dd table thead tbody tfoot tr th td caption figure figcaption br hr a span div"
  ).split(" "),
);
const VOID = new Set(["br", "hr"]);
const DROP = new Set(
  "script style noscript iframe object embed svg math form button input select textarea video audio template".split(
    " ",
  ),
);

// Characters XML 1.0 forbids even when escaped.
const ILLEGAL = new RegExp(
  "[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\uFFFE\\uFFFF]" +
    "|[\\uD800-\\uDBFF](?![\\uDC00-\\uDFFF])|(?<![\\uD800-\\uDBFF])[\\uDC00-\\uDFFF]",
  "g",
);

function esc(value: string): string {
  return value
    .replace(ILLEGAL, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function serialize(node: Node, images: Map<string, string>): string {
  if (node.nodeType === 3) return esc(node.textContent ?? "");
  if (node.nodeType !== 1) return "";
  const el = node as Element;
  const tag = el.localName.toLowerCase();
  if (DROP.has(tag)) return "";
  if (tag === "img") {
    const alt = el.getAttribute("alt") ?? "";
    const path = images.get(el.getAttribute("src") ?? "");
    if (path) return `<img src="${path}" alt="${esc(alt)}"/>`;
    return alt.trim() ? `<em>[Image: ${esc(alt.trim())}]</em>` : "";
  }
  const inner = Array.from(el.childNodes, (child) => serialize(child as Node, images)).join("");
  if (!TAGS.has(tag)) return inner;
  if (VOID.has(tag)) return `<${tag}/>`;
  let attrs = "";
  if (tag === "a") {
    const href = el.getAttribute("href") ?? "";
    if (/^(https?:|mailto:)/i.test(href)) attrs = ` href="${esc(href)}"`;
  }
  if (tag === "td" || tag === "th") {
    for (const name of ["colspan", "rowspan"]) {
      const value = el.getAttribute(name) ?? "";
      if (/^\d+$/.test(value)) attrs += ` ${name}="${value}"`;
    }
  }
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

async function embedImages(sources: string[], opts: Options) {
  const paths = new Map<string, string>();
  const entries: (ZipEntry & { mime: string })[] = [];
  const unique = [...new Set(sources)].slice(0, opts.maxImages ?? 40);
  let used = 0;
  // A few at a time, but kept in article order so the budget goes to the first images.
  for (let i = 0; i < unique.length && used < opts.maxImageBytes; i += 4) {
    const batch = unique.slice(i, i + 4);
    const loaded = await Promise.all(
      batch.map(async (src) => {
        const target = proxiedImageTarget(src);
        if (!target || !/^https?:\/\//i.test(target)) return null;
        return opts.loadImage(target).catch(() => null);
      }),
    );
    loaded.forEach((image, j) => {
      if (!image?.ok) return;
      const ext = IMAGE_TYPES[image.mime];
      if (!ext || used + image.bytes.byteLength > opts.maxImageBytes) return;
      used += image.bytes.byteLength;
      const path = `images/${entries.length + 1}.${ext}`;
      paths.set(batch[j], path);
      entries.push({ name: `OEBPS/${path}`, data: image.bytes, store: true, mime: image.mime });
    });
  }
  return { paths, entries };
}

const xhtml = (title: string, body: string) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>${body}</body>
</html>
`;

const STYLE = `img { max-width: 100%; height: auto; }
pre { white-space: pre-wrap; font-size: 0.85em; }
.byline { font-size: 0.85em; }
`;

const CONTAINER = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`;

export async function buildEpub(article: EpubArticle, opts: Options) {
  const { document } = parseHTML(`<!doctype html><html><body>${article.contentHtml}</body></html>`);
  const bodySources = Array.from(document.body.querySelectorAll("img"), (img) =>
    (img as Element).getAttribute("src"),
  ).filter((src): src is string => Boolean(src));
  const hero =
    article.heroImage && !/<img\b/i.test(article.contentHtml.slice(0, 1200))
      ? article.heroImage
      : null;
  const images = await embedImages(hero ? [hero, ...bodySources] : bodySources, opts);

  const title = article.title.trim() || "Untitled";
  const author = article.author.trim() || article.siteName.trim() || "Kami";
  const byline = [article.author, article.siteName].filter((s) => s.trim()).join(", ");
  const heroPath = hero ? images.paths.get(hero) : undefined;
  const source = /^https?:\/\//i.test(article.url)
    ? `<p class="byline"><a href="${esc(article.url)}">View original</a></p>`
    : "";
  const body =
    `<h1>${esc(title)}</h1>` +
    (byline ? `<p class="byline">${esc(byline)}</p>` : "") +
    source +
    (heroPath ? `<p><img src="${heroPath}" alt=""/></p>` : "") +
    serialize(document.body as unknown as Node, images.paths);

  const modified = (opts.now ?? new Date()).toISOString().replace(/\.\d+Z$/, "Z");
  const manifest = images.entries
    .map((e, i) => `<item id="img${i + 1}" href="${e.name.slice(6)}" media-type="${e.mime}"/>`)
    .join("\n");
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">kami:${esc(article.id)}</dc:identifier>
<dc:title>${esc(title)}</dc:title>
<dc:creator>${esc(author)}</dc:creator>
<dc:language>en</dc:language>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="article" href="article.xhtml" media-type="application/xhtml+xml"/>
<item id="style" href="style.css" media-type="text/css"/>
${manifest}
</manifest>
<spine><itemref idref="article"/></spine>
</package>
`;
  const nav = xhtml(
    title,
    `<nav epub:type="toc"><ol><li><a href="article.xhtml">${esc(title)}</a></li></ol></nav>`,
  );

  const text = (name: string, value: string): ZipEntry => ({
    name,
    data: Buffer.from(value, "utf8"),
  });
  return zip([
    { ...text("mimetype", "application/epub+zip"), store: true },
    text("META-INF/container.xml", CONTAINER),
    text("OEBPS/content.opf", opf),
    text("OEBPS/nav.xhtml", nav),
    text("OEBPS/article.xhtml", xhtml(title, body)),
    text("OEBPS/style.css", STYLE),
    ...images.entries,
  ]);
}

/** A file name for the article's EPUB: readable, and safe in headers and on disk. */
export function epubFileName(title: string): string {
  const base = title
    .replace(ILLEGAL, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${Array.from(base).slice(0, 100).join("").trim() || "article"}.epub`;
}
