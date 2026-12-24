# Data model

Schema lives in two places that must stay in sync:

1. **SQL** — `migrations/NNNN_*.sql` (applied via `pnpm db:migrate`)
2. **Drizzle** — `src/lib/schema.ts` (TypeScript types + query builder)

Column names in Postgres are **snake_case**. Drizzle fields are **camelCase** mapped via column name strings.

---

## Entity overview

```mermaid
erDiagram
  user ||--o{ folders : owns
  user ||--o{ articles : owns
  user ||--o| user_feature_flags : has
  user ||--o{ lists : owns
  folders ||--o{ articles : contains
  user ||--o{ collections : owns
  collections ||--o{ collection_items : orders
  articles ||--o{ collection_items : "appears in"
  lists ||--o{ list_members : has
  lists ||--o{ movies : contains
  lists ||--o{ tv_shows : contains
  lists ||--o{ books : contains
  lists ||--o{ wishlist_items : contains
  lists ||--o{ restaurants : contains
  lists ||--o{ places : contains
  lists ||--o{ activity : logs
  movies }o--o{ genres : movie_genres
  tv_shows }o--o{ genres : tv_show_genres
  books }o--o{ genres : book_genres
  tv_shows ||--o{ watched_episodes : tracks
  user ||--o{ item_reactions : reacts

  user {
    text id PK
    text name
    text email UK
    timestamptz deleted_at
  }

  articles {
    text id PK
    text user_id FK
    text canonical_url
    text content_html
    text original_html
    text tidy_state
    boolean archived
    timestamptz archived_at
    jsonb tags
    jsonb highlights
  }

  lists {
    text id PK
    text owner_id FK
    text type
    boolean is_default
    timestamptz shared_at
    text join_code UK
  }

  movies {
    text id PK
    text list_id FK
    int tmdb_id
    text status
  }

  tv_shows {
    text id PK
    text list_id FK
    int tmdb_id
    int episodes_watched
  }
```

---

## Domains

### Auth mirror — `user`

Clerk owns identity. We keep a local row so library tables can FK `user_id`.

| Column                                    | Notes                                  |
| ----------------------------------------- | -------------------------------------- |
| `id`                                      | Clerk user id (text PK)                |
| `name`, `email`, `emailVerified`, `image` | Synced / upserted on first API request |
| `deleted_at`, `purge_after`               | Soft-delete / purge scheduling         |

Legacy Better Auth session/account/verification tables may exist in older DBs but are unused.

### Library — `folders`, `articles`

| Table      | Purpose                                                           |
| ---------- | ----------------------------------------------------------------- |
| `folders`  | Per-user named folders                                            |
| `articles` | Saved reads — HTML body, tags, highlights, archive/favorite flags |

Important constraints:

- Unique `(user_id, canonical_url)` — one save per URL per user
- Indexes on `(user_id)`, `(user_id, archived)`
- `folder_id` → `folders` with `ON DELETE SET NULL`
- `archived_at` is when the article was archived: set on archive, kept if it is archived again, cleared on unarchive. Null on an archived article means the date isn't known (archived before the column existed, or imported already archived). It is never filled in by guessing (0035_reading_stats.sql)
- A highlight with `undated: true` came from an import that gave no date, so its `createdAt` is a stand-in
- `tags` and `highlights` are **jsonb**
- `tidy_state` (`pending` | `tidied` | `skipped` | `failed` | `restored`) and `original_html` (the body before Tidy changed it, null otherwise) — see `src/lib/tidy-state.ts` (0019_article_tidy.sql)

### Collections — `collections`, `collection_items`

| Table              | Purpose                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `collections`      | A reader's named list; `is_up_next` marks the one that leads Home                                                         |
| `collection_items` | An article's place in a collection: `position` is 1..n, renumbered in one statement on every write (0036_collections.sql) |

- One Up Next per user: partial unique index on `(user_id) WHERE is_up_next`
- An article is in a collection once: primary key `(collection_id, article_id)`. No two share a place: unique `(collection_id, position)`, checked at commit
- Both foreign keys cascade, so deleting an article takes it out of every collection and deleting a collection leaves its articles
- "Unread" is not stored here: it is `articles.archived = false`. An archived article keeps its place
- Writers lock in one order, so none can deadlock: user row → collections by id → articles by id → items (`src/server/services/collections.ts`). Anything that deletes articles calls `lockCollections` first

