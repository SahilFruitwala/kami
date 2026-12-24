import { z } from "zod";
import {
  HIGHLIGHT_COLORS,
  LIBRARY_LIMITS as L,
  clampLibraryItem,
  normalizeTag,
  type HighlightColorId,
} from "@/lib/library-item";
import { isHttpUrl } from "@/lib/safe-url";

/**
 * Library request bodies. The server validates with these; the browser
 * client derives its request types from them with `import type` +
 * `z.input`, so client and server can't drift and Zod never ships to the
 * browser.
 */

const highlightColorIds = HIGHLIGHT_COLORS.map((c) => c.id) as [
  HighlightColorId,
  ...HighlightColorId[],
];

export const highlightSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1).max(L.highlightText),
  note: z.string().max(L.highlightNote).default(""),
  createdAt: z.number(),
  color: z.enum(highlightColorIds).default("vermilion"),
  undated: z.literal(true).optional(),
});

const tagSchema = z.string().max(L.tagLength).transform(normalizeTag);

/**
 * Stored links must be plain http(s). The web reader is shielded by React
 * (which neuters `javascript:` hrefs), but native/mobile clients open these
 * with the OS (`Linking.openURL`, intents) and get no such protection.
 */
const httpUrlField = z
  .string()
  .min(1)
  .max(L.url)
  .refine(isHttpUrl, "Only http(s) links can be saved.");

const tagOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), tag: tagSchema }),
  z.object({ op: z.literal("remove"), tag: tagSchema }),
  z.object({ op: z.literal("rename"), from: tagSchema, to: tagSchema }),
]);

const highlightOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), highlight: highlightSchema }),
  z.object({ op: z.literal("remove"), id: z.string().min(1).max(200) }),
  z.object({
    op: z.literal("update"),
    id: z.string().min(1).max(200),
    color: z.enum(highlightColorIds).optional(),
    note: z.string().max(L.highlightNote).optional(),
  }),
]);

export const libraryItemSchema = z.object({
  // Extracted articles initially use the full URL as their id. The server may
  // replace it with a generated id when that global PK is already used by a
  // different user.
  id: z.string().min(1).max(L.id),
  url: httpUrlField,
  canonicalUrl: httpUrlField,
  title: z.string().min(1).max(L.title),
  author: z.string().max(L.author).default(""),
  siteName: z.string().max(L.siteName).default(""),
  source: z.enum(["blog", "x"]).default("blog"),
  wordCount: z.number().int().nonnegative().max(1_000_000).default(0),
  readingMinutes: z.number().int().positive().max(100_000).default(1),
  excerpt: z.string().max(L.excerpt).default(""),
  contentHtml: z.string().max(L.contentHtml).default(""),
  heroImage: z.string().max(L.heroImage).nullable().default(null),
  published: z.string().max(L.published).nullable().default(null),
  savedAt: z.number(),
  archived: z.boolean().default(false),
  /** Epoch ms. A date that can't be read is unknown, never a reason to refuse the item. */
  archivedAt: z.number().nullish().catch(null),
  tags: z.array(z.string().max(L.tagLength)).max(L.tags).default([]),
  folderId: z.string().max(200).nullable().default(null),
  highlights: z.array(highlightSchema).max(L.highlights).default([]),
  favorited: z.boolean().default(false),
  note: z.string().max(L.note).default(""),
});

export const libraryItemBody = z.preprocess(clampLibraryItem, libraryItemSchema);

export const libraryItemPatch = z.object({
  archived: z.boolean().optional(),
  /**
   * How long before this request the reader archived it, in ms, for a change
   * made offline. An age, not a time, so a device with a wrong clock can't put
   * it on the wrong day. Without it the server uses the time it arrives.
   */
  archivedAgoMs: z.number().optional(),
  favorited: z.boolean().optional(),
  note: z.string().max(L.note).optional(),
  folderId: z.string().max(200).nullable().optional(),
  /** Full replacement — prefer `tagOps` so concurrent edits merge. */
  tags: z.array(z.string().max(L.tagLength)).max(L.tags).optional(),
  /** Full replacement — prefer `highlightOps` so concurrent edits merge. */
  highlights: z.array(highlightSchema).max(L.highlights).optional(),
  tagOps: z.array(tagOpSchema).max(50).optional(),
  highlightOps: z.array(highlightOpSchema).max(50).optional(),
});

/** `POST /api/library/tags` — rename or remove one tag across the whole library. */
export const libraryTagOpBody = z.discriminatedUnion("op", [
  z.object({ op: z.literal("rename"), from: tagSchema, to: tagSchema }),
  z.object({ op: z.literal("remove"), tag: tagSchema }),
]);

/** Most links one `POST /api/library/bulk` request carries. */
export const BULK_SAVE_MAX = 50;

/**
 * `POST /api/library/bulk`. An address that can't be saved (too long, not a web
 * link) comes back in `errors`, so one bad line never fails the others.
 */
export const bulkSaveBody = z.object({
  urls: z.array(z.string().max(20_000)).min(1).max(BULK_SAVE_MAX),
  /** File every new article here. Must be one of the caller's own folders. */
  folderId: z.string().max(200).nullable().optional(),
  /** Tags for every new article; ones already saved are left alone. */
  tags: z.array(z.string().max(200)).max(50).optional(),
});

/** Most links one `POST /api/library/import-links` request carries; clients chunk larger files. */
export const IMPORT_LINKS_MAX = 2000;

/**
 * One row parsed from a Pocket / Instapaper / Matter / Omnivore export.
 * Deliberately lenient about *content* (a bad URL is reported per row, not a
 * 400 for the whole chunk) and strict about sizes; the service clamps to
 * `LIBRARY_LIMITS`.
 */
export const importLinkSchema = z.object({
  url: z.string().trim().max(L.url),
  title: z.string().max(2000).optional(),
  author: z.string().max(2000).optional(),
  tags: z.array(z.string().max(500)).max(200).optional(),
  archived: z.boolean().optional(),
  favorited: z.boolean().optional(),
  /** Epoch milliseconds. */
  savedAt: z.number().int().min(0).max(8_640_000_000_000_000).optional(),
  contentHtml: z.string().max(L.contentHtml).optional(),
  folderName: z.string().max(500).optional(),
  highlights: z
    .array(
      z.object({
        text: z.string().max(20_000),
        note: z.string().max(20_000).optional(),
        createdAt: z.number().int().min(0).max(8_640_000_000_000_000).optional(),
      }),
    )
    .max(1000)
    .optional(),
});

/** `POST /api/library/import-links` — rows parsed client-side from a read-later export. */
export const importLinksBody = z.object({
  links: z.array(importLinkSchema).min(1).max(IMPORT_LINKS_MAX),
  /** Count what would be added without writing anything. */
  dryRun: z.boolean().optional(),
});
