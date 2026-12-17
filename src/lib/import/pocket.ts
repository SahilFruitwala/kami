import { compact, finishLinks, parseTimestamp, readTable, splitList } from "./common.ts";
import type { ImportLink, ParsedReadLater } from "./types.ts";

/** Pocket CSV export: `title,url,time_added,tags,status` (tags pipe-separated). */
export function parsePocketCsv(text: string): ParsedReadLater {
  const table = readTable(text);
  if (!table.header.includes("url") || !table.header.includes("time_added")) {
    throw new Error("That doesn't look like a Pocket export.");
  }
  const rows: ImportLink[] = table.rows.map((row) => {
    const tags = splitList(table.get(row, "tags"), /\|/);
    return compact({
      url: table.get(row, "url") ?? "",
      title: table.get(row, "title"),
      savedAt: parseTimestamp(table.get(row, "time_added")),
      tags: tags.length ? tags : undefined,
      archived: /^archive/i.test(table.get(row, "status") ?? "") || undefined,
    });
  });
  return finishLinks("pocket", rows);
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : +body.slice(1);
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function attribute(attrs: string, name: string): string | undefined {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  const v = m?.[1] ?? m?.[2];
  return v === undefined ? undefined : decodeEntities(v);
}

/**
 * Legacy `ril_export.html`: `<h1>Unread</h1>` / `<h1>Read Archive</h1>` headings
 * over lists of `<a href time_added tags>Title</a>` (tags comma-separated).
 */
export function parsePocketHtml(html: string): ParsedReadLater {
  const rows: ImportLink[] = [];
  let archived = false;
  const token = /<h1[^>]*>([\s\S]*?)<\/h1>|<a\s+([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(token)) {
    if (m[1] !== undefined) {
      archived = /archive/i.test(m[1]);
      continue;
    }
    const attrs = m[2] ?? "";
    const href = attribute(attrs, "href");
    const title = decodeEntities((m[3] ?? "").replace(/<[^>]+>/g, "")).trim();
    const tags = splitList(attribute(attrs, "tags"), /,/);
    rows.push(
      compact({
        url: href ?? "",
        title: title || undefined,
        savedAt: parseTimestamp(attribute(attrs, "time_added")),
        tags: tags.length ? tags : undefined,
        archived: archived || undefined,
      }),
    );
  }
  if (rows.length === 0) throw new Error("No saved links found in that Pocket export.");
  return finishLinks("pocket", rows);
}
