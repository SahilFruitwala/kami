import {
  compact,
  falsy,
  finishLinks,
  parseTimestamp,
  readTable,
  splitList,
  truthy,
} from "./common.ts";
import type { ImportHighlight, ImportLink, ParsedReadLater } from "./types.ts";

const titleKey = (title: string) => title.trim().toLowerCase().replace(/\s+/g, " ");

/** Highlights keyed by lower-cased article title (Matter's highlight rows carry no id). */
function readHighlights(csv: string): Map<string, ImportHighlight[]> {
  const table = readTable(csv);
  const out = new Map<string, ImportHighlight[]>();
  for (const row of table.rows) {
    const title = table.get(row, "title", "article title", "article");
    const text = table.get(row, "highlight", "highlights", "highlighted text", "text", "quote");
    if (!title || !text) continue;
    const list = out.get(titleKey(title)) ?? [];
    list.push(
      compact({
        text,
        note: table.get(row, "note", "notes", "annotation", "comment"),
        createdAt: parseTimestamp(
          table.get(row, "date", "created at", "highlight date", "highlighted at", "timestamp"),
        ),
      }),
    );
    out.set(titleKey(title), list);
  }
  return out;
}

export type MatterFiles = {
  /** `_matter_history.csv` */
  history: string;
  /** `_matter_highlights.csv` */
  highlights?: string;
  /** Offline article HTML by file name (`content_<File Id>.html`). */
  contents?: Map<string, string>;
};

/** Matter data export: history CSV (+ highlights CSV, + offline HTML from the zip). */
export function parseMatter(files: MatterFiles): ParsedReadLater {
  const table = readTable(files.history);
  if (!table.header.includes("url") || !table.header.includes("title")) {
    throw new Error("That doesn't look like a Matter export.");
  }
  const highlights = files.highlights
    ? readHighlights(files.highlights)
    : new Map<string, ImportHighlight[]>();
  const rows: ImportLink[] = table.rows.map((row) => {
    const title = table.get(row, "title");
    const fileId = table.get(row, "file id");
    const queue = table.get(row, "in queue");
    const tags = splitList(table.get(row, "tags"), /;/);
    const marks = title ? highlights.get(titleKey(title)) : undefined;
    return compact({
      url: table.get(row, "url") ?? "",
      title,
      author: table.get(row, "author"),
      tags: tags.length ? tags : undefined,
      // Only an explicit "not in queue" is a read item; a blank cell says nothing.
      archived: falsy(queue) || undefined,
      favorited: truthy(table.get(row, "favorited")) || undefined,
      savedAt: parseTimestamp(table.get(row, "last interaction date")),
      contentHtml: fileId ? findContent(files.contents, fileId) : undefined,
      highlights: marks?.length ? marks : undefined,
    });
  });
  return finishLinks("matter", rows);
}

function findContent(contents: Map<string, string> | undefined, fileId: string) {
  if (!contents) return undefined;
  const exact = contents.get(`content_${fileId}.html`);
  if (exact) return exact;
  for (const [name, html] of contents) {
    if (name.startsWith("content_") && name.includes(fileId)) return html;
  }
  return undefined;
}
