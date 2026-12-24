import { desc, sql } from "drizzle-orm";
import {
  check,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { ProgressMark } from "./book-progress.ts";

/**
 * Local user mirror for Clerk identities.
 * Clerk owns auth; we keep a row so library tables can FK `user_id`.
 * Legacy Better Auth session/account/verification tables may still exist in
 * older databases but are unused.
 */
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull(),
  image: text("image"),
  createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  purgeAfter: timestamp("purge_after", { withTimezone: true }),
});

/** App tables — snake_case columns match `migrations/0002_library.sql`. */
export const folders = pgTable(
  "folders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("folders_user_id_idx").on(t.userId)],
);

export const articles = pgTable(
  "articles",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    title: text("title").notNull(),
    author: text("author").notNull().default(""),
    siteName: text("site_name").notNull().default(""),
    source: text("source").notNull().default("blog"),
    wordCount: integer("word_count").notNull().default(0),
    readingMinutes: integer("reading_minutes").notNull().default(1),
    excerpt: text("excerpt").notNull().default(""),
    contentHtml: text("content_html").notNull().default(""),
    heroImage: text("hero_image"),
    published: text("published"),
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
    archived: boolean("archived").notNull().default(false),
    /** When it was archived (0035_reading_stats.sql). Null when it isn't, or the date is unknown. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    favorited: boolean("favorited").notNull().default(false),
    note: text("note").notNull().default(""),
    folderId: text("folder_id").references(() => folders.id, { onDelete: "set null" }),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    highlights: jsonb("highlights").$type<unknown[]>().notNull().default([]),
    /** Where the saved copy is in the Tidy lifecycle (0019_article_tidy.sql). */
    tidyState: text("tidy_state").notNull().default("pending"),
    /** The body before Tidy changed it, so the reader can restore it. */
    originalHtml: text("original_html"),
  },
  (t) => [
    // Covers the boot/listing query (WHERE user_id ORDER BY saved_at DESC,
    // id DESC). Leftmost column also serves plain user_id filters, replacing
    // the old articles_user_id_idx (dropped in 0006_library_paging.sql).
    index("articles_user_saved_idx").on(t.userId, desc(t.savedAt), desc(t.id)),
    index("articles_user_archived_idx").on(t.userId, t.archived),
    uniqueIndex("articles_user_canonical_uidx").on(t.userId, t.canonicalUrl),
  ],
);

/** Named reading lists in an order the reader chose (0036_collections.sql). */
export const collections = pgTable(
  "collections",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Leads Home. At most one per user, by the partial unique index. */
    isUpNext: boolean("is_up_next").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("collections_user_idx").on(t.userId, t.createdAt),
    uniqueIndex("collections_up_next_uidx")
      .on(t.userId)
      .where(sql`${t.isUpNext}`),
  ],
);

export const collectionItems = pgTable(
  "collection_items",
  {
    collectionId: text("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    articleId: text("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    /**
     * Only orders the rows of one collection; renumbered on every write. Unique
     * per collection, checked at commit (the SQL file has that constraint).
     */
    position: integer("position").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.articleId] }),
    index("collection_items_article_idx").on(t.articleId),
  ],
);

export type User = typeof user.$inferSelect;

// ---------- Shelves (TV / Movies / Books / Places / Restaurants / Wishlist) ----------
// Postgres port of the SQLite shelf app. Snake_case columns keep the import 1:1.

