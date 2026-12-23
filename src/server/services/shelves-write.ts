import "@tanstack/react-start/server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { ShelfDuplicate } from "@/lib/api/types";
import { invalidateUserCache } from "@/lib/cache.server.ts";
import { getDb } from "@/lib/db.server";
import {
  activity,
  books,
  lists,
  movies,
  places,
  restaurants,
  tvShows,
  wishlistItems,
  type ItemStatus,
} from "@/lib/schema";
import {
  addShelfItemInput,
  findExistingMovieOrTv,
  getOrCreateDefaultList,
  isMissingParent,
  isUniqueViolation,
  normalizeTitle,
  optionalInteger,
  safeHttpUrl,
  shelfStatus,
  shelfType,
  syncGenres,
  tableForType,
  type DbOrTx,
} from "@/lib/shelves-db.server.ts";
import { progressLogged, progressLoggedForPageCount } from "@/lib/book-progress.server.ts";
import { findItemAccess, requireItem, type ItemAccess } from "@/lib/shelf-access.server.ts";
import { logActivity, logItemActivity } from "@/lib/shelf-activity.server.ts";
import { hasInProgress } from "@/lib/shelf-status.ts";
import { isPlaceTab } from "@/lib/shelves.ts";
import { badRequest, conflict, notFound } from "@/server/http";
import { resolveMovieImport, type ShelvedMovies } from "@/lib/import/plan.ts";
import {
  deleteLinksFrom,
  onBookProgress,
  onFinished,
  onMovieWatched,
} from "@/server/services/reading-links";
import {
  addShelfItemBody,
  bookEditBody,
  bookProgressBody,
  importBooksBody,
  importMoviesBody,
  placeDetails,
  placeEditBody,
  shelfPatchBody,
  statusBody,
} from "@/lib/api/schemas/shelves";

// Request bodies are shared with the browser client.
export {
  addShelfItemBody,
  bookProgressBody,
  importBooksBody,
  importMoviesBody,
  shelfPatchBody,
  statusBody,
};

/** `GET /api/shelves/:type/duplicates?title=&tmdbId=` */
export const duplicatesQuery = z.object({
  title: z.string().max(300),
  tmdbId: z.string().max(32).optional(),
});

export const bookIdParams = z.object({ id: z.string().min(1).max(200) });

type ShelfType = z.output<typeof shelfType>;

type NewItem = z.output<typeof addShelfItemInput>;
type AddedItem = {
  id: string;
  listId: string;
  type: ShelfType;
  status: z.output<typeof shelfStatus>;
};

/** Add something to the user's own (default) shelf for its type. */
export async function addShelfItem(userId: string, data: NewItem): Promise<AddedItem> {
  if (!data.title.trim()) throw badRequest("Title is required");
  const listId = await getOrCreateDefaultList(userId, data.type);
  const added = await addItemToList(userId, listId, data, "Already on your shelf");
  await invalidateUserCache(userId, "shelves");
  return added;
}

/**
 * Add a movie / TV show / book / wishlist item / place / restaurant to a shelf the caller has
 * already checked `userId` may use. Accepts the `metadata` produced by the lookup providers
 * (`year`, `overview`, `genre`, `author`, `tmdbId`, `description`, `source`,
 * …) and fans it out into the typed columns + genre junctions, mirroring
 * shelf's `insertConcreteItem`.
 *
 * Movies and TV shows are unique per list by TMDB id (when present) or
 * normalized title — duplicates are rejected instead of inserted again.
 */
