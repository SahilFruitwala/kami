# API reference

REST endpoints served under `/api/*`. Each is a thin wrapper (see `src/routes/api/`) over a service in `src/server/services/`.

## Conventions

- **Auth:** every endpoint requires a signed-in Clerk session, except `/api/warm`.
- **Same-site only:** state-changing requests must come from the app's own origin.
- **Bodies:** `application/json`, validated with Zod schemas in `src/lib/api/schemas/`. Other content types get `415`.
- **Verbs:** `GET` reads, `POST` creates/actions, `PATCH` partial update, `PUT` replace, `DELETE` removes.
- **Errors:** JSON `{ "error": "message" }` with a meaningful status (`400`, `401`, `403` when you may see something but not manage it, `404` for missing-or-not-yours, `409`, `415`, `429`). Successful writes with no payload return `204`.
- **Rate limits:** lookup and extract endpoints are rate limited per user (`429`).
- **Scoping:** all data is scoped to the authenticated user, plus the shared shelves they belong to.

Path parameters are written `:name`. For exact request/response shapes read the linked route file and its schema.

## Endpoints

### account

`DELETE /api/account` deletes everything KAMI keeps for the caller and then their
Clerk user, and can't be undone. Shared shelves they own go too; what they added to
other people's stays, without their name. If Clerk fails it answers `502` with the
data already gone, and calling it again finishes the job.

| Method   | Path           | Source                      |
| -------- | -------------- | --------------------------- |
| `DELETE` | `/api/account` | `src/routes/api/account.ts` |

### ai

`GET /api/ai/status` reports `enabled` only when a model is configured **and**
the caller has `user_feature_flags.ai` (`pnpm ai:grant <email> on`). Spend
routes return 503 with the same “not set up” message when the flag is off.
Reading a cached summary or the Original copy is still allowed.

Any request can carry `x-kami-ai: off`, and then nothing is sent to an AI model
because of it: saves aren't tidied or repaired with AI in the background, and spend
routes answer as if the flag were off. The iOS app sends it until the user has agreed.
`GET /api/ai/status` ignores it, so the app knows whether there is something to ask about.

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

### warm

Wakes the server while a page is still loading Clerk. The one endpoint that needs no session:
it reads nothing and answers `204`. When the browser looks signed in, it also wakes the database
after answering, at most once a minute per server instance.

| Method | Path        | Source                   |
| ------ | ----------- | ------------------------ |
| `GET`  | `/api/warm` | `src/routes/api/warm.ts` |

### collections

Reading lists in the reader's order. Every write answers `{ collections }`, all of the user's
collections as it left them: `{ id, name, isUpNext, articleIds }`, oldest first, `articleIds` in
reading order. Somebody else's collection or article is a `404`. An id with a control character in it is
a `400`; in a name they are left out. The first page of
`GET /api/library` carries the same list as `collections`, plus `queued`: the first unread Up Next
articles that aren't on that page.

- `POST /api/collections` takes `{ id, name }` with an id made by the client, so a retry is
  harmless. `409` at 50 collections.
- `PATCH /api/collections/:id` takes `{ name?, upNext? }`. `upNext: true` takes it off any other.
- `POST /api/collections/:id/items` takes `{ articleIds, after? }`. Articles already in it stay
  where they are; ones that aren't yours are listed in `missing` and the rest are added (`404` when
  none is left). `409` when it is full (500 articles).
- `PATCH /api/collections/:id/items/:articleId` takes `{ after }`. `404` when the article is no
  longer in it.
- `POST /api/collections/replace-article` takes `{ from, to }`: `to` takes the places `from` has.

`after` says where, as intent rather than an index: up to 20 article ids, or `null` for the top.
The article goes straight after the first one that is still in the collection. If none is, a moved
article stays where it was and an added one goes to the end.

