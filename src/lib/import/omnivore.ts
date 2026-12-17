import { compact, finishLinks, parseTimestamp } from "./common.ts";
import type { ImportLink, ParsedReadLater } from "./types.ts";

type OmnivoreItem = Record<string, unknown>;

function items(json: unknown): OmnivoreItem[] {
  if (Array.isArray(json))
    return json.filter((x): x is OmnivoreItem => !!x && typeof x === "object");
  if (json && typeof json === "object") {
    const o = json as Record<string, unknown>;
    for (const key of ["items", "articles", "data"]) {
      if (Array.isArray(o[key])) return items(o[key]);
    }
    return [o];
  }
  return [];
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function when(v: unknown): number | undefined {
  if (typeof v === "number") return parseTimestamp(String(v));
  return parseTimestamp(text(v));
}

/** True when the parsed JSON looks like Omnivore `metadata_*.json` content. */
export function looksLikeOmnivore(json: unknown): boolean {
  return items(json).some((o) => text(o.url) || text(o.originalArticleUrl) || text(o.canonicalUrl));
}

/**
 * Omnivore `metadata_*.json` (array or single object per file). Metadata only:
 * the zip's `content/` and `highlights/` folders are ignored in v1.
 */
export function parseOmnivoreJson(texts: string[]): ParsedReadLater {
  const rows: ImportLink[] = [];
  for (const raw of texts) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new Error("That JSON file couldn't be read.");
    }
    if (!looksLikeOmnivore(json)) throw new Error("That doesn't look like an Omnivore export.");
    for (const o of items(json)) {
      const labels = Array.isArray(o.labels) ? o.labels : Array.isArray(o.tags) ? o.tags : [];
      const tags = labels
        .map((l) => (typeof l === "string" ? l : text((l as { name?: unknown } | null)?.name)))
        .filter((l): l is string => !!l?.trim())
        .map((l) => l.trim());
      rows.push(
        compact({
          url: text(o.url) ?? text(o.originalArticleUrl) ?? text(o.canonicalUrl) ?? "",
          title: text(o.title),
          author: text(o.author),
          savedAt: when(o.savedAt) ?? when(o.createdAt),
          tags: tags.length ? tags : undefined,
          archived: /^archiv/i.test(text(o.state) ?? "") || undefined,
        }),
      );
    }
  }
  return finishLinks("omnivore", rows);
}
