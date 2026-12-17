import { compact, finishLinks, parseTimestamp, readTable } from "./common.ts";
import type { ImportLink, ParsedReadLater } from "./types.ts";

/**
 * Instapaper CSV export: `URL,Title,Selection,Folder,Timestamp`. `Selection`
 * (a clipped passage) is ignored — without an article id it isn't a highlight.
 * Private saves use `instapaper-private://…`, which has no address to keep.
 */
export function parseInstapaperCsv(text: string): ParsedReadLater {
  const table = readTable(text);
  if (!table.header.includes("url") || !table.header.includes("folder")) {
    throw new Error("That doesn't look like an Instapaper export.");
  }
  const rows: ImportLink[] = table.rows.map((row) => {
    const folder = table.get(row, "folder");
    const name = folder?.toLowerCase();
    return compact({
      url: table.get(row, "url") ?? "",
      title: table.get(row, "title"),
      savedAt: parseTimestamp(table.get(row, "timestamp")),
      archived: name === "archive" || undefined,
      favorited: name === "starred" || undefined,
      folderName:
        folder && name !== "unread" && name !== "archive" && name !== "starred"
          ? folder
          : undefined,
    });
  });
  return finishLinks("instapaper", rows);
}