const ITEM_TYPES = ["restaurant", "movie", "tv", "book", "place", "wishlist"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const LIST_TYPES = [...ITEM_TYPES, "mixed", "trip"] as const;
type ListType = (typeof LIST_TYPES)[number];

export const ITEM_STATUSES = ["to_try", "in_progress", "done", "abandoned"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

type ItemMetadata = Record<string, string | undefined>;

export const userFeatureFlags = pgTable("user_feature_flags", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  sharing: boolean("sharing").notNull().default(false),
  /** Library AI. Off until `pnpm ai:grant`. */
  ai: boolean("ai").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: integer("window_start").notNull(),
});

export const lists = pgTable(
  "lists",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    type: text("type").notNull().$type<ListType>(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    joinCode: text("join_code").unique(),
    viewCode: text("view_code").unique(),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Set when this was made as a shared shelf (0034_shared_shelves.sql). Null
     * means personal: its members and codes, if the older app left any, count
     * for nothing. Read it through `shelf-access.server.ts`.
     */
    sharedAt: timestamp("shared_at", { withTimezone: true }),
  },
  (t) => [
    index("lists_owner_idx").on(t.ownerId),
    check("lists_shared_not_default", sql`${t.sharedAt} is null or not ${t.isDefault}`),
  ],
);

export const listMembers = pgTable(
  "list_members",
  {
    id: text("id").primaryKey(),
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("editor").$type<"owner" | "editor">(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("list_members_list_idx").on(t.listId),
    index("list_members_user_idx").on(t.userId),
    uniqueIndex("list_members_list_user_uidx").on(t.listId, t.userId),
  ],
);

function shelfBase() {
  return {
    id: text("id").primaryKey(),
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    normalizedTitle: text("normalized_title"),
    notes: text("notes"),
    link: text("link"),
    imageUrl: text("image_url"),
    status: text("status").notNull().default("to_try").$type<ItemStatus>(),
    groupName: text("group_name"),
    extraMetadata: jsonb("extra_metadata").$type<ItemMetadata>().notNull().default({}),
    /** Null once that person's account is gone; what they added to a shared shelf stays. */
    addedBy: text("added_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  };
}

export const restaurants = pgTable("restaurants", {
  ...shelfBase(),
  cuisine: text("cuisine"),
  address: text("address"),
  price: text("price"),
  rating: text("rating"),
  kind: text("kind"),
  latitude: text("latitude"),
  longitude: text("longitude"),
});

export const movies = pgTable(
  "movies",
  {
    ...shelfBase(),
    releaseYear: integer("release_year"),
    overview: text("overview"),
    tmdbId: integer("tmdb_id"),
  },
  (t) => [
    uniqueIndex("movies_list_tmdb_uidx")
      .on(t.listId, t.tmdbId)
      .where(sql`${t.tmdbId} is not null`),
    uniqueIndex("movies_list_normalized_title_uidx")
      .on(t.listId, t.normalizedTitle)
      .where(sql`${t.normalizedTitle} is not null and ${t.normalizedTitle} <> ''`),
  ],
);

export const tvShows = pgTable(
  "tv_shows",
  {
    ...shelfBase(),
    releaseYear: integer("release_year"),
    overview: text("overview"),
    tmdbId: integer("tmdb_id"),
    episodesWatched: integer("episodes_watched").notNull().default(0),
    lastEpisode: text("last_episode"),
    totalEpisodes: integer("total_episodes"),
  },
  (t) => [
    uniqueIndex("tv_shows_list_tmdb_uidx")
      .on(t.listId, t.tmdbId)
      .where(sql`${t.tmdbId} is not null`),
    uniqueIndex("tv_shows_list_normalized_title_uidx")
      .on(t.listId, t.normalizedTitle)
      .where(sql`${t.normalizedTitle} is not null and ${t.normalizedTitle} <> ''`),
  ],
);

export const books = pgTable("books", {
  ...shelfBase(),
  author: text("author"),
  publishYear: integer("publish_year"),
  overview: text("overview"),
  currentPage: integer("current_page"),
  pageCount: integer("page_count"),
  progressPercent: integer("progress_percent").notNull().default(0),
  /** When the book was paused (0033_media_links.sql). Null when it isn't, or the date is unknown. */
  pausedAt: timestamp("paused_at", { withTimezone: true }),
  /** Where the reader was before each recent change (0035_reading_stats.sql, `lib/book-progress.ts`). */
  progressLog: jsonb("progress_log").$type<ProgressMark[]>(),
});

export const places = pgTable("places", {
  ...shelfBase(),
  address: text("address"),
  rating: text("rating"),
  price: text("price"),
  kind: text("kind"),
  latitude: text("latitude"),
  longitude: text("longitude"),
});

export const wishlistItems = pgTable("wishlist_items", {
  ...shelfBase(),
  price: text("price"),
  description: text("description"),
  source: text("source"),
});

export const genres = pgTable("genres", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull().unique(),
});

export const movieGenres = pgTable(
  "movie_genres",
  {
    movieId: text("movie_id")
      .notNull()
      .references(() => movies.id, { onDelete: "cascade" }),
    genreId: text("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("movie_genres_movie_genre_uidx").on(t.movieId, t.genreId)],
);

export const tvShowGenres = pgTable(
  "tv_show_genres",
  {
    tvShowId: text("tv_show_id")
      .notNull()
      .references(() => tvShows.id, { onDelete: "cascade" }),
    genreId: text("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("tv_show_genres_show_genre_uidx").on(t.tvShowId, t.genreId)],
);

export const bookGenres = pgTable(
  "book_genres",
  {
    bookId: text("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    genreId: text("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("book_genres_book_genre_uidx").on(t.bookId, t.genreId)],
);

export const ACTIVITY_ACTIONS = [
  "added",
  "completed",
  "abandoned",
  "reverted",
  "removed",
  "joined",
  // Shared shelves only, from here on (0034_shared_shelves.sql).
  "created",
  "started",
  "progress",
  "watched",
  "unwatched",
  "edited",
  "left",
  "member_removed",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export const activity = pgTable(
  "activity",
  {
    id: text("id").primaryKey(),
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    action: text("action").notNull().$type<ActivityAction>(),
    itemTitle: text("item_title"),
    itemType: text("item_type").$type<ItemType>(),
    /** No foreign key: the entry outlives the item. Null on older rows and batch imports. */
    itemId: text("item_id"),
    /** What exactly: "S1E2", "Season 1", "35%", or who was removed. */
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("activity_list_idx").on(t.listId),
    index("activity_list_created_idx").on(t.listId, t.createdAt.desc(), t.id.desc()),
  ],
);

const itemReactions = pgTable(
  "item_reactions",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id").notNull(),
    itemType: text("item_type").notNull().$type<ItemType>(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("item_reactions_item_idx").on(t.itemType, t.itemId),
    uniqueIndex("item_reactions_item_user_uidx").on(t.itemId, t.userId),
  ],
);

export const watchedEpisodes = pgTable(
  "watched_episodes",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => tvShows.id, { onDelete: "cascade" }),
    season: integer("season").notNull(),
    number: integer("number").notNull(),
    watchedAt: timestamp("watched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("watched_episodes_item_idx").on(t.itemId),
    uniqueIndex("watched_episodes_item_ep_uidx").on(t.itemId, t.season, t.number),
  ],
);

// ---------- AI ----------

/** AI summary + organisation suggestions for one article (0016_article_ai.sql). */
export const articleAi = pgTable(
  "article_ai",
  {
    articleId: text("article_id")
      .primaryKey()
      .references(() => articles.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    summary: jsonb("summary").$type<unknown>().notNull(),
    /** sha256 of the article body the summary was made from. */
    contentHash: text("content_hash").notNull(),
    model: text("model"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("article_ai_user_idx").on(t.userId)],
);

/** Generated write-ups kept per user: feed entry summaries (0018_ai_notes.sql). Older weekly recaps and digests may remain. */
const aiNotes = pgTable(
  "ai_notes",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    content: jsonb("content").$type<unknown>().notNull(),
    model: text("model"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.key] }),
    index("ai_notes_recent_idx").on(t.userId, t.kind, desc(t.createdAt)),
  ],
);

export const schema = {
  user,
  folders,
  articles,
  userFeatureFlags,
  rateLimits,
  lists,
  listMembers,
  restaurants,
  movies,
  tvShows,
  books,
  places,
  wishlistItems,
  genres,
  movieGenres,
  tvShowGenres,
  bookGenres,
  activity,
  itemReactions,
  watchedEpisodes,
  articleAi,
  aiNotes,
};

// ---------- Narration ----------

/** Narration allowance ledger (0020_narration_allowance.sql); see src/lib/allowance.ts. */
export const allowanceEntries = pgTable(
  "allowance_entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** grant | reserve | release */
    kind: text("kind").notNull(),
    /** Signed characters: + for grant/release, − for reserve. */
    chars: integer("chars").notNull(),
    note: text("note").notNull().default(""),
    /** Not a foreign key: the history outlives deleted narrations. */
    narrationId: text("narration_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("allowance_entries_user_idx").on(t.userId, desc(t.createdAt))],
);

/** One narration per article (0021_narrations.sql); see src/lib/narration-engine.ts. */
export const narrations = pgTable(
  "narrations",
  {
    id: text("id").primaryKey(),
    articleId: text("article_id")
      .notNull()
      .unique()
      .references(() => articles.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** queued | tidying | narrating | joining | ready | paused */
    state: text("state").notNull(),
    pausedReason: text("paused_reason"),
    model: text("model").notNull(),
    /** sha256 of the article body the script was built from (stale check). */
    contentHash: text("content_hash").notNull(),
    /** The script, split into Narration parts. */
    parts: jsonb("parts").$type<string[]>().notNull(),
    reservedChars: integer("reserved_chars").notNull(),
    partsDone: integer("parts_done").notNull().default(0),
    charsSpoken: integer("chars_spoken").notNull().default(0),
    tidyAttempted: boolean("tidy_attempted").notNull().default(false),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    runId: text("run_id"),
    audioKey: text("audio_key"),
    durationSeconds: real("duration_seconds"),
    bytes: integer("bytes"),
    positionSeconds: real("position_seconds").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("narrations_user_idx").on(t.userId, t.state)],
);

/** R2 objects whose delete failed; retried when narrations are next requested. */
export const r2Orphans = pgTable("r2_orphans", {
  key: text("key").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Compass — `migrations/0029_compass.sql`. */
export const compassSettings = pgTable("compass_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull().default("UTC"),
  /** 1 = Monday, 0 = Sunday. */
  weekStart: smallint("week_start").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const compassQuarters = pgTable(
  "compass_quarters",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    quarter: smallint("quarter").notNull(),
    status: text("status").$type<"planning" | "active" | "closed">().notNull().default("active"),
    retro: text("retro"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("compass_quarters_user_idx").on(t.userId, t.year, t.quarter)],
);

export const compassGoals = pgTable(
  "compass_goals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    quarterId: text("quarter_id")
      .notNull()
      .references(() => compassQuarters.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    why: text("why"),
    color: text("color").notNull().default("persimmon"),
    sort: integer("sort").notNull().default(0),
    outcome: text("outcome").$type<"done" | "carried" | "dropped">(),
    carriedFromGoalId: text("carried_from_goal_id").references((): AnyPgColumn => compassGoals.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("compass_goals_quarter_idx").on(t.quarterId, t.sort)],
);

export const compassMilestones = pgTable(
  "compass_milestones",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    goalId: text("goal_id")
      .notNull()
      .references(() => compassGoals.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    dueOn: date("due_on", { mode: "string" }),
    weight: text("weight").$type<"S" | "M" | "L">().notNull().default("M"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("compass_milestones_goal_idx").on(t.goalId, t.sort)],
);

export const compassHabits = pgTable(
  "compass_habits",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    goalId: text("goal_id").references(() => compassGoals.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    kind: text("kind").$type<"check" | "count">().notNull().default("check"),
    target: real("target"),
    unit: text("unit"),
    sort: integer("sort").notNull().default(0),
    createdOn: date("created_on", { mode: "string" }).notNull(),
    pausedOn: date("paused_on", { mode: "string" }),
    pauses: jsonb("pauses").$type<{ from: string; to: string }[]>().notNull().default([]),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("compass_habits_user_idx").on(t.userId, t.sort)],
);

export const compassHabitSchedules = pgTable(
  "compass_habit_schedules",
  {
    id: text("id").primaryKey(),
    habitId: text("habit_id")
      .notNull()
      .references(() => compassHabits.id, { onDelete: "cascade" }),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    rule: text("rule").$type<"daily" | "days" | "per_week">().notNull(),
    days: jsonb("days").$type<number[]>().notNull().default([]),
    perWeek: smallint("per_week"),
  },
  (t) => [uniqueIndex("compass_habit_schedules_start_idx").on(t.habitId, t.startsOn)],
);

export const compassLogs = pgTable(
  "compass_logs",
  {
    habitId: text("habit_id")
      .notNull()
      .references(() => compassHabits.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    value: real("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.habitId, t.day] }),
    index("compass_logs_user_idx").on(t.userId, t.day),
  ],
);

/** Links into Compass — `migrations/0031_entity_links.sql`, `0033_media_links.sql`. */
export const entityLinks = pgTable(
  "entity_links",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sourceType: text("source_type")
      .$type<"book" | "article" | "folder" | "tv" | "movie">()
      .notNull(),
    sourceId: text("source_id").notNull(),
    targetType: text("target_type").$type<"habit" | "milestone">().notNull(),
    targetId: text("target_id").notNull(),
    mode: text("mode").$type<"ask" | "auto" | "off">().notNull().default("ask"),
    threshold: real("threshold"),
    linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("entity_links_pair_idx").on(
      t.userId,
      t.sourceType,
      t.sourceId,
      t.targetType,
      t.targetId,
    ),
    index("entity_links_target_idx").on(t.targetType, t.targetId),
  ],
);

export const compassLogContributions = pgTable(
  "compass_log_contributions",
  {
    // No foreign key: removing a link keeps the days it already ticked.
    linkId: text("link_id").notNull(),
    habitId: text("habit_id")
      .notNull()
      .references(() => compassHabits.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    amount: real("amount").notNull(),
    unit: text("unit")
      .$type<"pages" | "percent" | "minutes" | "articles" | "episodes" | "movies">()
      .notNull(),
    label: text("label"),
    counted: boolean("counted").notNull().default(true),
    /** The episodes or movie behind `amount`, so one can be taken back exactly. Empty for reading. */
    items: jsonb("items").$type<string[]>().notNull().default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.linkId, t.day] }),
    index("compass_log_contributions_habit_idx").on(t.habitId, t.day),
    index("compass_log_contributions_user_idx").on(t.userId, t.day),
  ],
);

export type CompassGoalRow = typeof compassGoals.$inferSelect;
export type CompassHabitRow = typeof compassHabits.$inferSelect;
export type CompassScheduleRow = typeof compassHabitSchedules.$inferSelect;

export const compassReviews = pgTable(
  "compass_reviews",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    quarterId: text("quarter_id")
      .notNull()
      .references(() => compassQuarters.id, { onDelete: "cascade" }),
    weekStart: date("week_start", { mode: "string" }).notNull(),
    answers: jsonb("answers")
      .$type<{ moved: string; blocked: string; change: string }>()
      .notNull()
      .default({ moved: "", blocked: "", change: "" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("compass_reviews_week_idx").on(t.quarterId, t.weekStart)],
);

/** Send to Kindle — `migrations/0032_kindle.sql`. */
export const kindleSettings = pgTable("kindle_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