export async function addItemToList(
  userId: string,
  listId: string,
  data: NewItem,
  duplicateMessage: string,
): Promise<AddedItem> {
  const db = await getDb();
  const title = data.title.trim();
  if (!title) throw badRequest("Title is required");
  const metadata = data.metadata ?? {};
  const status = data.status;
  const id = crypto.randomUUID();
  const completedAt = status === "done" ? new Date() : null;
  const isPlace = isPlaceTab(data.type);
  // Places are typed in by hand, so a mistyped address is reported rather than dropped.
  const link = isPlace ? typedUrl(data.link, "Link") : (safeHttpUrl(data.link) ?? null);
  const imageUrl = isPlace
    ? typedUrl(data.imageUrl, "Image")
    : (safeHttpUrl(data.imageUrl) ?? null);
  const notes = data.notes?.trim() ? data.notes.trim() : null;
  const normalizedTitle = normalizeTitle(title);
  const tmdbId = optionalInteger(metadata.tmdbId);
  const place = placeDetails.parse(isPlace ? metadata : {});
  const extraMetadata = Object.fromEntries(
    Object.entries(metadata).filter(
      // A place's own columns are editable; a second copy here would go stale.
      ([k, v]) => v.trim() !== "" && !(isPlace && k in placeDetails.shape),
    ),
  );

  if (data.type === "movie" || data.type === "tv") {
    const existing = await findExistingMovieOrTv(db, data.type, listId, {
      tmdbId,
      normalizedTitle,
    });
    if (existing) {
      throw conflict(duplicateMessage);
    }
  }

  // Item row, genre links and the activity entry commit together.
  try {
    await db.transaction(async (tx) => {
      if (data.type === "movie") {
        await tx.insert(movies).values({
          id,
          listId,
          title,
          normalizedTitle,
          notes,
          link,
          imageUrl,
          status,
          extraMetadata,
          addedBy: userId,
          completedAt,
          releaseYear: optionalInteger(metadata.year),
          overview: metadata.overview ?? null,
          tmdbId,
        });
      } else if (data.type === "tv") {
        await tx.insert(tvShows).values({
          id,
          listId,
          title,
          normalizedTitle,
          notes,
          link,
          imageUrl,
          status,
          extraMetadata,
          addedBy: userId,
          completedAt,
          releaseYear: optionalInteger(metadata.year),
          overview: metadata.overview ?? null,
          tmdbId,
          episodesWatched: 0,
        });
      } else if (data.type === "book") {
        await tx.insert(books).values({
          id,
          listId,
          title,
          normalizedTitle,
          notes,
          link,
          imageUrl,
          status,
          extraMetadata,
          addedBy: userId,
          completedAt,
          author: metadata.author ?? null,
          publishYear: optionalInteger(metadata.year),
          overview: metadata.overview ?? null,
          pageCount: positiveInteger(metadata.pages),
          progressPercent: status === "done" ? 100 : 0,
        });
      } else if (data.type === "restaurant") {
        await tx.insert(restaurants).values({
          id,
          listId,
          title,
          normalizedTitle,
          notes,
          link,
          imageUrl,
          status,
          extraMetadata,
          addedBy: userId,
          completedAt,
          address: place.address || null,
          cuisine: place.cuisine || null,
          rating: place.rating || null,
          price: place.price || null,
          kind: metadata.kind ?? null,
        });
      } else if (data.type === "place") {
        await tx.insert(places).values({
          id,
          listId,
          title,
          normalizedTitle,
          notes,
          link,
          imageUrl,
          status,
          extraMetadata,
          addedBy: userId,
          completedAt,
          address: place.address || null,
          rating: place.rating || null,
          price: place.price || null,
          kind: metadata.kind ?? null,
        });
      } else {
        await tx.insert(wishlistItems).values({
          id,
          listId,
          title,
          normalizedTitle,
          notes,
          link,
          imageUrl,
          status,
          extraMetadata,
          addedBy: userId,
          completedAt,
          price: metadata.price ?? null,
          description: metadata.description ?? null,
          source: metadata.source ?? null,
        });
      }

      await syncGenres(tx, data.type, id, metadata.genre);
      await logActivity(tx, {
        listId,
        userId,
        action: status === "done" ? "completed" : "added",
        itemTitle: title,
        itemType: data.type,
        itemId: id,
      });
    });
  } catch (err) {
    // Race: unique indexes on movies/tv may reject a concurrent insert.
    if ((data.type === "movie" || data.type === "tv") && isUniqueViolation(err)) {
      throw conflict(duplicateMessage);
    }
    if (isMissingParent(err)) throw notFound("Shelf not found");
    throw err;
  }

  return { id, listId, type: data.type, status };
}

