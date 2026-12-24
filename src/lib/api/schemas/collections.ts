import { z } from "zod";
import { COLLECTION_LIMITS as C, CONTROL_CHARACTERS, cleanCollectionName } from "@/lib/collections";
import { LIBRARY_LIMITS } from "@/lib/library-item";

/** Collection request bodies (see `schemas/library.ts` for how these are shared). */

const id = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL_CHARACTERS.test(value), "That id isn't valid.");

export const collectionId = id(200);
export const articleId = id(LIBRARY_LIMITS.id);

const collectionName = z
  .string()
  .max(1000)
  .transform(cleanCollectionName)
  .refine((name) => name.length > 0, "Give the collection a name.");

/**
 * Put the article straight after the first of these still in the collection;
 * `null` is the top. See `Anchors` in `src/lib/collections.ts`.
 */
const anchors = z
  .array(articleId.nullable())
  .min(1)
  .max(C.anchors + 1);

export const createCollectionBody = z.object({
  id: collectionId,
  name: collectionName,
});

export const patchCollectionBody = z
  .object({ name: collectionName.optional(), upNext: z.boolean().optional() })
  .refine((b) => b.name !== undefined || b.upNext !== undefined, "Nothing to change.");

export const addToCollectionBody = z.object({
  articleIds: z.array(articleId).min(1).max(C.items),
  after: anchors.optional(),
});

export const moveInCollectionBody = z.object({ after: anchors });

export const replaceArticleBody = z.object({ from: articleId, to: articleId });
