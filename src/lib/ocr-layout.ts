import { xmlEscape } from "./xml.ts";

/**
 * Turn the lines OCR found in an image into HTML. Tesseract only returns text
 * and positions, so structure is inferred from them: bullets become lists,
 * wide gaps become a table or two columns, and code keeps its indentation.
 * Tested in tests/ocr-layout.test.mjs.
 */

/** One recognised line: its text (spacing preserved), confidence and edges. */
export type OcrLine = {
  text: string;
  confidence: number;
  x0: number;
  x1: number;
  y0?: number;
  y1?: number;
};
export type OcrParagraph = OcrLine[];

/** Lines read with less confidence than this are noise (textures, icons). */
const MIN_LINE_CONFIDENCE = 45;
/** An image needs this many real words before its text is worth showing. */
const MIN_WORDS = 3;

/** What it takes for an image to count as mostly text. */
const TEXT_FIRST = { words: 20, confidence: 80, coverage: 0.2 };

const BULLET = /^\s*(?:[•·‣◦▪●«»*+>-]|\d{1,2}[.)])\s+/;
const NUMBERED = /^\s*\d{1,2}[.)]\s+/;
const GAP = /\s{3,}/;

const cells = (line: OcrLine) => line.text.trim().split(GAP);

/** A list item's wrapped line: no marker of its own, and set in under the item's text. */
function continues(line: OcrLine, item: OcrLine): boolean {
  const charWidth = (item.x1 - item.x0) / item.text.trim().length;
  return !BULLET.test(line.text) && line.x0 - item.x0 > charWidth * 1.2;
}

/** The list item that `lines` end inside, if they end inside one. */
function openItem(lines: OcrLine[]): OcrLine | null {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const item = lines[i]!;
    if (!BULLET.test(item.text)) continue;
    return lines.slice(i + 1).every((l) => continues(l, item)) ? item : null;
  }
  return null;
}

/** Code: several lines that end or start like statements rather than sentences. */
function looksLikeCode(lines: OcrLine[]): boolean {
  if (lines.length < 2) return false;
  const codey = lines.filter((l) =>
    /[{};]\s*$|\)\s*:?\s*$|^\s*(def|class|const|let|var|function|import|return|if|for|while|SELECT)\b.*[(){}=:;]|=>|==|^\s*(#|\/\/|\$ )|^\s*<\/?\w+[^>]*>/.test(
      l.text,
    ),
  );
  return codey.length >= Math.max(2, lines.length * 0.4);
}

function codeHtml(lines: OcrLine[]): string {
  const widths = lines
    .filter((l) => l.text.trim().length > 3)
    .map((l) => (l.x1 - l.x0) / l.text.trim().length)
    .sort((a, b) => a - b);
  const charWidth = widths[Math.floor(widths.length / 2)] || 1;
  const left = Math.min(...lines.map((l) => l.x0));
  const indents = lines.map((l) => Math.round((l.x0 - left) / charWidth));
  // Edges are only good to about a character: snap near misses to the indent step.
  const step = Math.min(...indents.filter((n) => n > 1));
  const snap = (n: number) => {
    const level = Math.round(n / step) * step;
    return Number.isFinite(step) && Math.abs(n - level) <= 1 ? level : n;
  };
  const body = lines.map((l, i) => " ".repeat(snap(indents[i]!)) + l.text.trim()).join("\n");
  return `<pre><code>${xmlEscape(body)}</code></pre>`;
}

const paragraphHtml = (lines: string[]) =>
  lines.length ? `<p>${xmlEscape(lines.join(" ").replace(/\s+/g, " "))}</p>` : "";

function tableHtml(rows: string[][]): string {
  const [head, ...body] = rows;
  const row = (cols: string[], tag: "th" | "td") =>
    `<tr>${cols.map((c) => `<${tag}>${xmlEscape(c)}</${tag}>`).join("")}</tr>`;
  return `<table><thead>${row(head!, "th")}</thead><tbody>${body.map((r) => row(r, "td")).join("")}</tbody></table>`;
}