/** Title / TMDB matches already on the user's own shelf — for duplicate warnings at add-time. */
export async function findShelfDuplicates(
  userId: string,
  data: z.output<typeof duplicatesQuery> & { type: ShelfType },
): Promise<ShelfDuplicate[]> {
  if (!data.title.trim()) return [];
  return duplicatesOnList(await getOrCreateDefaultList(userId, data.type), data);
}

/** The same for any shelf the caller has already checked. */
export async function duplicatesOnList(
  listId: string,
  data: z.output<typeof duplicatesQuery> & { type: ShelfType },
): Promise<ShelfDuplicate[]> {
  const title = data.title.trim();
  if (!title) return [];
  const db = await getDb();
  const normalized = normalizeTitle(title);
  const tmdbId = optionalInteger(data.tmdbId);

  if (data.type === "movie" || data.type === "tv") {
    const found = await findExistingMovieOrTv(db, data.type, listId, {
      tmdbId,
      normalizedTitle: normalized,
    });
    return found ? [found] : [];
  }
  const table = tableForType(data.type);
  return db
    .select({ id: table.id, title: table.title, status: table.status })
    .from(table)
    .where(and(eq(table.listId, listId), eq(table.normalizedTitle, normalized)))
    .limit(5);
}

const STATUS_ACTION = {
  done: "completed",
  abandoned: "abandoned",
  to_try: "reverted",
  in_progress: "started",
} as const;

/** Flip to_try ↔ done ↔ abandoned on any shelf type. */
export async function setShelfItemStatus(
  userId: string,
  data: { type: ShelfType; id: string; status: z.output<typeof shelfStatus> },
) {
  // The other tables' CHECK constraint has no in-between status.
  if (data.status === "in_progress" && !hasInProgress(data.type))
    throw badRequest("Only books and series can be in progress");
  const access = await requireItem(userId, data.type, data.id);

  const db = await getDb();
  const table = tableForType(data.type);
  // The row is held throughout, so a page saved at the same moment can't leave
  // a book "read" at page 10. Activity is written after: see `deleteShelfItem`.
  const item = await db.transaction(async (tx) => {
    const [now] = await tx
      .select({ status: table.status })
      .from(table)
      .where(eq(table.id, data.id))
      .for("no key update");
    if (!now) throw notFound("Item not found");
    await writeStatus(tx, data, now.status);
    return { ...access, status: now.status };
  });

  // Starting a book/series is only worth an entry when someone else will read it.
  if (item.status !== data.status && (item.shared || data.status !== "in_progress")) {
    await logItemActivity(db, userId, item, data.type, STATUS_ACTION[data.status]);
  }

  await invalidateUserCache(userId, "shelves");
  const links = await linksAfterStatus(userId, data.type, item, data.status);
  return { id: data.id, type: data.type, status: data.status, links };
}

/** Write a status and what follows from it on the item itself. */
async function writeStatus(
  db: DbOrTx,
  data: { type: ShelfType; id: string; status: ItemStatus },
  was: ItemStatus,
) {
  const table = tableForType(data.type);
  await db
    .update(table)
    .set({
      status: data.status,
      completedAt: data.status === "done" ? new Date() : null,
    })
    .where(eq(table.id, data.id));

  // Remember since when a book has been paused. Pausing it again keeps the
  // date it had, which for one paused before dates were kept is none.
  if (data.type === "book" && (data.status !== "abandoned" || was !== "abandoned")) {
    await db
      .update(books)
      .set({ pausedAt: data.status === "abandoned" ? new Date() : null })
      .where(eq(books.id, data.id));
  }

  // Keep book progress in step with the ends of the scale: read = 100%.
  // Unmarking a finished book starts it over (100% was only a stand-in);
  // any other move to "to read" keeps the reader's place, as do reading and paused.
  if (data.type === "book" && (data.status === "done" || data.status === "to_try")) {
    const finished = data.status === "done";
    if (finished || was === "done") {
      await db
        .update(books)
        .set({
          progressLog: progressLogged(),
          progressPercent: finished ? 100 : 0,
          currentPage: finished ? sql`${books.pageCount}` : null,
        })
        .where(eq(books.id, data.id));
    }
  }
}