### Shelves — lists + typed items

| Table                                                                    | Role                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------ |
| `lists`                                                                  | Shelf container (`type`: movie, tv, book, wishlist, …) |
| `list_members`                                                           | One row per person per shelf (`owner` / `editor`)      |
| `movies`, `tv_shows`, `books`, `wishlist_items`, `places`, `restaurants` | Typed items (UI tabs)                                  |
| `genres` + join tables                                                   | Genre tags for movie/TV/book                           |
| `activity`                                                               | List activity feed                                     |
| `item_reactions`                                                         | From the older app; unused                             |
| `watched_episodes`                                                       | Episode-level TV progress                              |

Shared item fields (via `shelfBase()` in schema): `title`, `notes`, `link`, `image_url`, `status` (`to_try` \| `done` \| `abandoned`), `group_name`, `extra_metadata`, `added_by`, timestamps.

Only `tv_shows` and `books` also allow `in_progress`.

#### Shared shelves (0034_shared_shelves.sql)

A list with `shared_at` set was made to be shared; null means personal. A default shelf can't be
shared (`lists_shared_not_default`), and lists, members and codes left by the older app's import have
no `shared_at`, so they open nothing. `src/lib/shelf-access.server.ts` is the only place that decides
who may use a shelf.

- Members see a shared shelf only while its **owner's** `user_feature_flags.sharing` is on.
- `join_code`: 16 random characters, or null when joining is closed. `view_code` is unused.
- Status, pages and `watched_episodes` belong to the item, so everyone on the shelf shares one progress.
- `added_by` goes null when that person's account is deleted: what they added stays. Deleting the
  owner's account deletes the shelf and everything on it.
- `activity` has `item_id` (not a foreign key; the entry outlives the item) and `detail` (`S1E2`,
  `Season 1`, `35%`, or the name of someone removed). It cascades with the shelf and with its author.

`books.paused_at` is set when a book is paused (`abandoned`) and cleared when it leaves that status.
Null on a paused book means the date isn't known (paused before the column existed).

`books.progress_log` (jsonb) keeps where the reader was before each progress change of the last 9
days, oldest first: `[{ at, page, percent, total }]`, where `total` is the page count at the time.
Editing the page count of a book with a saved page also adds one. Only "This week" on Home reads it,
to tell a book that moved forward from a corrected typo or another edition (`src/lib/book-progress.ts`).
Null until the first change. Marks that can't be read are ignored, and dropped on the next save.

`places` and `restaurants` keep `address`, `price` and `rating` (text, out of 5); `restaurants` adds
`cuisine`. The UI shows price and rating for restaurants only. `kind`, `latitude` and `longitude` are
unused. An item picked from Google Places stores `extra_metadata.googlePlaceId` and a Maps link, never
Google's own name or address (its terms allow only the ID to be kept).

Movie/TV uniqueness (partial indexes):

- `(list_id, tmdb_id)` when TMDB id present
- `(list_id, normalized_title)` when title present

### AI — `article_ai`, `ai_notes`

