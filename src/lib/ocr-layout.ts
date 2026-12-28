import { xmlEscape } from "./xml.ts";

/**
 * Turn the lines OCR found in an image into HTML. Tesseract only returns text
 * and positions, so structure is inferred from them: bullets become lists,
 * wide gaps become a table or two columns, and code keeps its indentation.
 * Tested in tests/ocr-layout.test.mjs.
 */

/** One recognised line: its text (spacing preserved), confidence and left/right edges. */
export type OcrLine = { text: string; confidence: number; x0: number; x1: number };
export type OcrParagraph = OcrLine[];

/** Lines read with less confidence than this are noise (textures, icons). */
const MIN_LINE_CONFIDENCE = 45;
/** An image needs this many real words before its text is worth showing. */
const MIN_WORDS = 3;

const BULLET = /^\s*(?:[•·‣◦▪●«»*+>-]|\d{1,2}[.)])\s+/;
const NUMBERED = /^\s*\d{1,2}[.)]\s+/;
const GAP = /\s{3,}/;

const cells = (line: OcrLine) => line.text.trim().split(GAP);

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
  let ordered = false;
  const flushPlain = () => {
    html += paragraphHtml(plain);
    plain = [];
  };
  const flushList = () => {
    if (items.length) {
      const tag = ordered ? "ol" : "ul";
      html += `<${tag}>${items.map((i) => `<li>${xmlEscape(i)}</li>`).join("")}</${tag}>`;
    }
    items = [];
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
      if (!items.length) ordered = NUMBERED.test(text);
      items.push(text.replace(BULLET, ""));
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

/** The image's text as HTML, or "" when there is nothing worth showing. */
export function ocrToHtml(paragraphs: OcrParagraph[]): string {
  const kept = paragraphs
    .map((p) => p.filter((l) => l.confidence >= MIN_LINE_CONFIDENCE && l.text.trim()))
    .filter((p) => p.length);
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
    const joins = (l: OcrLine) => BULLET.test(l.text) || cells(l).length > 1;
    if (last && joins(last.at(-1)!) && joins(p[0]!)) last.push(...p);
    else merged.push([...p]);
  }
  return merged.map(proseHtml).join("");
}
