# API reference

REST endpoints served under `/api/*`. Each is a thin wrapper (see `src/routes/api/`) over a service in `src/server/services/`.

## Conventions

- **Auth:** every endpoint requires a signed-in Clerk session.
- **Same-site only:** state-changing requests must come from the app's own origin.
- **Bodies:** `application/json`, validated with Zod schemas in `src/lib/api/schemas/`. Other content types get `415`.
- **Verbs:** `GET` reads, `POST` creates/actions, `PATCH` partial update, `PUT` replace, `DELETE` removes.
- **Errors:** JSON `{ "error": "message" }` with a meaningful status (`400`, `401`, `404` for missing-or-not-yours, `409`, `415`, `429`). Successful writes with no payload return `204`.
- **Rate limits:** lookup and extract endpoints are rate limited per user (`429`).
- **Scoping:** all data is scoped to the authenticated user.

Path parameters are written `:name`. For exact request/response shapes read the linked route file and its schema.

## Endpoints

### ai

`GET /api/ai/status` reports `enabled` only when a model is configured **and**
the caller has `user_feature_flags.ai` (`pnpm ai:grant <email> on`). Spend
routes return 503 with the same “not set up” message when the flag is off.
Reading a cached summary or the Original copy is still allowed.

| Method | Path                                    | Source                                               |
| ------ | --------------------------------------- | ---------------------------------------------------- |
| `POST` | `/api/ai/articles/:id/autotag`          | `src/routes/api/ai/articles/$id/autotag.ts`          |
| `GET`  | `/api/ai/articles/:id/original`         | `src/routes/api/ai/articles/$id/original.ts`         |
| `POST` | `/api/ai/articles/:id/restore-original` | `src/routes/api/ai/articles/$id/restore-original.ts` |
| `GET`  | `/api/ai/articles/:id/summary`          | `src/routes/api/ai/articles/$id/summary.ts`          |
| `POST` | `/api/ai/articles/:id/summary`          | `src/routes/api/ai/articles/$id/summary.ts`          |
| `POST` | `/api/ai/articles/:id/tidy`             | `src/routes/api/ai/articles/$id/tidy.ts`             |
| `POST` | `/api/ai/organize`                      | `src/routes/api/ai/organize.ts`                      |
| `GET`  | `/api/ai/status`                        | `src/routes/api/ai/status.ts`                        |

### allowance

| Method | Path             | Source                              |
| ------ | ---------------- | ----------------------------------- |
| `GET`  | `/api/allowance` | `src/routes/api/allowance/index.ts` |

### articles

| Method | Path                    | Source                               |
| ------ | ----------------------- | ------------------------------------ |
| `POST` | `/api/articles/extract` | `src/routes/api/articles/extract.ts` |
| `POST` | `/api/articles/import`  | `src/routes/api/articles/import.ts`  |
| `POST` | `/api/articles/link`    | `src/routes/api/articles/link.ts`    |

### img

| Method | Path       | Source                  |
| ------ | ---------- | ----------------------- |
| `GET`  | `/api/img` | `src/routes/api/img.ts` |

### library

| Method   | Path                       | Source                                    |
| -------- | -------------------------- | ----------------------------------------- |
| `POST`   | `/api/library/bulk`        | `src/routes/api/library/bulk.ts`          |
| `GET`    | `/api/library/export`      | `src/routes/api/library/export.ts`        |
| `PATCH`  | `/api/library/folders/:id` | `src/routes/api/library/folders/$id.ts`   |
| `DELETE` | `/api/library/folders/:id` | `src/routes/api/library/folders/$id.ts`   |
| `POST`   | `/api/library/folders`     | `src/routes/api/library/folders/index.ts` |
| `POST`   | `/api/library/import`      | `src/routes/api/library/import.ts`        |
| `GET`    | `/api/library`             | `src/routes/api/library/index.ts`         |
| `DELETE` | `/api/library`             | `src/routes/api/library/index.ts`         |
| `GET`    | `/api/library/items/:id`   | `src/routes/api/library/items/$id.ts`     |
| `PATCH`  | `/api/library/items/:id`   | `src/routes/api/library/items/$id.ts`     |
| `DELETE` | `/api/library/items/:id`   | `src/routes/api/library/items/$id.ts`     |
| `POST`   | `/api/library/items`       | `src/routes/api/library/items/index.ts`   |
| `POST`   | `/api/library/save`        | `src/routes/api/library/save.ts`          |
| `POST`   | `/api/library/tags`        | `src/routes/api/library/tags.ts`          |

### lookup

