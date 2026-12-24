import "@tanstack/react-start/server-only";
import { and, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import type {
  HabitLinkEvent,
  LinkOutcome,
  LinkSourceType,
  LinkSuggestion,
  MilestoneLinkEvent,
  ReadingLink,
} from "@/lib/api/reading-links";
import {
  completeInput,
  contributionInput,
  linkIdParams,
  linkInput,
  linkPatch,
  linkQuery,
  suggestionQuery,
} from "@/lib/api/schemas/reading-links";
import { addDays } from "@/lib/compass/dates";
import {
  readingCounts,
  readingDelta,
  suggestFromFinished,
  type BookPosition,
} from "@/lib/compass/reading";
import { getDb, type AppDb } from "@/lib/db.server";
import { uid } from "@/lib/id";
import {
  books,
  compassGoals,
  compassHabits,
  compassLogContributions,
  compassLogs,
  compassMilestones,
  entityLinks,
  folders,
  movies,
  tvShows,
  watchedEpisodes,
  type CompassHabitRow,
} from "@/lib/schema";
import { findPersonalItem } from "@/lib/shelf-access.server.ts";
import { badRequest, notFound } from "@/server/http";
import { clockFor } from "@/server/services/compass";

export {
  completeInput,
  contributionInput,
  linkIdParams,
  linkInput,
  linkPatch,
  linkQuery,
  suggestionQuery,
};

/**
 * Links from reading and watching to Compass. Always opt-in: with no link,
 * nothing happens here. A link's mode decides what happens: `auto` counts it
 * and offers Undo, `ask` offers it and waits, `off` is quiet.
 *
 * - A book feeds a done / not-done habit as its progress moves, and a
 *   milestone when it is finished.
 * - A series feeds a habit as its episodes are ticked, however many at once,
 *   and a milestone when it is finished. A movie feeds either when it is
 *   watched. Unticking takes back exactly what was added (see `syncItems`).
 * - A saved-post folder feeds a habit when an article in it is archived. The
 *   library saves offline-first, so there is nowhere to ask: folder links tick
 *   automatically or not at all.
 *
 * What a link adds to a habit is kept in `compass_log_contributions`, apart
 * from the habit's own check-ins, so a manual tick and an automatic one never
 * collide.
 */

type LinkRow = typeof entityLinks.$inferSelect;
const toLink = (
  r: LinkRow,
  source: { title: string; status: string | null } | null = null,
): ReadingLink => ({
  id: r.id,
  // The column also allows "article", which nothing has ever written.
  sourceType: r.sourceType as LinkSourceType,
  sourceId: r.sourceId,
  sourceTitle: source?.title ?? null,
  sourceStatus: source?.status ?? null,
  targetType: r.targetType,
  targetId: r.targetId,
  mode: r.mode,
});

/** A milestone of a goal that is still in play and not yet done. */
async function openMilestone(db: AppDb, userId: string, milestoneId: string) {
  const [m] = await db
    .select({
      id: compassMilestones.id,
      title: compassMilestones.title,
      doneAt: compassMilestones.doneAt,
      outcome: compassGoals.outcome,
    })
    .from(compassMilestones)
    .innerJoin(compassGoals, eq(compassGoals.id, compassMilestones.goalId))
    .where(and(eq(compassMilestones.id, milestoneId), eq(compassMilestones.userId, userId)))
    .limit(1);
  if (!m || m.outcome) throw notFound("That milestone no longer exists.");
  return m;
}

async function activeCheckHabit(
  db: AppDb,
  userId: string,
  habitId: string,
): Promise<CompassHabitRow> {
  const [habit] = await db
    .select()
    .from(compassHabits)
    .where(and(eq(compassHabits.id, habitId), eq(compassHabits.userId, userId)))
    .limit(1);
  if (!habit || habit.archivedAt) throw notFound("That habit no longer exists.");
  if (habit.kind !== "check") {
    throw badRequest("Only a done / not-done habit can be linked for now.");
  }
  return habit;
}

async function ownedLink(db: AppDb, userId: string, id: string): Promise<LinkRow> {
  const [row] = await db
    .select()
    .from(entityLinks)
    .where(and(eq(entityLinks.id, id), eq(entityLinks.userId, userId)))
    .limit(1);
  if (!row) throw notFound("That link no longer exists.");
  return row;
}

export async function listLinks(
  userId: string,
  q: z.output<typeof linkQuery>,
): Promise<ReadingLink[]> {
  const db = await getDb();
  const where = [eq(entityLinks.userId, userId)];
  if (q.sourceType && q.sourceId) {
    where.push(eq(entityLinks.sourceType, q.sourceType), eq(entityLinks.sourceId, q.sourceId));
  } else {
    where.push(
      eq(entityLinks.targetType, q.targetType ?? "habit"),
      eq(entityLinks.targetId, q.targetId ?? ""),
    );
  }

  const rows = await db
    .select()
    .from(entityLinks)
    .where(and(...where));
  const ids = (type: LinkSourceType) =>
    rows.filter((r) => r.sourceType === type).map((r) => r.sourceId);
  const folderIds = ids("folder");
  // Titles come only from sources this user's own links point at.
  const shelfRows = async (table: typeof books | typeof tvShows | typeof movies, of: string[]) =>
    of.length
      ? db
          .select({ id: table.id, title: table.title, status: table.status })
          .from(table)
          .where(inArray(table.id, of))
      : [];
  const shelved = [
    ...(await shelfRows(books, ids("book"))),
    ...(await shelfRows(tvShows, ids("tv"))),
    ...(await shelfRows(movies, ids("movie"))),
  ];
  const folderRows = folderIds.length
    ? await db
        .select({ id: folders.id, name: folders.name })
        .from(folders)
        .where(and(eq(folders.userId, userId), inArray(folders.id, folderIds)))
    : [];
  const sourceOf = new Map<string, { title: string; status: string | null }>([
    ...shelved.map((s) => [s.id, { title: s.title, status: s.status }] as const),
    ...folderRows.map((f) => [f.id, { title: f.name, status: null }] as const),
  ]);
  return rows.map((r) => toLink(r, sourceOf.get(r.sourceId) ?? null));
}

/**
 * Habits a finished book fed, offered for a book that is being read now. Only
 * a suggestion: the reader decides whether to link. Nothing is offered for a
 * book that is not in progress, or for a habit it is already linked to.
 */
export async function suggestLinks(
  userId: string,
  q: z.output<typeof suggestionQuery>,
): Promise<LinkSuggestion[]> {
  const book = await findPersonalItem(userId, "book", q.bookId);
  if (!book || book.status !== "in_progress") return [];

  const db = await getDb();
  const mine = await db
    .select({ habitId: entityLinks.targetId, mode: entityLinks.mode, bookId: entityLinks.sourceId })
    .from(entityLinks)
    .where(
      and(
        eq(entityLinks.userId, userId),
        eq(entityLinks.sourceType, "book"),
        eq(entityLinks.targetType, "habit"),
        ne(entityLinks.mode, "off"),
      ),
    );
  const linked = new Set(mine.filter((l) => l.bookId === q.bookId).map((l) => l.habitId));
  const candidates = mine.filter((l) => l.bookId !== q.bookId && !linked.has(l.habitId));
  if (candidates.length === 0) return [];

  const finished = await db
    .select({ id: books.id, title: books.title, completedAt: books.completedAt })
    .from(books)
    .where(
      and(
        inArray(
          books.id,
          candidates.map((c) => c.bookId),
        ),
        eq(books.status, "done"),
      ),
    );
  const picks = suggestFromFinished(
    candidates.flatMap((c) => (c.mode === "off" ? [] : [{ ...c, mode: c.mode }])),
    finished.map((b) => ({
      id: b.id,
      title: b.title,
      completedAt: b.completedAt?.getTime() ?? null,
    })),
  );
  if (picks.length === 0) return [];

  const habits = await db
    .select({ id: compassHabits.id, name: compassHabits.name, kind: compassHabits.kind })
    .from(compassHabits)
    .where(
      and(
        eq(compassHabits.userId, userId),
        isNull(compassHabits.archivedAt),
        inArray(
          compassHabits.id,
          picks.map((p) => p.habitId),
        ),
      ),
    );
  const nameOf = new Map(habits.filter((h) => h.kind === "check").map((h) => [h.id, h.name]));
  return picks.flatMap((p) => {
    const habitName = nameOf.get(p.habitId);
    return habitName ? [{ ...p, habitName }] : [];
  });
}

const SOURCE_NAMES = { book: "Book", tv: "Series", movie: "Movie" } as const;

export async function createLink(
  userId: string,
  input: z.output<typeof linkInput>,
): Promise<ReadingLink> {
  const db = await getDb();

  if (input.sourceType !== "folder") {
    // Only things on your own shelves: on a shared one, someone else's tick would move your habits.
    if (!(await findPersonalItem(userId, input.sourceType, input.sourceId)))
      throw notFound(`${SOURCE_NAMES[input.sourceType]} not found.`);
  } else {
    const [folder] = await db
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.id, input.sourceId), eq(folders.userId, userId)))
      .limit(1);
    if (!folder) throw notFound("Folder not found.");
    if (input.targetType !== "habit") {
      throw badRequest("A saved-post folder can only count toward a habit.");
    }
    if (input.mode === "ask") {
      throw badRequest("A saved-post folder ticks the habit automatically, or not at all.");
    }
  }

  if (input.targetType === "habit") {
    await activeCheckHabit(db, userId, input.targetId);
  } else {
    const m = await openMilestone(db, userId, input.targetId);
    if (m.doneAt) throw badRequest("That milestone is already done.");
  }

  const [row] = await db
    .insert(entityLinks)
    .values({
      id: uid(),
      userId,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      targetType: input.targetType,
      targetId: input.targetId,
      mode: input.mode,
    })
    .onConflictDoUpdate({
      target: [
        entityLinks.userId,
        entityLinks.sourceType,
        entityLinks.sourceId,
        entityLinks.targetType,
        entityLinks.targetId,
      ],
      set: { mode: input.mode },
    })
    .returning();
  return toLink(row);
}

