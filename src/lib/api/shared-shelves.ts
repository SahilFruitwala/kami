import type { z } from "zod";
import type {
  ItemShelf,
  ShelfActivity,
  ShelfInvite,
  SharedShelfDetail,
  SharedShelfList,
} from "@/lib/shelf-sharing";
import type { ItemStatus } from "@/lib/schema";
import type { ShelfCard, ShelfTab } from "@/lib/shelves";
import { http, orNull, seg } from "./client";
import type { createSharedShelfBody } from "./schemas/shared-shelves";
import type { NewShelfItem } from "./shelves";
import type { ShelfDuplicate } from "./types";

export type { ItemShelf, ShelfActivity, SharedShelfDetail };

const shelf = (id: string) => `/api/shared-shelves/${seg(id)}`;

/** Shelves shared with other people. Items on them are changed through `shelvesApi`. */
export const sharedShelvesApi = {
  list: () => http.get<SharedShelfList>("/api/shared-shelves"),
  create: (input: z.input<typeof createSharedShelfBody>) =>
    http.post<{ id: string; type: ShelfTab }>("/api/shared-shelves", input),

  /** Null when it is gone, or no longer shared with you. */
  get: (id: string) => orNull(http.get<SharedShelfDetail>(shelf(id))),
  rename: (id: string, name: string) => http.patch<{ name: string }>(shelf(id), { name }),
  remove: (id: string) => http.delete<void>(shelf(id)),
  leave: (id: string) => http.post<void>(`${shelf(id)}/leave`),
  removeMember: (id: string, memberId: string) =>
    http.delete<{ removed: boolean; codeReplaced: boolean }>(
      `${shelf(id)}/members/${seg(memberId)}`,
    ),

  /** Make a join code, or replace the current one. */
  newCode: (id: string) => http.post<{ code: string }>(`${shelf(id)}/code`),
  revokeCode: (id: string) => http.delete<void>(`${shelf(id)}/code`),
  preview: (code: string) => http.post<ShelfInvite>("/api/shared-shelves/preview", { code }),
  join: (code: string) =>
    http.post<{ id: string; type: ShelfTab }>("/api/shared-shelves/join", { code }),

  items: (id: string, opts: { status?: ItemStatus; query?: string; limit?: number } = {}) =>
    http.get<ShelfCard[]>(`${shelf(id)}/items`, {
      status: opts.status,
      q: opts.query || undefined,
      limit: opts.limit,
    }),
  add: (id: string, input: NewShelfItem) => http.post<{ id: string }>(`${shelf(id)}/items`, input),
  duplicates: (id: string, title: string, tmdbId?: string) =>
    http.get<ShelfDuplicate[]>(`${shelf(id)}/duplicates`, { title, tmdbId }),
  activity: (id: string, limit: number) =>
    http.get<ShelfActivity[]>(`${shelf(id)}/activity`, { limit }),
};