| Method | Path                                | Source                                           |
| ------ | ----------------------------------- | ------------------------------------------------ |
| `GET`  | `/api/lookup/books`                 | `src/routes/api/lookup/books.ts`                 |
| `GET`  | `/api/lookup/link`                  | `src/routes/api/lookup/link.ts`                  |
| `GET`  | `/api/lookup/tmdb`                  | `src/routes/api/lookup/tmdb.ts`                  |
| `GET`  | `/api/lookup/watch-providers`       | `src/routes/api/lookup/watch-providers.ts`       |
| `POST` | `/api/lookup/watch-providers-batch` | `src/routes/api/lookup/watch-providers-batch.ts` |

### narrations

Owner-only (404 for anyone else). `POST /api/narrations/:id` takes an optional `{ voice }` (an id from `src/lib/narration-voices.ts`): finished audio in another voice is re-created in it; without one, the article keeps its current voice. `POST /api/narrations/run` is internal: it authenticates with the server's run secret, not a session (see ADR 0001).

| Method   | Path                           | Source                                      |
| -------- | ------------------------------ | ------------------------------------------- |
| `GET`    | `/api/narrations/:id`          | `src/routes/api/narrations/$id.ts`          |
| `POST`   | `/api/narrations/:id`          | `src/routes/api/narrations/$id.ts`          |
| `DELETE` | `/api/narrations/:id`          | `src/routes/api/narrations/$id.ts`          |
| `GET`    | `/api/narrations/:id/audio`    | `src/routes/api/narrations/$id/audio.ts`    |
| `PUT`    | `/api/narrations/:id/position` | `src/routes/api/narrations/$id/position.ts` |
| `POST`   | `/api/narrations/run`          | `src/routes/api/narrations/run.ts`          |

### research

Research (`/research`, spec in `docs/wayfinder/research/spec.md`). Every route but `status` answers 404 while Research is off (no `FIRECRAWL_API_KEY`, no AI model, or the caller lacks the `ai` feature flag). Owner-only: another user's topic, idea or run is a 404. Drafting and starting a run (and pasting a link) count against the `research` rate-limit bucket; runs spend research credits, granted with `pnpm research:grant`. `POST /api/research/run` is internal: a run handing itself off to a fresh invocation, authenticated with `RESEARCH_RUN_SECRET`, not a session (see ADR 0001). The `/api/research/debug/*` routes back the operator's debug page and answer 404 unless the caller's email is in `RESEARCH_DEBUG_EMAILS` and they have the `ai` flag.

| Method   | Path                                 | Source                                            |
| -------- | ------------------------------------ | ------------------------------------------------- |
| `GET`    | `/api/research/status`               | `src/routes/api/research/status.ts`               |
| `GET`    | `/api/research/credits`              | `src/routes/api/research/credits.ts`              |
| `GET`    | `/api/research/topics`               | `src/routes/api/research/topics/index.ts`         |
| `POST`   | `/api/research/topics`               | `src/routes/api/research/topics/index.ts`         |
| `GET`    | `/api/research/topics/:id`           | `src/routes/api/research/topics/$id.ts`           |
| `PATCH`  | `/api/research/topics/:id`           | `src/routes/api/research/topics/$id.ts`           |
| `DELETE` | `/api/research/topics/:id`           | `src/routes/api/research/topics/$id.ts`           |
| `GET`    | `/api/research/topics/:id/ideas`     | `src/routes/api/research/topics/$id/ideas.ts`     |
| `GET`    | `/api/research/topics/:id/sources`   | `src/routes/api/research/topics/$id/sources.ts`   |
| `POST`   | `/api/research/topics/:id/links`     | `src/routes/api/research/topics/$id/links.ts`     |
| `GET`    | `/api/research/ideas/:id`            | `src/routes/api/research/ideas/$id.ts`            |
| `PATCH`  | `/api/research/ideas/:id`            | `src/routes/api/research/ideas/$id.ts`            |
| `POST`   | `/api/research/ideas/merge`          | `src/routes/api/research/ideas/merge.ts`          |
| `POST`   | `/api/research/ideas/:id/validate`   | `src/routes/api/research/ideas/$id/validate.ts`   |
| `GET`    | `/api/research/topics/:id/reports`   | `src/routes/api/research/topics/$id/reports.ts`   |
| `GET`    | `/api/research/topics/:id/players`   | `src/routes/api/research/topics/$id/players.ts`   |
| `GET`    | `/api/research/reports/:id`          | `src/routes/api/research/reports/$id.ts`          |
| `POST`   | `/api/research/runs`                 | `src/routes/api/research/runs/index.ts`           |
| `GET`    | `/api/research/runs/:id`             | `src/routes/api/research/runs/$id.ts`             |
| `POST`   | `/api/research/runs/:id/start`       | `src/routes/api/research/runs/$id/start.ts`       |
| `POST`   | `/api/research/runs/:id/stop`        | `src/routes/api/research/runs/$id/stop.ts`        |
| `POST`   | `/api/research/run`                  | `src/routes/api/research/run.ts`                  |
| `GET`    | `/api/research/debug`                | `src/routes/api/research/debug/index.ts`          |
| `POST`   | `/api/research/debug/runs`           | `src/routes/api/research/debug/runs/index.ts`     |
| `GET`    | `/api/research/debug/runs/:id`       | `src/routes/api/research/debug/runs/$id.ts`       |
| `POST`   | `/api/research/debug/runs/:id/start` | `src/routes/api/research/debug/runs/$id/start.ts` |
| `POST`   | `/api/research/debug/runs/:id/stop`  | `src/routes/api/research/debug/runs/$id/stop.ts`  |