export async function updateLink(
  userId: string,
  id: string,
  patch: z.output<typeof linkPatch>,
): Promise<ReadingLink> {
  const db = await getDb();
  const link = await ownedLink(db, userId, id);
  if (link.sourceType === "folder" && patch.mode === "ask") {
    throw badRequest("A saved-post folder ticks the habit automatically, or not at all.");
  }
  const [row] = await db
    .update(entityLinks)
    .set({ mode: patch.mode })
    .where(eq(entityLinks.id, id))
    .returning();
  return toLink(row);
}

/** Removes the link. Days it already ticked stay, so streaks don't change under you. */
export async function deleteLink(userId: string, id: string): Promise<void> {
  const db = await getDb();
  await ownedLink(db, userId, id);
  await db.delete(entityLinks).where(eq(entityLinks.id, id));
}

type DayState = { counted: boolean };

/**
 * Add `delta` to a link's reading on `day` (negative takes it back). Returns
 * whether the link counted the day before and after, so callers can tell a
 * fresh tick from more reading on a day that was already done.
 */
async function addReading(
  db: AppDb,
  link: LinkRow,
  habitId: string,
  day: string,
  delta: number,
  unit: "pages" | "percent" | "articles",
  label: string,
): Promise<{ before: DayState; after: DayState }> {
  const [existing] = await db
    .select()
    .from(compassLogContributions)
    .where(and(eq(compassLogContributions.linkId, link.id), eq(compassLogContributions.day, day)))
    .limit(1);

  // Pages, percent and articles don't add up; a change of unit starts the day over.
  const base = existing && existing.unit === unit ? existing.amount : 0;
  const amount = Math.max(0, base + delta);
  const before = { counted: existing?.counted ?? false };

  if (amount === 0) {
    if (existing) {
      await db
        .delete(compassLogContributions)
        .where(
          and(eq(compassLogContributions.linkId, link.id), eq(compassLogContributions.day, day)),
        );
    }
    return { before, after: { counted: false } };
  }

  const counted = readingCounts(amount, unit, link.threshold);
  await db
    .insert(compassLogContributions)
    .values({
      linkId: link.id,
      habitId,
      userId: link.userId,
      day,
      amount,
      unit,
      label,
      counted,
    })
    .onConflictDoUpdate({
      target: [compassLogContributions.linkId, compassLogContributions.day],
      set: { amount, unit, label, counted, updatedAt: new Date() },
    });
  return { before, after: { counted } };
}

