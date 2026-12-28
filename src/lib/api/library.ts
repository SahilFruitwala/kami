import type { z } from "zod";
import type { bulkSaveBody, libraryItemPatch, libraryTagOpBody } from "./schemas/library";
import type { Folder, LibraryItem } from "@/lib/library-item";
import type { ImportLink } from "@/lib/import/types";
import { OWNER_HEADER } from "@/lib/pwa/offline-library";
import { http, orNull, seg } from "./client";
import {
  LIBRARY_BOOT_LIMIT,
  type BulkSaveLinksResult,
  type ImageTextResult,
  type ImportLinksResult,
  type LibraryCursor,
  type LibraryPage,
  type LibrarySnapshot,
  type SaveUrlResult,
} from "./types";

export type LibraryItemPatch = z.input<typeof libraryItemPatch>;
export type BulkSaveBody = z.input<typeof bulkSaveBody>;
export type LibraryTagOp = z.input<typeof libraryTagOpBody>;

export const libraryApi = {
  /**
   * One keyset page, newest first. The first page (no cursor) also carries folders + total.
   * `userId` names who is asking, for the service worker only: offline, it hands back a kept
   * page only to the user it belongs to. The server ignores it and trusts the session alone.
   */
  page: ({
    userId,
    limit = LIBRARY_BOOT_LIMIT,
    cursor,
  }: { userId?: string | null; limit?: number; cursor?: LibraryCursor | null } = {}) =>
    http.get<LibraryPage>(
      "/api/library",
      { limit, cursorSavedAt: cursor?.savedAt, cursorId: cursor?.id },
      undefined,
      userId ? { [OWNER_HEADER]: userId } : undefined,
    ),

  /** Full library including article bodies (JSON export). */
  export: () => http.get<LibrarySnapshot>("/api/library/export"),

  /** One-time import of a legacy local library; a no-op when the account isn't empty. */
  import: (snapshot: LibrarySnapshot) =>
    http.post<LibrarySnapshot>("/api/library/import", snapshot),

  /** Delete every article and folder on the account. */
  wipe: () => http.delete<void>("/api/library"),

  /** Fetch, extract and store one link server-side (existing saves are returned as-is). */
  saveUrl: (url: string, opts: { linkOnly?: boolean; readImages?: boolean } = {}) =>
    http.post<SaveUrlResult>("/api/library/save", { url, ...opts }),

  /** Read the text in a saved article's images. */
  readImageText: (id: string) =>
    http.post<ImageTextResult>(`/api/library/image-text/${encodeURIComponent(id)}`),

  /** Extract + save up to 50 links in one go. */
  bulkSave: (body: BulkSaveBody) => http.post<BulkSaveLinksResult>("/api/library/bulk", body),

  /**
   * Add links from a Pocket / Instapaper / Matter / Omnivore export as stubs (up to 2000 a
   * request). Saved URLs are skipped untouched; `dryRun` counts without writing.
   */
  importLinks: (links: ImportLink[], opts: { dryRun?: boolean } = {}) =>
    http.post<ImportLinksResult>("/api/library/import-links", { links, dryRun: opts.dryRun }),

  items: {
    /** Article with body, or null when missing / not yours. */
    get: (id: string) => orNull(http.get<LibraryItem>(`/api/library/items/${seg(id)}`)),

    /**
     * Insert or update by id / canonical URL / URL — the returned id may differ.
     * `fresh` marks a single new capture, which the server tidies afterwards.
     */
    upsert: (item: LibraryItem, opts?: { fresh?: boolean }) =>
      http.post<LibraryItem>(`/api/library/items${opts?.fresh ? "?fresh=1" : ""}`, item),

    /** Partial update; null when the work no longer exists. */
    patch: (id: string, patch: LibraryItemPatch) =>
      orNull(http.patch<LibraryItem>(`/api/library/items/${seg(id)}`, patch)),

    remove: (id: string) => http.delete<void>(`/api/library/items/${seg(id)}`),
  },

  /** Rename or remove a tag on every article (server-side, one transaction). */
  tagEverywhere: (op: LibraryTagOp) => http.post<{ affected: number }>("/api/library/tags", op),

  folders: {
    add: (folder: { id?: string; name: string }) =>
      http.post<Folder>("/api/library/folders", folder),
    rename: (id: string, name: string) =>
      http.patch<void>(`/api/library/folders/${seg(id)}`, { name }),
    remove: (id: string) => http.delete<void>(`/api/library/folders/${seg(id)}`),
  },
};