### shelves

| Method   | Path                                  | Source                                             |
| -------- | ------------------------------------- | -------------------------------------------------- |
| `GET`    | `/api/shelves/:type/:id`              | `src/routes/api/shelves/$type/$id.ts`              |
| `PATCH`  | `/api/shelves/:type/:id`              | `src/routes/api/shelves/$type/$id.ts`              |
| `DELETE` | `/api/shelves/:type/:id`              | `src/routes/api/shelves/$type/$id.ts`              |
| `GET`    | `/api/shelves/:type/duplicates`       | `src/routes/api/shelves/$type/duplicates.ts`       |
| `GET`    | `/api/shelves/:type`                  | `src/routes/api/shelves/$type/index.ts`            |
| `POST`   | `/api/shelves/:type`                  | `src/routes/api/shelves/$type/index.ts`            |
| `POST`   | `/api/shelves/book/:id/overview`      | `src/routes/api/shelves/book/$id/overview.ts`      |
| `POST`   | `/api/shelves/book/:id/page-count`    | `src/routes/api/shelves/book/$id/page-count.ts`    |
| `PUT`    | `/api/shelves/book/:id/progress`      | `src/routes/api/shelves/book/$id/progress.ts`      |
| `POST`   | `/api/shelves/book/import`            | `src/routes/api/shelves/book/import.ts`            |
| `GET`    | `/api/shelves/counts`                 | `src/routes/api/shelves/counts.ts`                 |
| `POST`   | `/api/shelves/tv/:id/episodes/toggle` | `src/routes/api/shelves/tv/$id/episodes/toggle.ts` |
| `GET`    | `/api/shelves/tv/:id/seasons/:season` | `src/routes/api/shelves/tv/$id/seasons/$season.ts` |
| `PUT`    | `/api/shelves/tv/:id/seasons/:season` | `src/routes/api/shelves/tv/$id/seasons/$season.ts` |
| `GET`    | `/api/shelves/tv/:id/seasons`         | `src/routes/api/shelves/tv/$id/seasons/index.ts`   |
| `PUT`    | `/api/shelves/tv/:id/watched`         | `src/routes/api/shelves/tv/$id/watched.ts`         |

### compass

Quarterly goals, habits and check-ins. `GET` returns raw rows; weekly totals, streaks and pace are derived in the browser (`src/lib/compass/engine.ts`).

| Method   | Path                             | Source                                        |
| -------- | -------------------------------- | --------------------------------------------- |
| `GET`    | `/api/compass`                   | `src/routes/api/compass/index.ts`             |
| `PATCH`  | `/api/compass/settings`          | `src/routes/api/compass/settings.ts`          |
| `PUT`    | `/api/compass/logs`              | `src/routes/api/compass/logs.ts`              |
| `POST`   | `/api/compass/goals`             | `src/routes/api/compass/goals/index.ts`       |
| `PATCH`  | `/api/compass/goals/:id`         | `src/routes/api/compass/goals/$id.ts`         |
| `DELETE` | `/api/compass/goals/:id`         | `src/routes/api/compass/goals/$id.ts`         |
| `PATCH`  | `/api/compass/milestones/:id`    | `src/routes/api/compass/milestones/$id.ts`    |
| `POST`   | `/api/compass/habits`            | `src/routes/api/compass/habits/index.ts`      |
| `PATCH`  | `/api/compass/habits/:id`        | `src/routes/api/compass/habits/$id.ts`        |
| `DELETE` | `/api/compass/habits/:id`        | `src/routes/api/compass/habits/$id.ts`        |
| `GET`    | `/api/compass/quarters/:quarter` | `src/routes/api/compass/quarters/$quarter.ts` |
| `PUT`    | `/api/compass/reviews`           | `src/routes/api/compass/reviews.ts`           |
| `POST`   | `/api/compass/retro`             | `src/routes/api/compass/retro.ts`             |
| `GET`    | `/api/compass/year/:year`        | `src/routes/api/compass/year/$year.ts`        |