/** What a status change means for linked habits and milestones. Undefined when it means nothing. */
async function linksAfterStatus(userId: string, type: ShelfType, item: ItemAccess, status: string) {
  // One person's update to a shared shelf never moves anyone's habits, their own included.
  if (item.shared) return undefined;
  const wasDone = item.status === "done";
  const done = status === "done";
  if (wasDone === done) return undefined;
  if (type === "movie") return onMovieWatched(userId, item, done);
  // Finishing a book or series completes any milestone it is linked to. Habits
  // count pages and episodes as they happen, so this alone doesn't tick one.
  if (done && (type === "book" || type === "tv")) return onFinished(userId, type, item);
  return undefined;
}

/**
 * Edit a book's record (title, author, year, synopsis, page count, cover); a
 * field left out is left alone. Status and reading progress have their own endpoints. A page count smaller than the
 * page the reader is on pulls the current page back to the last page.
 */
export async function updateBook(
  userId: string,
  data: { type: ShelfType; id: string },
  fields: z.output<typeof bookEditBody>,
) {
  if (data.type !== "book") throw badRequest("Only books can be edited");
  const item = await requireItem(userId, "book", data.id);
  let imageUrl: string | null | undefined;
  if (fields.imageUrl !== undefined) {
    imageUrl = fields.imageUrl ? safeHttpUrl(fields.imageUrl) : null;
    if (imageUrl === undefined) throw badRequest("Cover must be an http(s) image address");
  }

  const db = await getDb();
  const changes = given({
    ...titleColumns(fields.title),
    imageUrl,
    author: blankToNull(fields.author),
    publishYear: fields.publishYear,
    overview: blankToNull(fields.overview),
    progressLog:
      fields.pageCount === undefined ? undefined : progressLoggedForPageCount(fields.pageCount),
    pageCount: fields.pageCount,
    // `least()` would turn a missing current page into the last page, so test explicitly.
    currentPage: fields.pageCount
      ? sql`case when ${books.currentPage} > ${fields.pageCount} then ${fields.pageCount} else ${books.currentPage} end`
      : undefined,
  });
  await db.update(books).set(changes).where(eq(books.id, data.id));
  if (item.shared) await logItemActivity(db, userId, item, "book", "edited");

  await invalidateUserCache(userId, "shelves");
  return { id: data.id, type: data.type };
}

/** What an edit does to a text column: left out is left alone, blank clears. */
const blankToNull = (v: string | null | undefined) => (v === undefined ? undefined : v || null);

const titleColumns = (title: string | undefined) =>
  title === undefined ? {} : { title, normalizedTitle: normalizeTitle(title) };

/** The columns an edit sets; 400 when it sets none, such as another type's fields. */
function given<T extends Record<string, unknown>>(columns: T): T {
  const set = Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== undefined));
  if (Object.keys(set).length === 0) throw badRequest("Nothing to change.");
  return set as T;
}

/** Edit a place or restaurant: name, notes, link, image, address and (restaurants) cuisine, price, rating. */
export async function updatePlace(
  userId: string,
  data: { type: ShelfType; id: string },
  fields: z.output<typeof placeEditBody>,
) {
  if (!isPlaceTab(data.type)) throw badRequest("Those fields are for places and restaurants");
  const item = await requireItem(userId, data.type, data.id);

  const shared = {
    ...titleColumns(fields.title),
    notes: blankToNull(fields.notes),
    link: fields.link === undefined ? undefined : typedUrl(fields.link, "Link"),
    imageUrl: fields.imageUrl === undefined ? undefined : typedUrl(fields.imageUrl, "Image"),
    address: blankToNull(fields.address),
    price: blankToNull(fields.price),
    rating: blankToNull(fields.rating),
  };
  const db = await getDb();
  if (data.type === "restaurant") {
    await db
      .update(restaurants)
      .set(given({ ...shared, cuisine: blankToNull(fields.cuisine) }))
      .where(eq(restaurants.id, data.id));
  } else {
    await db.update(places).set(given(shared)).where(eq(places.id, data.id));
  }
  if (item.shared) await logItemActivity(db, userId, item, data.type, "edited");

  await invalidateUserCache(userId, "shelves");
  return { id: data.id, type: data.type };
}

