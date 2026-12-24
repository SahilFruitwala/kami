import { z } from "zod";
import { MAX_SHELF_NAME } from "@/lib/shelf-sharing.ts";
import { addShelfItemBody, shelfType } from "./shelves";

/** Shared shelf request bodies (server validates; client derives types via `z.input`). */

const shelfName = z
  .string()
  .trim()
  .min(1, "Give the shelf a name.")
  .max(MAX_SHELF_NAME, `Keep the name to ${MAX_SHELF_NAME} characters.`);

/** `POST /api/shared-shelves` */
export const createSharedShelfBody = z.object({ name: shelfName, type: shelfType });

/** `PATCH /api/shared-shelves/:id` */
export const renameSharedShelfBody = z.object({ name: shelfName });

/**
 * `POST /api/shared-shelves/preview` and `/join`. A code or a whole invite
 * link; its shape is checked with the lookup, so every bad code gets one answer.
 */
export const joinCodeBody = z.object({ code: z.string().max(500) });

/** `POST /api/shared-shelves/:id/items`: as for a personal shelf; the type is the shelf's. */
export const sharedItemFields = addShelfItemBody;