Habit create/patch bodies take an optional `startedOn` (up to 8 weeks back) to backdate a habit. For a habit's first week, `PUT /api/compass/logs` accepts any day since that start; after that only today and the 6 days before.

### reading-links

| Method   | Path                                  | Source                                             |
| -------- | ------------------------------------- | -------------------------------------------------- |
| `GET`    | `/api/reading-links`                  | `src/routes/api/reading-links/index.ts`            |
| `GET`    | `/api/reading-links/suggestions`      | `src/routes/api/reading-links/suggestions.ts`      |
| `POST`   | `/api/reading-links`                  | `src/routes/api/reading-links/index.ts`            |
| `PATCH`  | `/api/reading-links/:id`              | `src/routes/api/reading-links/$id/index.ts`        |
| `DELETE` | `/api/reading-links/:id`              | `src/routes/api/reading-links/$id/index.ts`        |
| `POST`   | `/api/reading-links/:id/contribution` | `src/routes/api/reading-links/$id/contribution.ts` |
| `POST`   | `/api/reading-links/:id/complete`     | `src/routes/api/reading-links/$id/complete.ts`     |

Opt-in links from reading to Compass: a book to a done / not-done habit (as its progress moves) or to a milestone (when finished), and a saved-post folder to a habit (when an article in it is archived) (`GET` takes `sourceType` + `sourceId` for a source's links, or `targetType` + `targetId` for what feeds a habit or milestone; each link carries the source's title and, for books, status). `complete` marks a linked milestone done or takes that back. Folder links are `auto` or `off` only. `GET /api/reading-links/suggestions?bookId=` lists habits a finished book fed, offered for a book being read; it never creates a link. `PUT /api/shelves/book/:id/progress` also returns `links: { applied, suggestions }` for the user's links on that book, and `PATCH /api/shelves/book/:id` does when marking it read (milestones only); a book with no links returns both empty. `contribution` adds reading to a day (negative takes it back) for "Yes" and "Undo", today and the 6 days before only. Clearing a day with `PUT /api/compass/logs` (`value: 0`) also clears what linked reading added to it.

### trips

| Method   | Path                                | Source                                           |
| -------- | ----------------------------------- | ------------------------------------------------ |
| `GET`    | `/api/trips/:id`                    | `src/routes/api/trips/$id.ts`                    |
| `PATCH`  | `/api/trips/:id`                    | `src/routes/api/trips/$id.ts`                    |
| `DELETE` | `/api/trips/:id`                    | `src/routes/api/trips/$id.ts`                    |
| `GET`    | `/api/trips/:id/chat`               | `src/routes/api/trips/$id/chat.ts`               |
| `POST`   | `/api/trips/:id/chat`               | `src/routes/api/trips/$id/chat.ts`               |
| `DELETE` | `/api/trips/:id/chat`               | `src/routes/api/trips/$id/chat.ts`               |
| `POST`   | `/api/trips/:id/undo`               | `src/routes/api/trips/$id/undo.ts`               |
| `POST`   | `/api/trips/:id/hotels`             | `src/routes/api/trips/$id/hotels.ts`             |
| `PATCH`  | `/api/trips/:id/hotels/:hotelId`    | `src/routes/api/trips/$id/hotels/$hotelId.ts`    |
| `DELETE` | `/api/trips/:id/hotels/:hotelId`    | `src/routes/api/trips/$id/hotels/$hotelId.ts`    |
| `POST`   | `/api/trips/:id/items`              | `src/routes/api/trips/$id/items.ts`              |
| `PATCH`  | `/api/trips/:id/items/:itemId`      | `src/routes/api/trips/$id/items/$itemId.ts`      |
| `DELETE` | `/api/trips/:id/items/:itemId`      | `src/routes/api/trips/$id/items/$itemId.ts`      |
| `POST`   | `/api/trips/:id/items/:itemId/move` | `src/routes/api/trips/$id/items/$itemId/move.ts` |
| `GET`    | `/api/trips`                        | `src/routes/api/trips/index.ts`                  |
| `POST`   | `/api/trips`                        | `src/routes/api/trips/index.ts`                  |