/** A web address the user typed: blank is null, anything but http(s) is refused. */
function typedUrl(value: string | null | undefined, label: string): string | null {
  if (!value?.trim()) return null;
  const url = safeHttpUrl(value);
  if (!url) throw badRequest(`${label} must be a web address starting with https://`);
  return url;
}

/** Remove a shelf item (watched episodes cascade for TV). */
export async function deleteShelfItem(userId: string, data: { type: ShelfType; id: string }) {
  const item = await findItemAccess(userId, data.type, data.id);
  if (!item) return { deleted: false };

  const db = await getDb();
  const table = tableForType(data.type);
  await db.transaction(async (tx) => {
    // The activity entry needs the shelf's row. Deleting a shelf takes that row
    // and then its items, so take it first here too, or the two deadlock.
    await tx.select({ id: lists.id }).from(lists).where(eq(lists.id, item.listId)).for("key share");
    await tx.delete(table).where(eq(table.id, data.id));
    // Links point at the item without a foreign key, so remove them with it.
    if (!item.shared && (data.type === "book" || data.type === "tv" || data.type === "movie"))
      await deleteLinksFrom(tx, userId, data.type, data.id);
    await logItemActivity(tx, userId, item, data.type, "removed");
  });
  await invalidateUserCache(userId, "shelves");
  return { deleted: true };
}

function positiveInteger(value: string | undefined): number | null {
  const n = optionalInteger(value);
  return n != null && n > 0 ? n : null;
}

/**
 * Set how far through a book the reader is — by page (`currentPage` of
 * `pageCount`, or of the count the book has) or by `percent`. Status follows:
 * 0 → to read, 1–99 → reading, 100 → read. Page counts are remembered even
 * when tracking by percent.
 */
export async function setBookProgress(
  userId: string,
  id: string,
  data: z.output<typeof bookProgressBody>,
) {
  const access = await requireItem(userId, "book", id);
  const db = await getDb();
  const { prev, status, saved } = await db.transaction(async (tx) => {
    // Held while the new state is worked out from the old: see `setShelfItemStatus`.
    const [prev] = await tx
      .select({
        status: books.status,
        completedAt: books.completedAt,
        currentPage: books.currentPage,
        pageCount: books.pageCount,
        progressPercent: books.progressPercent,
      })
      .from(books)
      .where(eq(books.id, id))
      .for("no key update");
    if (!prev) throw notFound("Item not found");

    let percent: number;
    let finished: boolean;
    let pages: { currentPage: number | null; pageCount?: number };
    if (data.mode === "pages") {
      const total = data.pageCount ?? prev.pageCount;
      if (!total) throw badRequest("Enter how many pages the book has.");
      if (data.currentPage > total) throw badRequest(`The book only has ${total} pages.`);
      percent = Math.round((data.currentPage / total) * 100);
      // A book only counts as read on the last page, not at a rounded 100%.
      finished = data.currentPage >= total;
      pages = { currentPage: data.currentPage, pageCount: data.pageCount };
    } else {
      percent = data.percent;
      finished = percent >= 100;
      pages = { currentPage: null };
    }
    const status = finished ? "done" : percent > 0 ? "in_progress" : "to_try";
    const saved = finished ? 100 : Math.min(percent, 99);
    await tx
      .update(books)
      .set({
        progressLog: progressLogged(),
        ...pages,
        progressPercent: saved,
        status,
        // Saving progress picks a paused book back up.
        pausedAt: null,
        completedAt: finished ? (prev.completedAt ?? new Date()) : null,
      })
      .where(eq(books.id, id));
    return { prev, status, saved } as const;
  });
  const item = { ...access, status: prev.status };

  if (item.status !== status && status !== "in_progress") {
    await logItemActivity(db, userId, item, "book", STATUS_ACTION[status]);
  } else if (item.shared && status === "in_progress") {
    const detail = data.mode === "pages" ? `page ${data.currentPage}` : `${saved}%`;
    await logItemActivity(db, userId, item, "book", "progress", detail);
  }

  await invalidateUserCache(userId, "shelves");
  if (item.shared) return { status, percent: saved, links: { applied: [], suggestions: [] } };
  const book = { id: item.id, title: item.title };
  const links = await onBookProgress(
    userId,
    book,
    { currentPage: prev.currentPage, progressPercent: prev.progressPercent },
    { currentPage: data.mode === "pages" ? data.currentPage : null, progressPercent: saved },
  );
  // Finishing the book also completes any milestone it is linked to.
  if (status === "done" && item.status !== "done") {
    const finished = await onFinished(userId, "book", book);
    links.applied.push(...finished.applied);
    links.suggestions.push(...finished.suggestions);
  }
  return { status, percent: saved, links };
}

