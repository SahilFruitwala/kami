import { parseCsv } from "./csv.ts";
import type { ImportLink, ParsedReadLater, ReadLaterSource } from "./types.ts";

/** Header-addressed CSV: columns by lower-cased name, so column order never matters. */
export type CsvTable = {
  header: string[];
  rows: string[][];
  get: (row: string[], ...names: string[]) => string | undefined;
};

export function readTable(text: string): CsvTable {
  const [head = [], ...rows] = parseCsv(text);
  const header = head.map((name) => name.trim().toLowerCase());
  const col = new Map(header.map((name, i) => [name, i]));
  return {
    header,
    rows,
    get: (row, ...names) => {
      for (const name of names) {
        const i = col.get(name);
        const v = i == null ? undefined : row[i]?.trim();
        if (v) return v;
      }
      return undefined;
    },
  };
}

/** Unix seconds, unix ms or a date string → epoch ms (undefined when unreadable). */
export function parseTimestamp(value: string | undefined): number | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) {
    const n = Number(v);
    if (!(n > 0)) return undefined;
    // Seconds until the year 5138; after that it can only be milliseconds.
    return Math.round(n < 1e11 ? n * 1000 : n);
  }
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? undefined : ms;
}

export function truthy(value: string | undefined): boolean {
  return /^(true|1|yes|y)$/i.test(value?.trim() ?? "");
}

export function falsy(value: string | undefined): boolean {
  return /^(false|0|no|n)$/i.test(value?.trim() ?? "");
}

export function splitList(value: string | undefined, separator: RegExp): string[] {
  return (value ?? "")
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** An http(s) address worth sending to the server, or null. */
export function usableUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const { protocol } = new URL(value);
    return (protocol === "http:" || protocol === "https:") && value.length <= 2000 ? value : null;
  } catch {
    return null;
  }
}

/** Key two rows of the same page share: the address without its fragment. */
function urlKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

function richness(link: ImportLink): number {
  return (
    (link.title ? 1 : 0) +
    (link.tags?.length ?? 0) +
    (link.highlights?.length ?? 0) * 2 +
    (link.contentHtml ? 3 : 0) +
    (link.folderName ? 1 : 0) +
    (link.savedAt ? 1 : 0)
  );
}

/**
 * Drop rows without a usable address and merge repeats of one URL, keeping the
 * first richest row. `rows` holds the parsed rows with `url` possibly unusable.
 */
export function finishLinks(source: ReadLaterSource, rows: ImportLink[]): ParsedReadLater {
  const byKey = new Map<string, ImportLink>();
  let invalid = 0;
  let duplicates = 0;
  for (const row of rows) {
    const url = usableUrl(row.url);
    if (!url) {
      invalid += 1;
      continue;
    }
    const link = { ...row, url };
    const key = urlKey(url);
    const prior = byKey.get(key);
    if (!prior) byKey.set(key, link);
    else {
      duplicates += 1;
      if (richness(link) > richness(prior)) byKey.set(key, link);
    }
  }
  return { source, links: [...byKey.values()], invalid, duplicates };
}

/** Remove keys whose value is undefined so payloads and test fixtures stay tidy. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