// ---------- Series and movies ----------

type MediaType = "tv" | "movie";
const mediaUnit = (type: MediaType) => (type === "tv" ? "episodes" : "movies");

/** How an episode is named in a contribution's `items`. */
export const episodeKey = (season: number, number: number) => `${season}:${number}`;
/** A movie is one thing: either watched or not. */
const MOVIE_ITEM = "movie";

/** Check-ins can change for today and this many days before; older days are history. */
const DAYS_BACK = 6;

type Tx = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

/** What is ticked on the shelf right now for a link's source. */
async function tickedItems(tx: Tx, link: LinkRow): Promise<Set<string>> {
  if (link.sourceType === "movie") {
    const [movie] = await tx
      .select({ status: movies.status })
      .from(movies)
      .where(eq(movies.id, link.sourceId))
      .limit(1);
    return new Set(movie?.status === "done" ? [MOVIE_ITEM] : []);
  }
  const rows = await tx
    .select({ season: watchedEpisodes.season, number: watchedEpisodes.number })
    .from(watchedEpisodes)
    .where(eq(watchedEpisodes.itemId, link.sourceId));
  return new Set(rows.map((r) => episodeKey(r.season, r.number)));
}

/**
 * Bring a series or movie link's days in line with the shelf, then change one
 * day: anything no longer ticked is taken off the last 7 days, `drop` leaves
 * `day` and `add` joins it. A day with nothing left loses its automatic tick.
 *
 * Each day remembers what it is made of, so this is exact and safe to repeat:
 * nothing counts twice, goes below zero, or takes back what this link never
 * added. Days outside the window keep what they had, so clearing a series to
 * watch it again doesn't rewrite old streaks. The link's row is locked, and the
 * shelf read after that, so two ticks at once can't lose one another.
 */