/** Rows with the same number of gaps: a table, or prose set in columns. */
function gappedHtml(rows: string[][]): string {
  const lengths = rows
    .flat()
    .map((c) => c.length)
    .sort((a, b) => a - b);
  // The median, so a heading or a short last line doesn't make prose look tabular.
  if (rows[0]!.length === 2 && lengths[Math.floor(lengths.length / 2)]! > 20) {
    // Two columns of prose: read down the first, then down the second.
    return [0, 1].map((i) => paragraphHtml(rows.map((r) => r[i]!))).join("");
  }
  return tableHtml(rows);
}

function proseHtml(lines: OcrLine[]): string {
  let html = "";
  let plain: string[] = [];
  let items: string[] = [];
  /** The first number of an ordered list; null for bullets. */
  let start: number | null = null;
  let item: OcrLine | null = null;
  const flushPlain = () => {
    html += paragraphHtml(plain);
    plain = [];
  };
  const flushList = () => {
    if (items.length) {
      const tag = start === null ? "ul" : "ol";
      // A list broken by other text, or cut from a longer one, keeps its numbers.
      const from = start !== null && start !== 1 ? ` start="${start}"` : "";
      html += `<${tag}${from}>${items.map((i) => `<li>${xmlEscape(i)}</li>`).join("")}</${tag}>`;
    }
    items = [];
    item = null;
  };
  for (let i = 0; i < lines.length;) {
    const columns = cells(lines[i]!).length;
    let end = i + 1;
    while (columns > 1 && end < lines.length && cells(lines[end]!).length === columns) end += 1;
    if (columns > 1 && end - i > 1) {
      flushPlain();
      flushList();
      // A short last line of two-column prose has text in one column only.
      html += gappedHtml(lines.slice(i, end).map(cells));
      i = end;
      continue;
    }
    const text = lines[i]!.text.trim().replace(/\s+/g, " ");
    if (BULLET.test(text)) {
      flushPlain();
      if (!items.length) start = NUMBERED.test(text) ? parseInt(text, 10) : null;
      items.push(text.replace(BULLET, ""));
      item = lines[i]!;
    } else if (item && continues(lines[i]!, item)) {
      items[items.length - 1] += ` ${text}`;
    } else {
      flushList();
      plain.push(text);
    }
    i += 1;
  }
  flushPlain();
  flushList();
  return html;
}

const readable = (paragraphs: OcrParagraph[]) =>
  paragraphs
    .map((p) => p.filter((l) => l.confidence >= MIN_LINE_CONFIDENCE && l.text.trim()))
    .filter((p) => p.length);

/**
 * Whether the text stands in for the image, as in a screenshot of a post or of
 * code: plenty of words, read with confidence, filling much of the picture.
 */
export function isMostlyText(paragraphs: OcrParagraph[], imageArea: number): boolean {
  const lines = readable(paragraphs).flat();
  let words = 0;
  let chars = 0;
  let confidence = 0;
  let area = 0;
  for (const l of lines) {
    const length = l.text.trim().length;
    words += l.text.match(/\p{L}{2,}/gu)?.length ?? 0;
    chars += length;
    confidence += l.confidence * length;
    area += (l.x1 - l.x0) * ((l.y1 ?? 0) - (l.y0 ?? 0));
  }
  return (
    words >= TEXT_FIRST.words &&
    confidence / chars >= TEXT_FIRST.confidence &&
    area / imageArea >= TEXT_FIRST.coverage
  );
}

/** The image's text as HTML, or "" when there is nothing worth showing. */
export function ocrToHtml(paragraphs: OcrParagraph[]): string {
  const kept = readable(paragraphs);
  const lines = kept.flat();
  const words = lines
    .map((l) => l.text)
    .join(" ")
    .match(/\p{L}{2,}/gu);
  if ((words?.length ?? 0) < MIN_WORDS) return "";
  // Code is judged over the whole image: its blank lines split paragraphs.
  if (looksLikeCode(lines)) return codeHtml(lines);
  // Neighbouring one-line paragraphs belong together (list items, table rows).
  const merged: OcrLine[][] = [];
  for (const p of kept) {
    const last = merged.at(-1);
    const item = last && openItem(last);
    const sameList = item && (BULLET.test(p[0]!.text) || continues(p[0]!, item));
    const sameTable = last && cells(last.at(-1)!).length > 1 && cells(p[0]!).length > 1;
    if (last && (sameList || sameTable)) last.push(...p);
    else merged.push([...p]);
  }
  return merged.map(proseHtml).join("");
}
