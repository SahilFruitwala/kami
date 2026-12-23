import { z } from "zod";

/** Shelf request bodies (server validates; client derives types via `z.input`). */

export const shelfType = z.enum(["movie", "tv", "book", "wishlist", "restaurant", "place"]);
export const shelfStatus = z.enum(["to_try", "in_progress", "done", "abandoned"]);

export const addShelfItemInput = z.object({
  type: shelfType,
  title: z.string().min(1).max(300),
  notes: z.string().max(2000).optional(),
  link: z.string().max(2000).optional(),
  imageUrl: z.string().max(2000).optional(),
  metadata: z.record(z.string(), z.string()).optional(),
  status: z.enum(["to_try", "done"]).default("to_try"),
});

/** Drop oversize optional URLs before Zod max caps reject the whole insert. */
export function clampShelfItemInput(input: unknown): unknown {
  if (!input || typeof input !== "object") return input;
  const o = input as Record<string, unknown>;
  const trimCap = (v: unknown, max: number) => {
    if (typeof v !== "string") return v;
    const t = v.trim();
    if (!t) return undefined;
    return t.length <= max ? t : undefined;
  };
  return {
    ...o,
    title: typeof o.title === "string" ? o.title.trim().slice(0, 300) : o.title,
    notes: typeof o.notes === "string" ? o.notes.slice(0, 2000) : o.notes,
    link: trimCap(o.link, 2000),
    imageUrl: trimCap(o.imageUrl, 2000),
  };
}

/** `POST /api/shelves/:type` body — the type lives in the path. */
export const addShelfItemFields = addShelfItemInput.omit({ type: true });
export const addShelfItemBody = z.preprocess(clampShelfItemInput, addShelfItemFields);

export const statusBody = z.object({ status: shelfStatus });

/**
 * `PATCH /api/shelves/book/:id`: edit a book's record. A field left out is
 * left alone, so two people editing different things both keep their changes;
 * null or blank clears it. The same goes for `placeEditBody`.
 */
export const bookEditBody = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  author: z.string().trim().max(300).nullable().optional(),
  publishYear: z.number().int().min(1).max(3000).nullable().optional(),
  overview: z.string().trim().max(4000).nullable().optional(),
  pageCount: z.number().int().min(1).max(100_000).nullable().optional(),
  imageUrl: z.string().trim().max(2000).nullable().optional(),
});

const placeText = (max: number) => z.string().trim().max(max).nullable().optional();

/**
 * Where a place or restaurant is and what it's like. Restaurants use all
 * four; places only the address. Left out means "not given" on add and "keep"
 * on edit; null or blank clears.
 */
export const placeDetails = z.object({
  address: placeText(500),
  cuisine: placeText(100),
  /** Free text: "$$", "about 40 a head". */
  price: placeText(60),
  /** Out of 5, as text (the column's type). */
  rating: z
    .string()
    .trim()
    .regex(/^(?:|[0-4](?:\.\d{1,2})?|5(?:\.0{1,2})?)$/, "Rating must be a number from 0 to 5.")
    .nullable()
    .optional(),
});

/** `PATCH /api/shelves/{place,restaurant}/:id`: edit the record. */
export const placeEditBody = placeDetails.extend({
  title: z.string().trim().min(1).max(300).optional(),
  notes: placeText(2000),
  link: placeText(2000),
  imageUrl: placeText(2000),
});

/**
 * `PATCH /api/shelves/:type/:id`: a status change, or an edit (books, places,
 * restaurants). Which fields fit is up to the type, which is in the path.
 */
export const shelfPatchBody = z.union([
  statusBody,
  bookEditBody
    .extend(placeEditBody.shape)
    .refine((edit) => Object.keys(edit).length > 0, { message: "Nothing to change." }),
]);

export const bookProgressBody = z
  .union([
    z.object({
      mode: z.literal("pages"),
      currentPage: z.number().int().min(0).max(100_000),
      /** Left out: the count the book has. */
      pageCount: z.number().int().min(1).max(100_000).optional(),
    }),
    z.object({
      mode: z.literal("percent"),
      percent: z.number().int().min(0).max(100),
    }),
  ])
  .refine((d) => d.mode !== "pages" || d.pageCount === undefined || d.currentPage <= d.pageCount, {
    message: "Current page can't be past the last page.",
  });

/** `POST /api/shelves/book/import` — rows parsed client-side from a Goodreads or StoryGraph export. */
export const importBooksBody = z.object({
  source: z.enum(["goodreads", "storygraph"]).default("goodreads"),
  books: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(500),
        author: z.string().trim().max(300).optional(),
        isbn: z
          .string()
          .regex(/^(\d{9}[\dX]|\d{13})$/)
          .optional(),
        year: z.number().int().min(1).max(3000).optional(),
        pages: z.number().int().min(1).max(100_000).optional(),
        status: shelfStatus,
        // Goodreads rates in whole stars, StoryGraph in quarter stars.
        rating: z.number().min(0.25).max(5).multipleOf(0.25).optional(),
        goodreadsId: z
          .string()
          .regex(/^\d{1,20}$/)
          .optional(),
        dateAdded: z.iso.date().optional(),
        dateRead: z.iso.date().optional(),
        review: z.string().max(20_000).optional(),
      }),
    )
    .max(10_000),
});

/** Most films one `POST /api/shelves/movie/import` request carries (each can cost a TMDB search). */
export const IMPORT_MOVIES_MAX = 2000;

/** `POST /api/shelves/movie/import` — films parsed client-side from a Letterboxd export. */
export const importMoviesBody = z.object({
  movies: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(500),
        year: z.number().int().min(1800).max(3000).optional(),
        /** Half stars, as Letterboxd rates. */
        rating: z.number().min(0.5).max(5).multipleOf(0.5).optional(),
        status: z.enum(["to_try", "done"]),
        letterboxdUri: z.string().max(500).optional(),
        date: z.iso.date().optional(),
      }),
    )
    .max(IMPORT_MOVIES_MAX),
  /** Match against TMDB and report, but write nothing. */
  dryRun: z.boolean().optional(),
});