async function syncItems(
  db: AppDb,
  link: LinkRow,
  change: {
    today: string;
    day: string;
    label: string;
    add?: string[];
    /** Only add when the day already counts through this link. */
    joinOnly?: boolean;
    drop?: string[];
  },
): Promise<{ added: string[]; changed: boolean }> {
  return db.transaction(async (tx) => {
    const [held] = await tx
      .select({ id: entityLinks.id })
      .from(entityLinks)
      .where(eq(entityLinks.id, link.id))
      .for("update");
    if (!held) return { added: [], changed: false };

    const ticked = await tickedItems(tx, link);
    const rows = await tx
      .select({ day: compassLogContributions.day, items: compassLogContributions.items })
      .from(compassLogContributions)
      .where(
        and(
          eq(compassLogContributions.linkId, link.id),
          gte(compassLogContributions.day, addDays(change.today, -DAYS_BACK)),
        ),
      );
    const before = new Map(rows.map((r) => [r.day, r.items]));
    const dropped = new Set(change.drop);
    const after = new Map(
      rows.map((r) => [
        r.day,
        r.items.filter((k) => ticked.has(k) && !(r.day === change.day && dropped.has(k))),
      ]),
    );

    const onDay = after.get(change.day) ?? [];
    const taken = new Set([...after.values()].flat());
    const added =
      change.joinOnly && onDay.length === 0
        ? []
        : [...new Set(change.add)].filter((k) => ticked.has(k) && !taken.has(k));
    if (added.length) after.set(change.day, [...onDay, ...added]);

    let changed = false;
    for (const [day, items] of after) {
      // Items are only ever filtered out or appended, so the same length with nothing added is the same day.
      const appended = day === change.day && added.length > 0;
      if (!appended && items.length === before.get(day)?.length) continue;
      changed = true;
      if (items.length === 0) {
        await tx
          .delete(compassLogContributions)
          .where(
            and(eq(compassLogContributions.linkId, link.id), eq(compassLogContributions.day, day)),
          );
        continue;
      }
      const values = { amount: items.length, items, counted: true, label: change.label };
      await tx
        .insert(compassLogContributions)
        .values({
          linkId: link.id,
          habitId: link.targetId,
          userId: link.userId,
          day,
          unit: mediaUnit(link.sourceType as MediaType),
          ...values,
        })
        .onConflictDoUpdate({
          target: [compassLogContributions.linkId, compassLogContributions.day],
          set: { ...values, updatedAt: new Date() },
        });
    }
    return { added, changed };
  });
}