See [AI features](./ARCHITECTURE.md#ai-features).

| Table        | Role                                                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai_notes`   | Generated write-ups not tied to one article. Primary key (`user_id`, `kind`, `key`): `kind` is the feature (no feature writes here now), `key` the period (e.g. the day it was made). `content` jsonb in the feature's shape, `model` that wrote it; the newest 12 per kind are kept              |
| `article_ai` | One row per article: `summary` jsonb (`tldr`, `keyPoints`, suggested `folderId`, `clipped` when made from only the first part of a long piece; older rows may still carry an unused `tags`), `content_hash` (sha256 of the body it was made from, to flag stale summaries), `model` that wrote it |

Highlight notes (inside `articles.highlights` jsonb) are capped at 1000 chars (`HIGHLIGHT_NOTE_MAX`).

### Links into Compass — `entity_links`, `compass_log_contributions`

| Table                       | Role                                                                                                                                                                                                                                                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entity_links`              | One opt-in link: `source_type` (`book`, `tv`, `movie`, `folder`; `article` is allowed but unused) + `source_id`, `target_type` (`habit`, `milestone`) + `target_id`, and `mode` (`ask`, `auto`, `off`). Unique per user and pair                                                              |
| `compass_log_contributions` | What a link added to a habit on a day, one row per (`link_id`, `day`), apart from check-ins made by hand (`compass_logs`). `amount` + `unit` are the detail, `counted` whether the day is done, `items` jsonb the episodes (`"2:5"`) or movie behind the amount (empty for books and folders) |

Both ends of a link are polymorphic ids without foreign keys, so the service that deletes a book,
series, movie, folder, habit or milestone deletes its links in the same place. Contributions outlive
their link: unlinking never rewrites a streak. (0031_entity_links.sql, 0033_media_links.sql)

### Narration — `allowance_entries`, `narrations`, `r2_orphans`

| Table               | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `allowance_entries` | Narration allowance ledger, one row per change: `kind` `grant` (+, from `pnpm narration:grant`), `reserve` (−, a narration sets aside its script) or `release` (+, the unspoken part of a deleted unfinished narration); signed `chars`, `note`, optional `narration_id` (not a foreign key, so history outlives narrations). The sum is what the user can spend; everyone starts with none. Changes for one user are serialised with a transaction-scoped advisory lock (`src/lib/allowance-db.server.ts`)  |
| `narrations`        | One per article (unique `article_id`, cascades with it): `state` (`queued`, `tidying`, `narrating`, `joining`, `ready`, `paused`) and `paused_reason`, `parts` jsonb (the script in Narration parts), `parts_done`, `reserved_chars` / `chars_spoken` (what returns to the allowance when it ends), `tidy_attempted`, a run lease (`run_id`, `lease_until`), `content_hash` (stale check), the finished `audio_key` / `duration_seconds` / `bytes`, and the owner's `position_seconds` (0021_narrations.sql) |
| `r2_orphans`        | R2 object keys whose delete failed, retried when narration is next started                                                                                                                                                                                                                                                                                                                                                                                                                                   |

### Misc

| Table                | Role                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_feature_flags` | Per-user toggles, both off by default: `sharing` (make shared shelves and keep them open to others, `pnpm sharing:grant`); `ai` (library AI, `pnpm ai:grant`) |
| `rate_limits`        | Simple key/window counters                                                                                                                                    |
| `_migrations`        | Migration bookkeeping (not in Drizzle schema)                                                                                                                 |

---

### Retired — `trip*`, `research_*`

Trips and Research were removed from the app. Their tables (from `0012`–`0015`, `0022` and
`0023`–`0026`) are left in place so no stored data is lost; no code reads or writes them, and they
are not in `src/lib/schema.ts`. Dropping them needs a new migration.

## Migration workflow

```mermaid
flowchart TD
  A[Write migrations/0006_thing.sql] --> B[Update src/lib/schema.ts]
  B --> D["pnpm db:migrate<br/>scripts/migrate.mjs"]
  D --> F[_migrations row inserted]
```

Rules:

1. Add a **new numbered file** — never edit an already-applied migration on shared environments.
2. Keep the glob **non-recursive**: only `migrations/*.sql` is applied. `migrations/auth/` is opt-in until copied up.
3. Order is by basename; each file runs in one transaction.
4. `drizzle-kit` is a devDependency but the **canonical path is hand-written SQL**, not `drizzle-kit push`.

---

## ID conventions

- Most PKs are **text UUIDs**.
- Article ids may start URL-derived and be rewritten server-side on conflict.
- Always filter by `user_id`, or go through `shelf-access.server.ts` for shelves — ids alone are not an authorization boundary.

---

## Where code touches the schema

| Concern              | Module                                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Table definitions    | `src/lib/schema.ts`                                                                                                                                                                                                                                                      |
| Library CRUD         | `src/server/services/library.ts`, `library-folders.ts`, `library-bulk.ts`                                                                                                                                                                                                |
| Collections          | `src/server/services/collections.ts`, `src/lib/collections.ts` (ordering, shared with the client)                                                                                                                                                                        |
| Article extract/save | `src/server/services/articles.ts`                                                                                                                                                                                                                                        |
| Shelves CRUD         | `src/server/services/shelves.ts` (reads), `shelves-write.ts` (writes), `src/lib/shelves-db.server.ts` (helpers), `src/lib/shelf-access.server.ts` (who may use what), `src/server/services/shared-shelves.ts` (shared shelves), `src/lib/shelves.ts` (client-safe types) |
| Lookups / episodes   | `src/server/services/lookup.ts`, `episodes.ts`                                                                                                                                                                                                                           |
| DB client            | `src/lib/db.server.ts`                                                                                                                                                                                                                                                   |