| Method   | Path                                    | Source                                               |
| -------- | --------------------------------------- | ---------------------------------------------------- |
| `GET`    | `/api/collections`                      | `src/routes/api/collections/index.ts`                |
| `POST`   | `/api/collections`                      | `src/routes/api/collections/index.ts`                |
| `PATCH`  | `/api/collections/:id`                  | `src/routes/api/collections/$id/index.ts`            |
| `DELETE` | `/api/collections/:id`                  | `src/routes/api/collections/$id/index.ts`            |
| `POST`   | `/api/collections/:id/items`            | `src/routes/api/collections/$id/items/index.ts`      |
| `PATCH`  | `/api/collections/:id/items/:articleId` | `src/routes/api/collections/$id/items/$articleId.ts` |
| `DELETE` | `/api/collections/:id/items/:articleId` | `src/routes/api/collections/$id/items/$articleId.ts` |
| `POST`   | `/api/collections/replace-article`      | `src/routes/api/collections/replace-article.ts`      |

### kindle

Emailing needs `RESEND_API_KEY` and `KINDLE_FROM_EMAIL` (otherwise `POST` answers 503);
downloading the EPUB always works.

| Method | Path                       | Source                                  |
| ------ | -------------------------- | --------------------------------------- |
| `GET`  | `/api/kindle`              | `src/routes/api/kindle/index.ts`        |
| `PUT`  | `/api/kindle`              | `src/routes/api/kindle/index.ts`        |
| `GET`  | `/api/kindle/articles/:id` | `src/routes/api/kindle/articles/$id.ts` |
| `POST` | `/api/kindle/articles/:id` | `src/routes/api/kindle/articles/$id.ts` |

### library

`POST /api/library/bulk` fetches and saves up to 50 links. Body `{ urls, folderId?, tags? }`:
the folder must be one of the caller's own (`404` otherwise, before anything is fetched), and
folder and tags go on new articles only. Response `{ saved, skipped, errors: [{ url, error,
retry? }], unread: [{ url, reason }] }`, with every `url` as it was sent. `skipped` links were
already in the library and are left untouched, so repeating a request whose answer was lost is
safe. `errors` were not saved; `retry` is true when trying again could help. `unread` links were
saved (they are in `saved` too) but only as a link, because the page's text couldn't be read; the
reader tries again when they are opened. Rate limited per link on the `extract` budget.

`POST /api/library/import-links` adds links parsed client-side from a Pocket,
Instapaper, Matter or Omnivore export. Body `{ links: [{ url, title?, author?, tags?,
archived?, favorited?, savedAt?, contentHtml?, folderName?, highlights? }], dryRun? }`,
at most 2000 links per request (the web app chunks larger files). Each URL is
normalized; invalid, private or non-http(s) addresses (e.g. `instapaper-private://`)
come back in `errors`. A URL already in the library is counted in `skipped` and left
untouched (tags, highlights and note are never overwritten). New rows are link-only
stubs (or carry `contentHtml` when given, as for Matter) — nothing is fetched and the
`extract` budget is not charged; the reader fetches a stub when it is first opened.
`folderName` reuses or creates a folder, filing into none once the folder cap is
reached (reported in `warnings`); highlights are capped like the reader's. With
`dryRun: true` nothing is written and `imported` is the number that would be.
Response `{ imported, skipped, errors: [{ url, error }], warnings }`. Rate limited per
row on its own `import` budget (a dry run costs a tenth).