/** Whether a habit already counts as done that day, by hand or through any link. */
async function dayDone(db: AppDb, habitId: string, day: string): Promise<boolean> {
  const [manual] = await db
    .select({ day: compassLogs.day })
    .from(compassLogs)
    .where(and(eq(compassLogs.habitId, habitId), eq(compassLogs.day, day)))
    .limit(1);
  if (manual) return true;
  const [auto] = await db
    .select({ day: compassLogContributions.day })
    .from(compassLogContributions)
    .where(
      and(
        eq(compassLogContributions.habitId, habitId),
        eq(compassLogContributions.day, day),
        eq(compassLogContributions.counted, true),
      ),
    )
    .limit(1);
  return !!auto;
}

/**
 * Called after a series' ticks or a movie's status change. `ticked` is what
 * this change newly ticked (empty when it only unticked). However many
 * episodes that is, it is one tick for today. Like `onBookProgress`, it never
 * throws into the save that triggered it.
 */
async function onMediaChanged(
  userId: string,
  type: MediaType,
  source: { id: string; title: string },
  ticked: string[],
): Promise<LinkOutcome> {
  try {
    const db = await getDb();
    // Every mode: taking back what was counted applies even to a link since switched off.
    const links = await db
      .select()
      .from(entityLinks)
      .where(
        and(
          eq(entityLinks.userId, userId),
          eq(entityLinks.sourceType, type),
          eq(entityLinks.sourceId, source.id),
          eq(entityLinks.targetType, "habit"),
        ),
      );
    const out: LinkOutcome = { applied: [], suggestions: [] };
    if (links.length === 0) return out;

    const { today } = await clockFor(db, userId);
    for (const link of links) {
      const [habit] = await db
        .select()
        .from(compassHabits)
        .where(and(eq(compassHabits.id, link.targetId), isNull(compassHabits.archivedAt)))
        .limit(1);
      const counts =
        !!habit &&
        habit.kind === "check" &&
        today >= habit.createdOn &&
        link.mode !== "off" &&
        ticked.length > 0;
      const wasDone = counts && (await dayDone(db, habit.id, today));
      const r = await syncItems(db, link, {
        today,
        day: today,
        label: source.title,
        add: counts ? ticked : [],
        // Once today was accepted, more episodes belong to it without asking again.
        joinOnly: link.mode === "ask",
      });
      if (r.changed) out.changed = true;
      if (!counts || wasDone) continue;
      const items = link.mode === "auto" ? r.added : ticked;
      if (items.length === 0) continue;
      (link.mode === "auto" ? out.applied : out.suggestions).push({
        kind: "habit",
        linkId: link.id,
        habitId: habit.id,
        habitName: habit.name,
        day: today,
        delta: items.length,
        unit: mediaUnit(type),
        items,
        label: source.title,
      });
    }
    return out;
  } catch (err) {
    console.error("[reading-links] onMediaChanged failed", err);
    return { applied: [], suggestions: [] };
  }
}

/** After episodes were ticked or unticked; `finished` when that completed the series. */
export async function onEpisodesChanged(
  userId: string,
  show: { id: string; title: string },
  ticked: string[],
  finished: boolean,
): Promise<LinkOutcome> {
  const out = await onMediaChanged(userId, "tv", show, ticked);
  return finished ? merged(out, await onFinished(userId, "tv", show)) : out;
}

/** After a movie became watched, or stopped being. */
export async function onMovieWatched(
  userId: string,
  movie: { id: string; title: string },
  watched: boolean,
): Promise<LinkOutcome> {
  const out = await onMediaChanged(userId, "movie", movie, watched ? [MOVIE_ITEM] : []);
  return watched ? merged(out, await onFinished(userId, "movie", movie)) : out;
}

const merged = (a: LinkOutcome, b: LinkOutcome): LinkOutcome => ({
  ...a,
  applied: [...a.applied, ...b.applied],
  suggestions: [...a.suggestions, ...b.suggestions],
});

