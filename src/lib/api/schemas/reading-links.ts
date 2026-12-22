import { z } from "zod";
import { isIsoDay } from "@/lib/compass/dates";

/**
 * Links into Compass. A link says "when this changes, count it toward that".
 * A book can feed a done / not-done habit (progress) or a milestone
 * (finishing); so can a series (ticking episodes, finishing it) and a movie
 * (watching it, for both). A saved-post folder can feed a habit (archiving an
 * article).
 */

const id = z.string().min(1).max(200);

const LINK_MODES = ["ask", "auto", "off"] as const;
export type LinkMode = (typeof LINK_MODES)[number];

const SOURCE_TYPES = ["book", "folder", "tv", "movie"] as const;
export type LinkSourceType = (typeof SOURCE_TYPES)[number];
const TARGET_TYPES = ["habit", "milestone"] as const;

/** Links for one source (`sourceType` + `sourceId`) or one target (`targetType` + `targetId`). */
export const linkQuery = z
  .object({
    sourceType: z.enum(SOURCE_TYPES).optional(),
    sourceId: id.optional(),
    targetType: z.enum(TARGET_TYPES).optional(),
    targetId: id.optional(),
  })
  .refine((q) => (!!q.sourceType && !!q.sourceId) || (!!q.targetType && !!q.targetId), {
    message: "Pass a source, or a target.",
  });

export const linkInput = z.object({
  sourceType: z.enum(SOURCE_TYPES),
  sourceId: id,
  targetType: z.enum(TARGET_TYPES).default("habit"),
  targetId: id,
  mode: z.enum(LINK_MODES).default("ask"),
});

export const linkPatch = z.object({ mode: z.enum(LINK_MODES) });

export const linkIdParams = z.object({ id });

const day = z.string().refine(isIsoDay, "Use a real date (YYYY-MM-DD).");

/** An episode ("2:5" = season 2, episode 5), or the movie itself. */
const mediaItem = z.string().regex(/^(?:\d{1,6}:\d{1,6}|movie)$/, "Not an episode or a movie.");

/**
 * Add something to a day, or take it back. Used by "Yes" and "Undo". Reading
 * is an amount (negative takes it back); a series or movie names what counts.
 */
export const contributionInput = z.union([
  z.object({
    day,
    delta: z
      .number()
      .min(-100_000)
      .max(100_000)
      .refine((n) => n !== 0, "Nothing to add."),
    unit: z.enum(["pages", "percent"]),
  }),
  // The cap only has to fit the longest-running show marked watched in one go.
  z.object({ day, items: z.array(mediaItem).min(1).max(50_000), counted: z.boolean() }),
]);

/** Mark a linked milestone done (or take that back). Used by "Yes" and "Undo". */
export const completeInput = z.object({ done: z.boolean() });

export const suggestionQuery = z.object({ bookId: id });