const IMPORT_CHUNK = 500;
const SOURCE_NAMES = { goodreads: "Goodreads", storygraph: "StoryGraph" } as const;

/**
 * Bulk-add books from a Goodreads or StoryGraph export to the user's default book shelf.
 * Skips books already there (same normalized title and author) and repeats
 * inside the file, so re-importing the same export is a no-op.
 */
export async function importBooks(
  userId: string,
  data: z.output<typeof importBooksBody>,
): Promise<{ imported: number; skipped: number }> {
  const db = await getDb();
  const listId = await getOrCreateDefaultList(userId, "book");
  const key = (title: string, author: string | null | undefined) =>
    `${normalizeTitle(title)}\u0000${normalizeTitle(author ?? "")}`;

  const existing = await db
    .select({ title: books.title, author: books.author })
    .from(books)
    .where(eq(books.listId, listId));
  const seen = new Set(existing.map((b) => key(b.title, b.author)));

  const rows: (typeof books.$inferInsert)[] = [];
  for (const b of data.books) {
    const k = key(b.title, b.author);
    if (seen.has(k)) continue;
    seen.add(k);
    const done = b.status === "done";
    const added = b.dateAdded ? new Date(b.dateAdded) : new Date();
    const extraMetadata: Record<string, string> = { source: data.source };
    if (b.isbn) extraMetadata.isbn = b.isbn;
    if (b.rating) extraMetadata.rating = String(b.rating);
    if (b.goodreadsId) extraMetadata.goodreadsId = b.goodreadsId;
    rows.push({
      id: crypto.randomUUID(),
      listId,
      title: b.title,
      normalizedTitle: normalizeTitle(b.title),
      notes: b.review ?? null,
      link: b.goodreadsId ? `https://www.goodreads.com/book/show/${b.goodreadsId}` : null,
      // default=false: 404 when Open Library has no cover, instead of a blank 1×1 image.
      imageUrl: b.isbn
        ? `https://covers.openlibrary.org/b/isbn/${b.isbn}-M.jpg?default=false`
        : null,
      status: b.status,
      extraMetadata,
      addedBy: userId,
      createdAt: added,
      completedAt: done ? (b.dateRead ? new Date(b.dateRead) : added) : null,
      author: b.author ?? null,
      publishYear: b.year ?? null,
      pageCount: b.pages ?? null,
      currentPage: done && b.pages ? b.pages : null,
      progressPercent: done ? 100 : 0,
    });
  }

  if (rows.length > 0) {
    await db.transaction(async (tx) => {
      for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
        await tx.insert(books).values(rows.slice(i, i + IMPORT_CHUNK));
      }
      // One activity entry for the batch rather than one per book.
      await tx.insert(activity).values({
        id: crypto.randomUUID(),
        listId,
        userId,
        action: "added",
        itemTitle: `${rows.length} ${rows.length === 1 ? "book" : "books"} from ${SOURCE_NAMES[data.source]}`,
        itemType: "book",
      });
    });
    await invalidateUserCache(userId, "shelves");
  }

  return { imported: rows.length, skipped: data.books.length - rows.length };
}

type TmdbHit = Awaited<ReturnType<typeof import("@/server/services/lookup").matchTmdbMovie>>;

/**
 * Bulk-add films parsed from a Letterboxd export to the default movie shelf:
 * each is matched on TMDB (release year first, then exact title) and stored
 * like a manual add — poster, overview, genres, TMDB id. Films already on the
 * shelf (TMDB id or normalized title) are skipped and never modified; films
 * TMDB can't place are counted as unmatched. `dryRun` does the matching and
 * counting but writes nothing.
 */