/** Forget links from something being deleted. Days it already counted stay. */
export async function deleteLinksFrom(
  tx: Tx,
  userId: string,
  sourceType: LinkSourceType,
  sourceId: string,
): Promise<void> {
  await tx
    .delete(entityLinks)
    .where(
      and(
        eq(entityLinks.userId, userId),
        eq(entityLinks.sourceType, sourceType),
        eq(entityLinks.sourceId, sourceId),
      ),
    );
}

/** "Yes" and "Undo": add to a recent day, or take it back. */
export async function applyContribution(
  userId: string,
  linkId: string,
  input: z.output<typeof contributionInput>,
): Promise<void> {
  const db = await getDb();
  const link = await ownedLink(db, userId, linkId);
  const media = link.sourceType === "tv" || link.sourceType === "movie";
  if (link.targetType !== "habit" || (!media && link.sourceType !== "book")) {
    throw badRequest("That link doesn't count toward a habit.");
  }
  if (media !== "items" in input) {
    throw badRequest("That isn't something this link counts.");
  }
  const habit = await activeCheckHabit(db, userId, link.targetId);
  const { today } = await clockFor(db, userId);
  if (input.day > today || input.day < addDays(today, -DAYS_BACK) || input.day < habit.createdOn) {
    throw badRequest("This can be changed for today and the 6 days before only.");
  }
  if ("items" in input) {
    const source = await findPersonalItem(userId, link.sourceType as MediaType, link.sourceId);
    if (!source) throw notFound("That isn't on your shelf any more.");
    const change = input.counted ? { add: input.items } : { drop: input.items };
    await syncItems(db, link, { today, day: input.day, label: source.title, ...change });
    return;
  }
  const book = await findPersonalItem(userId, "book", link.sourceId);
  await addReading(db, link, habit.id, input.day, input.delta, input.unit, book?.title ?? "A book");
}

/**
 * Called after a book's progress is saved. Applies `auto` links and returns
 * what `ask` links could do. Never throws into the save: the book update has
 * already succeeded, so a failure here only means no link prompt this time.
 */
export async function onBookProgress(
  userId: string,
  book: { id: string; title: string },
  before: BookPosition,
  after: BookPosition,
): Promise<LinkOutcome> {
  const none: LinkOutcome = { applied: [], suggestions: [] };
  try {
    const change = readingDelta(before, after);
    if (!change) return none;

    const db = await getDb();
    const links = await db
      .select()
      .from(entityLinks)
      .where(
        and(
          eq(entityLinks.userId, userId),
          eq(entityLinks.sourceType, "book"),
          eq(entityLinks.sourceId, book.id),
          eq(entityLinks.targetType, "habit"),
          ne(entityLinks.mode, "off"),
        ),
      );
    if (links.length === 0) return none;

    const { today } = await clockFor(db, userId);
    const out: LinkOutcome = { applied: [], suggestions: [] };

    for (const link of links) {
      const [habit] = await db
        .select()
        .from(compassHabits)
        .where(and(eq(compassHabits.id, link.targetId), isNull(compassHabits.archivedAt)))
        .limit(1);
      if (!habit || habit.kind !== "check" || today < habit.createdOn) continue;

      const [manual] = await db
        .select({ day: compassLogs.day })
        .from(compassLogs)
        .where(and(eq(compassLogs.habitId, habit.id), eq(compassLogs.day, today)))
        .limit(1);
      const event: HabitLinkEvent = {
        kind: "habit",
        linkId: link.id,
        habitId: habit.id,
        habitName: habit.name,
        day: today,
        delta: change.delta,
        unit: change.unit,
        label: book.title,
      };

      if (link.mode === "auto") {
        const r = await addReading(
          db,
          link,
          habit.id,
          today,
          change.delta,
          change.unit,
          book.title,
        );
        // Only a new tick is worth a toast, and only when it wasn't already ticked by hand.
        if (!manual && !r.before.counted && r.after.counted) out.applied.push(event);
      } else if (change.delta > 0 && !manual) {
        const [done] = await db
          .select({ day: compassLogContributions.day })
          .from(compassLogContributions)
          .where(
            and(
              eq(compassLogContributions.habitId, habit.id),
              eq(compassLogContributions.day, today),
              eq(compassLogContributions.counted, true),
            ),
          )
          .limit(1);
        if (!done) out.suggestions.push(event);
      }
    }
    return out;
  } catch (err) {
    console.error("[reading-links] onBookProgress failed", err);
    return none;
  }
}

