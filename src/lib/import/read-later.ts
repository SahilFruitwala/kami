import { readTable } from "./common.ts";
import { parseInstapaperCsv } from "./instapaper.ts";
import { parseMatter } from "./matter.ts";
import { looksLikeOmnivore, parseOmnivoreJson } from "./omnivore.ts";
import { parsePocketCsv, parsePocketHtml } from "./pocket.ts";
import type { ParsedReadLater, ReadLaterSource } from "./types.ts";
import { baseName, isZip, unzipText } from "./zip.ts";

/** Which app a CSV came from, by its header (null when it matches none). */
export function detectCsvSource(csv: string): ReadLaterSource | null {
  const header = new Set(readTable(csv).header);
  if (header.has("url") && header.has("time_added")) return "pocket";
  if (
    header.has("url") &&
    header.has("folder") &&
    (header.has("timestamp") || header.has("selection"))
  ) {
    return "instapaper";
  }
  if (
    header.has("url") &&
    (header.has("file id") || header.has("in queue") || header.has("last interaction date"))
  ) {
    return "matter";
  }
  return null;
}

function parseCsvText(csv: string): ParsedReadLater {
  const source = detectCsvSource(csv);
  if (source === "pocket") return parsePocketCsv(csv);
  if (source === "instapaper") return parseInstapaperCsv(csv);
  if (source === "matter") return parseMatter({ history: csv });
  const header = new Set(readTable(csv).header);
  if (header.has("highlight") || header.has("highlights")) {
    throw new Error("That's Matter's highlights file. Pick _matter_history.csv or the whole zip.");
  }
  throw new Error(
    "Couldn't tell which app that CSV came from. Expected a Pocket, Instapaper or Matter export.",
  );
}

const isHistory = (path: string) => baseName(path).toLowerCase() === "_matter_history.csv";
const isHighlights = (path: string) => baseName(path).toLowerCase() === "_matter_highlights.csv";
const isOmnivoreMeta = (path: string) => /^metadata.*\.json$/i.test(baseName(path));
const isContent = (path: string) => /^content_.*\.html?$/i.test(baseName(path));
const isTable = (path: string) => /\.(csv|html?)$/i.test(path);

function parseZip(bytes: Uint8Array): ParsedReadLater {
  const entries = unzipText(
    bytes,
    (path) =>
      isHistory(path) ||
      isHighlights(path) ||
      isOmnivoreMeta(path) ||
      isContent(path) ||
      isTable(path),
  );
  const paths = [...entries.keys()];

  const history = paths.find(isHistory);
  if (history) {
    const highlights = paths.find(isHighlights);
    const contents = new Map(
      paths.filter(isContent).map((path) => [baseName(path), entries.get(path)!] as const),
    );
    return parseMatter({
      history: entries.get(history)!,
      highlights: highlights ? entries.get(highlights) : undefined,
      contents,
    });
  }

  const meta = paths.filter(isOmnivoreMeta);
  if (meta.length > 0) return parseOmnivoreJson(meta.map((path) => entries.get(path)!));

  // Letterboxd's zip shares the .csv extension with the rest: point people the right way.
  if (paths.some((p) => /^(ratings|watched|watchlist)\.csv$/i.test(baseName(p)))) {
    throw new Error("That looks like a Letterboxd export. Use Import Letterboxd… instead.");
  }

  for (const path of paths) {
    if (isContent(path)) continue;
    const text = entries.get(path)!;
    if (/\.csv$/i.test(path)) {
      if (detectCsvSource(text)) return parseCsvText(text);
    } else if (/<a\s[^>]*href/i.test(text)) return parsePocketHtml(text);
  }
  throw new Error("No Pocket, Instapaper, Matter or Omnivore export found in that zip.");
}

/** Parse a picked read-later file (CSV, Pocket HTML, Omnivore JSON or a zip of those). */
export function parseReadLaterFile(name: string, bytes: Uint8Array): ParsedReadLater {
  if (isZip(name, bytes)) return parseZip(bytes);
  const text = new TextDecoder().decode(bytes);
  const head = text.trimStart();
  if (/\.html?$/i.test(name) || /^<(!doctype|html|dl|h1|a)\b/i.test(head)) {
    return parsePocketHtml(text);
  }
  if (/\.json$/i.test(name) || head.startsWith("[") || head.startsWith("{")) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("That JSON file couldn't be read.");
    }
    if (!looksLikeOmnivore(json)) throw new Error("That doesn't look like an Omnivore export.");
    return parseOmnivoreJson([text]);
  }
  return parseCsvText(text);
}