`PATCH /api/library/items/:id` with `archived: true` dates the archiving. A change sent late can add
`archivedAgoMs`, how long ago the reader made it (an age, so a wrong device clock doesn't matter). It
is kept between 0 and 7 days and never before the article was saved; without it, the date is now.

| Method   | Path                          | Source                                     |
| -------- | ----------------------------- | ------------------------------------------ |
| `POST`   | `/api/library/bulk`           | `src/routes/api/library/bulk.ts`           |
| `GET`    | `/api/library/export`         | `src/routes/api/library/export.ts`         |
| `PATCH`  | `/api/library/folders/:id`    | `src/routes/api/library/folders/$id.ts`    |
| `DELETE` | `/api/library/folders/:id`    | `src/routes/api/library/folders/$id.ts`    |
| `POST`   | `/api/library/folders`        | `src/routes/api/library/folders/index.ts`  |
| `POST`   | `/api/library/import`         | `src/routes/api/library/import.ts`         |
| `POST`   | `/api/library/import-links`   | `src/routes/api/library/import-links.ts`   |
| `GET`    | `/api/library`                | `src/routes/api/library/index.ts`          |
| `DELETE` | `/api/library`                | `src/routes/api/library/index.ts`          |
| `GET`    | `/api/library/items/:id`      | `src/routes/api/library/items/$id.ts`      |
| `PATCH`  | `/api/library/items/:id`      | `src/routes/api/library/items/$id.ts`      |
| `DELETE` | `/api/library/items/:id`      | `src/routes/api/library/items/$id.ts`      |
| `POST`   | `/api/library/items`          | `src/routes/api/library/items/index.ts`    |
| `POST`   | `/api/library/image-text/:id` | `src/routes/api/library/image-text/$id.ts` |
| `POST`   | `/api/library/save`           | `src/routes/api/library/save.ts`           |
| `POST`   | `/api/library/tags`           | `src/routes/api/library/tags.ts`           |

### lookup

`GET /api/lookup/status` says which optional providers have a server key (`{ places }`). `GET /api/lookup/places?q=` searches Google Places: `[]` without `GOOGLE_PLACES_API_KEY`, `502` when Google refuses or can't be reached. It is billed per call, so it has its own limit (60/hour/user, fails closed), and its results are never cached or stored because Google's terms allow keeping only the place ID.

| Method | Path                                | Source                                           |
| ------ | ----------------------------------- | ------------------------------------------------ |
| `GET`  | `/api/lookup/books`                 | `src/routes/api/lookup/books.ts`                 |
| `GET`  | `/api/lookup/link`                  | `src/routes/api/lookup/link.ts`                  |
| `GET`  | `/api/lookup/places`                | `src/routes/api/lookup/places.ts`                |
| `GET`  | `/api/lookup/status`                | `src/routes/api/lookup/status.ts`                |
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

### shelves

`:type` is `movie`, `tv`, `book`, `wishlist`, `place` or `restaurant`. `PATCH /api/shelves/:type/:id` takes `{ status }`, or an edit of a book (`bookEditBody`), place or restaurant (`placeEditBody`). In an edit, a field left out is left alone, and `null` or blank clears it, so send only what changed: two people editing different fields then both keep their changes. An edit with nothing for that type is a `400`. `POST` takes a place's `address`, `cuisine`, `price` and `rating` in `metadata`. A place's `link` or `imageUrl` that isn't http(s) is a `400`.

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
| `POST`   | `/api/shelves/movie/import`           | `src/routes/api/shelves/movie/import.ts`           |
| `GET`    | `/api/shelves/counts`                 | `src/routes/api/shelves/counts.ts`                 |
| `POST`   | `/api/shelves/tv/:id/episodes/toggle` | `src/routes/api/shelves/tv/$id/episodes/toggle.ts` |
| `GET`    | `/api/shelves/tv/:id/seasons/:season` | `src/routes/api/shelves/tv/$id/seasons/$season.ts` |
| `PUT`    | `/api/shelves/tv/:id/seasons/:season` | `src/routes/api/shelves/tv/$id/seasons/$season.ts` |
| `GET`    | `/api/shelves/tv/:id/seasons`         | `src/routes/api/shelves/tv/$id/seasons/index.ts`   |
| `PUT`    | `/api/shelves/tv/:id/watched`         | `src/routes/api/shelves/tv/$id/watched.ts`         |

These serve one person's own shelves. Some details concern [shared shelves](#shared-shelves):

- The routes that take an item id (`/:type/:id` and everything below it) also work for an item on a shared shelf you belong to; the shelf is worked out from the item. The type-wide ones (list, add, duplicates, counts, imports) are for your own shelves only.
- `GET /api/shelves/:type/:id` has `shelf`: `null` on your own shelf, else `{ id, name, role, addedBy: { name, isYou } | null }`.
- `PUT /api/shelves/book/:id/progress` by page takes `currentPage` and, optionally, `pageCount`; without it the book's own count is used (`400` if it has none).
- `episodes/toggle` takes an optional `watched`: the state the episode should end up in. Without it the tick is flipped, as before.

### shared-shelves

Shelves made to be shared with up to 20 people. `:id` is the shelf, `:memberId` comes from the shelf's `members`. Anyone who isn't a member gets `404`; an editor gets `403` from the owner's actions.

| Method   | Path                                        | Who    | Source                                                   |
| -------- | ------------------------------------------- | ------ | -------------------------------------------------------- |
| `GET`    | `/api/shared-shelves`                       | anyone | `src/routes/api/shared-shelves/index.ts`                 |
| `POST`   | `/api/shared-shelves`                       | flag   | `src/routes/api/shared-shelves/index.ts`                 |
| `POST`   | `/api/shared-shelves/preview`               | anyone | `src/routes/api/shared-shelves/preview.ts`               |
| `POST`   | `/api/shared-shelves/join`                  | anyone | `src/routes/api/shared-shelves/join.ts`                  |
| `GET`    | `/api/shared-shelves/:id`                   | member | `src/routes/api/shared-shelves/$id/index.ts`             |
| `PATCH`  | `/api/shared-shelves/:id`                   | owner  | `src/routes/api/shared-shelves/$id/index.ts`             |
| `DELETE` | `/api/shared-shelves/:id`                   | owner  | `src/routes/api/shared-shelves/$id/index.ts`             |
| `GET`    | `/api/shared-shelves/:id/items`             | member | `src/routes/api/shared-shelves/$id/items.ts`             |
| `POST`   | `/api/shared-shelves/:id/items`             | member | `src/routes/api/shared-shelves/$id/items.ts`             |
| `GET`    | `/api/shared-shelves/:id/duplicates`        | member | `src/routes/api/shared-shelves/$id/duplicates.ts`        |
| `GET`    | `/api/shared-shelves/:id/activity`          | member | `src/routes/api/shared-shelves/$id/activity.ts`          |
| `POST`   | `/api/shared-shelves/:id/code`              | owner  | `src/routes/api/shared-shelves/$id/code.ts`              |
| `DELETE` | `/api/shared-shelves/:id/code`              | owner  | `src/routes/api/shared-shelves/$id/code.ts`              |
| `POST`   | `/api/shared-shelves/:id/leave`             | editor | `src/routes/api/shared-shelves/$id/leave.ts`             |
| `DELETE` | `/api/shared-shelves/:id/members/:memberId` | owner  | `src/routes/api/shared-shelves/$id/members/$memberId.ts` |

`GET /api/shared-shelves` returns `{ canCreate, shelves }`; `canCreate` is the caller's `user_feature_flags.sharing` (`pnpm sharing:grant <email> on`). While the **owner's** flag is off, a shelf is a `404` for everyone else and its code doesn't work. The person invited needs no flag.

`POST …/code` makes a join code or replaces it (the old one stops at once); `DELETE …/code` leaves the shelf without one. Removing a member replaces a code that is active. `DELETE …/members/:memberId` returns `{ removed, codeReplaced }`: someone who had already left is `removed: false`, and the code is still replaced. A member of a different shelf is a `404`. Only the owner is sent the code. `preview` and `join` take `{ code }` (a code or a whole invite link) and share a limit of 20 calls per 10 minutes; unknown, replaced, revoked and switched-off codes give the same `404`. A full shelf is a `409`.

People appear as `{ name, isYou }`. Email addresses, account ids and profile pictures are never returned, and someone whose stored name is blank or contains an `@` is "A member".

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
| `GET`    | `/api/compass/review-pack`       | `src/routes/api/compass/review-pack.ts`       |
| `PUT`    | `/api/compass/reviews`           | `src/routes/api/compass/reviews.ts`           |
| `POST`   | `/api/compass/retro`             | `src/routes/api/compass/retro.ts`             |
| `GET`    | `/api/compass/year/:year`        | `src/routes/api/compass/year/$year.ts`        |

Habit create/patch bodies take an optional `startedOn` (up to 8 weeks back) to backdate a habit. For a habit's first week, `PUT /api/compass/logs` accepts any day since that start; after that only today and the 6 days before.

`GET /api/compass/review-pack` returns what the weekly review suggests, at most three of each: `paused` books (`pausedOn` is null when the date isn't known), the oldest `inbox` articles and unfinished `seasons`. It only reads. Series come from TMDB and are left out when it is slow or down.

### reading-week

`GET /api/reading-week?timezone=` counts what the reader did since their week began, for "This week" on Home: `{ today, weekStart, archived, highlights, books, countedFrom }`. `timezone` is an IANA name; without a valid one, the zone saved in Compass is used. The week starts on the day set in Compass. `archived` counts articles archived this week and still archived, `highlights` those added and still kept, `books` different books further on than when the week began, or read again since. Two known limits: a progress typo from last week that is put right this week counts, and a highlight's date comes from the clock of the device it was made on. `countedFrom` is a day only in the week KAMI began keeping these dates, for accounts older than that; otherwise null.

| Method | Path                | Source                           |
| ------ | ------------------- | -------------------------------- |
| `GET`  | `/api/reading-week` | `src/routes/api/reading-week.ts` |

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

Opt-in links into Compass. A link has a source, a target (a done / not-done habit, or a milestone) and a `mode`: `ask`, `auto` or `off`.

| Source   | Feeds a habit when           | Completes a milestone when |
| -------- | ---------------------------- | -------------------------- |
| `book`   | its progress moves           | it is finished             |
| `tv`     | episodes are ticked          | it is finished             |
| `movie`  | it is watched                | it is watched              |
| `folder` | an article in it is archived | never                      |

`GET` takes `sourceType` + `sourceId` for a source's links, or `targetType` + `targetId` for what feeds a habit or milestone; each link carries the source's title and shelf status (folders have none). Something on a shared shelf can't be linked (`404`), so one person's update never moves anyone's habits. Folder links are `auto` or `off` only. `GET /api/reading-links/suggestions?bookId=` lists habits a finished book fed, offered for a book being read; it never creates a link.

`PUT /api/shelves/book/:id/progress`, `PATCH /api/shelves/:type/:id` (books, series and movies, when that finishes or unfinishes them) and the three series writes (`episodes/toggle`, `PUT …/seasons/:season`, `PUT …/watched`) return `links: { applied, suggestions, changed? }`: what `auto` links did, what `ask` links offer, and whether a habit's days changed without either. With no links both lists are empty. Marking a book read completes milestones only.

`complete` marks a linked milestone done or takes that back. `contribution` answers "Yes" and "Undo" for a habit, today and the 6 days before only: a book link takes `{ day, delta, unit }` (negative takes it back), a series or movie link `{ day, items, counted }` with the event's own `items` (`"2:5"` is season 2 episode 5; `"movie"` is the movie). Clearing a day with `PUT /api/compass/logs` (`value: 0`) also clears what links added to it.

Ticking a season or a whole series at once is one tick for today, and only for episodes that weren't ticked before. Unticking, in any mode, takes back exactly what the link added within those 7 days; check-ins made by hand, older days and completed milestones stay.