/**
 * Called when a book, series or movie becomes finished (a book's progress
 * reaches the end, a series' last episode is ticked, or it is marked read or
 * watched). Completes the milestones it is linked to (`auto`) or offers to
 * (`ask`). A milestone is not reopened if the source is later unfinished: that
 * could be a rewatch, or a milestone ticked by hand. Like `onBookProgress`, it
 * never throws into the save that triggered it.
 */
export async function onFinished(
  userId: string,
  sourceType: Exclude<LinkSourceType, "folder">,
  source: { id: string; title: string },
): Promise<LinkOutcome> {
  const out: LinkOutcome = { applied: [], suggestions: [] };
  try {
    const db = await getDb();
    const links = await db
      .select()
      .from(entityLinks)
      .where(
        and(
          eq(entityLinks.userId, userId),
          eq(entityLinks.sourceType, sourceType),
          eq(entityLinks.sourceId, source.id),
          eq(entityLinks.targetType, "milestone"),
          ne(entityLinks.mode, "off"),
        ),
      );
    for (const link of links) {
      const m = await openMilestone(db, userId, link.targetId).catch(() => null);
      // A milestone already done, or of a goal that has ended, has nothing to offer.
      if (!m || m.doneAt) continue;
      const event: MilestoneLinkEvent = {
        kind: "milestone",
        sourceType,
        linkId: link.id,
        milestoneId: m.id,
        milestoneTitle: m.title,
        label: source.title,
      };
      if (link.mode === "auto") {
        await db
          .update(compassMilestones)
          .set({ doneAt: new Date() })
          .where(and(eq(compassMilestones.id, m.id), eq(compassMilestones.userId, userId)));
        out.applied.push(event);
      } else {
        out.suggestions.push(event);
      }
    }
    return out;
  } catch (err) {
    console.error("[reading-links] onFinished failed", err);
    return { applied: [], suggestions: [] };
  }
}

/** "Yes" and "Undo" for a linked milestone: mark it done, or take that back. */
export async function completeLinkedMilestone(
  userId: string,
  linkId: string,
  input: z.output<typeof completeInput>,
): Promise<void> {
  const db = await getDb();
  const link = await ownedLink(db, userId, linkId);
  if (link.targetType !== "milestone") {
    throw badRequest("That link doesn't count toward a milestone.");
  }
  await openMilestone(db, userId, link.targetId);
  await db
    .update(compassMilestones)
    .set({ doneAt: input.done ? new Date() : null })
    .where(and(eq(compassMilestones.id, link.targetId), eq(compassMilestones.userId, userId)));
}

/**
 * Called when an article is archived (or put back). Counts it toward habits
 * linked to the article's folder: +1 on today, taken back if it is unarchived
 * the same day. Never throws into the save that triggered it.
 */
export async function onArticleArchived(
  userId: string,
  article: { folderId: string | null },
  archived: boolean,
): Promise<void> {
  if (!article.folderId) return;
  try {
    const db = await getDb();
    const links = await db
      .select()
      .from(entityLinks)
      .where(
        and(
          eq(entityLinks.userId, userId),
          eq(entityLinks.sourceType, "folder"),
          eq(entityLinks.sourceId, article.folderId),
          eq(entityLinks.targetType, "habit"),
          eq(entityLinks.mode, "auto"),
        ),
      );
    if (links.length === 0) return;

    const [folder] = await db
      .select({ name: folders.name })
      .from(folders)
      .where(and(eq(folders.id, article.folderId), eq(folders.userId, userId)))
      .limit(1);
    const { today } = await clockFor(db, userId);
    for (const link of links) {
      const [habit] = await db
        .select()
        .from(compassHabits)
        .where(and(eq(compassHabits.id, link.targetId), isNull(compassHabits.archivedAt)))
        .limit(1);
      if (!habit || habit.kind !== "check" || today < habit.createdOn) continue;
      await addReading(
        db,
        link,
        habit.id,
        today,
        archived ? 1 : -1,
        "articles",
        folder?.name ?? "Saved posts",
      );
    }
  } catch (err) {
    console.error("[reading-links] onArticleArchived failed", err);
  }
}