export async function importMovies(
  userId: string,
  data: z.output<typeof importMoviesBody>,
  matchMovie?: (title: string, year?: number) => Promise<NonNullable<TmdbHit> | null>,
): Promise<{ imported: number; skipped: number; unmatched: number; unmatchedTitles: string[] }> {
  const db = await getDb();
  const listId = data.dryRun
    ? ((
        await db
          .select({ id: lists.id })
          .from(lists)
          .where(and(eq(lists.ownerId, userId), eq(lists.type, "movie"), eq(lists.isDefault, true)))
          .limit(1)
      )[0]?.id ?? null)
    : await getOrCreateDefaultList(userId, "movie");

  const existing = listId
    ? await db
        .select({ title: movies.normalizedTitle, tmdbId: movies.tmdbId })
        .from(movies)
        .where(eq(movies.listId, listId))
    : [];
  const shelved: ShelvedMovies = {
    titles: new Set(existing.flatMap((m) => (m.title ? [m.title] : []))),
    tmdbIds: new Set(existing.flatMap((m) => (m.tmdbId != null ? [m.tmdbId] : []))),
  };

  let match = matchMovie;
  if (!match) {
    const { matchTmdbMovie } = await import("@/server/services/lookup");
    const { enforceRateLimit } = await import("@/lib/rate-limit.server.ts");
    // Every search is a TMDB call: charge them up front so a request that
    // would overrun the lookup budget fails whole (429) before it writes.
    const wanted = new Set<string>();
    for (const row of data.movies) {
      const key = normalizeTitle(row.title);
      if (!shelved.titles.has(key)) wanted.add(`${key}\u0000${row.year ?? ""}`);
    }
    if (wanted.size > 0) await enforceRateLimit(userId, "lookup", wanted.size);
    match = (title, year) => matchTmdbMovie(title, year);
  }

  const { matched, skipped, unmatched } = await resolveMovieImport(data.movies, shelved, match);
  const unmatchedTitles = unmatched
    .slice(0, 25)
    .map((m) => (m.year ? `${m.title} (${m.year})` : m.title));
  if (data.dryRun || matched.length === 0) {
    return {
      imported: data.dryRun ? matched.length : 0,
      skipped,
      unmatched: unmatched.length,
      unmatchedTitles,
    };
  }

  const inserted = await db.transaction(async (tx) => {
    let count = 0;
    for (const { row, hit, tmdbId } of matched) {
      const done = row.status === "done";
      const when = row.date ? new Date(row.date) : new Date();
      const extraMetadata: Record<string, string> = {
        ...hit.metadata,
        source: "letterboxd",
      };
      if (row.rating) extraMetadata.rating = String(row.rating);
      if (row.letterboxdUri) extraMetadata.letterboxdUri = row.letterboxdUri;
      const id = crypto.randomUUID();
      const [made] = await tx
        .insert(movies)
        .values({
          id,
          listId: listId!,
          title: hit.title,
          normalizedTitle: normalizeTitle(hit.title),
          notes: null,
          link: safeHttpUrl(hit.link) ?? null,
          imageUrl: safeHttpUrl(hit.imageUrl) ?? null,
          status: row.status,
          extraMetadata,
          addedBy: userId,
          createdAt: when,
          completedAt: done ? when : null,
          releaseYear: optionalInteger(hit.metadata.year),
          overview: hit.metadata.overview ?? null,
          tmdbId,
        })
        .onConflictDoNothing()
        .returning({ id: movies.id });
      if (!made) continue;
      await syncGenres(tx, "movie", id, hit.metadata.genre);
      count += 1;
    }
    if (count > 0) {
      await tx.insert(activity).values({
        id: crypto.randomUUID(),
        listId: listId!,
        userId,
        action: "added",
        itemTitle: `${count} ${count === 1 ? "movie" : "movies"} from Letterboxd`,
        itemType: "movie",
      });
    }
    return count;
  });
  if (inserted > 0) await invalidateUserCache(userId, "shelves");
  return {
    imported: inserted,
    skipped: skipped + (matched.length - inserted),
    unmatched: unmatched.length,
    unmatchedTitles,
  };
}
