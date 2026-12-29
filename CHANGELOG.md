# Changelog

All notable changes to KAMI (`quarto`) are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). The browser extension is versioned
separately in `extension/manifest.json`.

## [Unreleased]

### Added

- **Delete account** (`DELETE /api/account`), for the iPhone app: removes everything KAMI keeps for
  you, narration audio included, and your sign-in.
- Public **Privacy** (`/privacy`) and **Support** (`/support`) pages, linked from the landing page.
  Set `VITE_SUPPORT_EMAIL` to show an address on them.
- A request can say `x-kami-ai: off` to keep its articles away from AI models. The iPhone app does
  until you agree.
- **Text in images**: saving a page or X post that is mostly pictures now reads the words in them
  (Tesseract, on the server, English only), so they can be searched and highlighted. In the reader
  each such image has an **Image | Text** switch; screenshots that are mostly text open as text. Up to 20 images are read at a time (about 30 seconds); the reader button
  carries on with the rest. Tick **Read text from images** by the save box to do it for any page, or use the
  same button in the reader for something already saved. X posts with images and no words now keep
  their images.
- **Collections**: named reading lists in an order you choose. Make one from Library → Collections,
  add articles while reading or by picking several in the library, and reorder by dragging, with the
  arrow buttons or from the keyboard. Mark one **Up Next** and its first unread article leads Home,
  followed by the rest of the list. Archiving an article keeps its place and moves Home on to the
  next one. Deleting a collection never deletes its articles. Collections work offline, and are
  part of the library JSON export and import.
- Home: **This week**, a sentence below your shelf about the articles you archived, the highlights
  you added and the books you read further in since your week began. It uses your timezone and the
  first day of the week set in Compass, and links to the weekly review while that is open. Archive
  dates and book progress are kept from now on; nothing is guessed for earlier ones, and in the
  first week it says which day counting began. Listening time is left out, because KAMI doesn't
  record it.
- Shelves: **shared shelves**, for accounts the operator turns on (`pnpm sharing:grant`). Make a named
  shelf of one type, send a link or a code, and everyone who joins adds to it, changes it and shares
  its notes and progress. Switch between it and your own shelf at the top of the page. An activity
  list shows who did what. The owner can rename the shelf, remove people, replace or turn off the
  invite, and delete it; anyone else can leave. Your own shelves are never shared, people see your
  name but never your email address, and shared items can't be linked to Compass, so nobody moves
  anyone else's habits.
- KAMI installs as an app. Sharing a link to it (Android) opens a confirm screen, and nothing is
  saved until you tap Save. With no connection you can look through the titles in your library and
  queue shared links, which are saved when you are back online. This works for up to 24 hours after
  KAMI last checked your session online.
- Listening continues when you leave the reader, with a mini player and a "Continue listening"
  shortcut on Home.
- Compass: link a **series** or a **movie** to a habit or a milestone, as you could a book, from its
  page or from the habit. Ticking episodes, or marking a movie watched, counts toward the habit
  (Ask me, or Automatic with Undo); finishing completes the milestone. A whole season at once is one
  tick, and unticking takes back what the link added in the last 7 days, never a check-in you made.
  Without a link nothing changes, and imports never tick anything.
- Compass: the weekly review suggests a few things to look at under its three questions: habits that
  fell short, seasons left partway, paused books and the oldest articles in your inbox. Nothing is
  sent, and empty groups are hidden.
- Shelves: books remember when they were paused. Ones paused before this show no date.
- Shelves: **Places** and **Restaurants** tabs, with a page for each entry, notes, a link and an
  image. Mark somewhere as been, or skip it. Restaurants also keep cuisine, price and a rating.
  Everything can be typed in by hand; servers with a `GOOGLE_PLACES_API_KEY` can also search
  Google Maps while adding (only the place's ID and link are saved, as Google's terms require).
- Article capture uses Defuddle before Readability: footnotes and code blocks survive, formulas are
  kept as LaTeX, and
  more sites (Medium, Wikipedia, GitHub, Hacker News, Reddit and others) get site-specific cleanup.
- Article capture reads forum threads (Discourse, XenForo, phpBB) post by post, with who wrote each
  one and when, and without member statistics, like counts and lists of other threads. Pictures
  attached to a post are kept.
- Bulk save: choose a folder and tags, and see what happened to each link. Links that failed are
  listed with the reason, and **Retry failed** sends only those. Links saved without their text, and
  ones already in your library, are listed too. Closing the window doesn't stop a save or lose the
  results.
- Browser extension 1.2.0: right-click its button for **Save with folder or tags…** and **Save all
  open tabs…** (this window, up to 50, with a list to untick before anything is saved, and a count of
  the tabs left out and why). Listing tabs needs one more permission, which is explained and asked
  for only then. When a save fails, a page says why and offers Retry, or a way to sign in. Reload
  the extension by hand to get this version.
- Reader: choose the narration voice per article. Create audio asks which voice to use (starting
  from the default in Settings), and the player can re-create finished audio in another voice.
- Property tests (`tests/properties/`, fast-check) for the fixes to Compass streaks, the narration
  lease and the AI model chain, plus engine invariants and the SSRF guard
  (every IPv4 encoding is blocked exactly when the address is non-public).

### Changed

- KAMI opens much faster. Pages come straight from the CDN instead of waiting for a server to start,
  sign in and sign up are ready by the time you click them, and if you used KAMI on this device in
  the last 24 hours your library appears at once and updates a moment later. For that, your display
  name is now kept on the device beside your user id. Signing out removes it.

### Fixed

- Bulk save: links that differ only in upper and lower case (as YouTube's do) are no longer dropped
  without a word, and one link that is too long no longer fails the nine sent with it.
- Article capture: RFCs, Internet-Drafts and CSS specifications come through whole (RFC 9110 was
  saved as 1% of its text), Python documentation and PEPs keep their footnotes, cross references and
  chapters called "Comments" or "Related work", and mailing-list threads are no longer cut to a line.
- Cancelling a confirmation returns focus to the button that asked.
- Home: the count of recent saves is labelled "saved in the last 7 days", which is what it counts.
- Creating an account keeps the page you were headed for, as signing in already did.
- Signing in as someone else in the same browser no longer shows the last person's shelves or
  Compass for a moment.
- Ticking an episode in two places at once no longer unticks it.
- Editing a book, place or restaurant saves only what you changed, so an edit made elsewhere in the
  meantime is kept. A page number you are typing no longer disappears when the page refreshes.
- On phones, the mini player no longer covers the Yes / Undo notices on a series page.
- Compass: deleting a book, a folder or a milestone, or wiping the library, also removes its links.
  They used to stay behind, listed under the habit as "A book".
- Compass: the Undo for an automatically completed milestone no longer disappears when that was the
  only thing the page listed.
- Shelves: "Add anyway" on something already on the shelf keeps the status you picked. It always
  saved as not done, even after pressing Read, Got it or Been.
- Hovering or focusing a library cover, or picking a book off the shelf, warms the reader again
  (route code and article body). The 2.1.0 warm-up was only wired into a list view that no longer
  rendered.
- Offline saves: an edit that failed and was retried later could overwrite a newer edit to the
  same thing (rename to "Foo" fails, rename to "Foobar" succeeds, reconnecting puts back "Foo").
  Library writes now reach the server one at a time, in the order they were made. A write the
  server refuses for good (such as an item that no longer exists) is dropped rather than retried
  forever; one that fails for now holds the writes behind it until it goes through.
- Narration: a slow part (a Deepgram call plus R2 retries) or a tidy step could outlast the run's
  lease, so a status check restarted a live run and the same part was spoken, and billed, twice.
  The lease is renewed at the start of every step and lasts 6 minutes (was 4), longer than any
  step or invocation. A stalled narration therefore waits up to 6 minutes before it restarts.

### Removed (breaking)

- **Trips** (the `/trips` planner, its trip agent and `/api/trips/*`) and **Research** (`/research`,
  `/api/research/*`, `pnpm research:grant` and its `RESEARCH_*` and `REDDIT_*` settings). Both were
  already hidden from the app. `FIRECRAWL_API_KEY` now only backs link previews.

### Removed

- About 3,500 lines of dead code left over from the redesign: unused components (the list view,
  home capture tabs, recent-saved strip, topics grid, the 3D pull-out, VHS/DVD/gift-box shelf
  art), their CSS, unused keyframes, and exports nothing imported.

### Migration

- Run `pnpm db:migrate`: `0036_collections.sql` adds two tables and changes nothing else. Run it
  before the new version goes live, which reads them on every library load.
- Run `pnpm db:migrate`: `0033_media_links.sql` widens two checks and adds two columns; no existing
  data changes. The previous version keeps working against the migrated database.
- The trip and research tables stay in the database untouched; see
  [DATA-MODEL](docs/DATA-MODEL.md) ("Retired").

## [2.1.0]

### Added

- **Compass**: quarterly goals, habits and daily check-ins, with a quarter rhythm (weekly review,
  planning, retro) and a year view. Habits can start in the past and backfill their history, and
  times-a-week streaks count check-ins.
- Books can count toward Compass habits (opt-in link); finishing a book completes its milestones.
- Selectable character portraits replace the default avatar silhouette.
- Shelves: filter movies and series by streaming service and country; edit a book, change its
  cover (image address or Open Library record) and fill in missing synopses from Open Library;
  books can be paused, and marking one unread keeps its progress.
- Reader: syntax highlighting for code blocks, with long lines wrapped.
- The add palette now handles capture, including bulk save.
- ADR 0003 records why KAMI is hosted on Vercel (free tier, git-push deploys), the trade-offs and
  what moving would take.

### Changed

- App redesign: sidebar (collapsible on desktop), reading desk, cover and poster views. The
  library shelf is a rotating row of spines; movies, series and wishlist show only the
  poster/card grid.
- AI features (library AI, trip agent, Research) are off per user until turned on with
  `pnpm ai:grant <email> on`.

### Removed

- The library's List and Tags views.

### Performance

- Opening a work is faster: hovering or focusing a library card preloads the reader's code and
  starts fetching the article body, and the reader reuses that request. Route code preloads on
  link hover/focus.
- The syntax highlighter loads only for articles with code blocks; the reader's code drops from
  ~70 kB to ~18 kB gzipped.
- The landing page no longer loads Clerk; it loads on the first page that needs the session.
- zod no longer ships to the browser.
- Library-wide counts are computed in one pass and shared between the side rail and the page;
  the command palette only sorts the library while open.
- On Vercel, the Postgres pool is attached with `attachDatabasePool` and idles out after 5 s, so
  idle Neon connections close before an instance suspends.

### Migration

- Run `pnpm db:migrate`: `0029_compass.sql`, `0030_ai_feature_flag.sql` and
  `0031_entity_links.sql` add tables and columns only; no existing data changes.
- `0030` turns AI off for every existing user. Turn it back on for anyone who should keep it with
  `pnpm ai:grant <email> on`.

## [2.0.0]

### Removed (breaking)

- **Extracts**: the `/extracts` page and `/api/extracts/*` (Firecrawl "ask a page a question").
- **Feeds**: the `/feeds` page, `/api/feeds/*`, the feed sweep hook `/api/hooks/feeds`, and email
  newsletters (`/api/hooks/inbound-email`).
- **Journal**: the `/journal` route and `/api/journal/*`.
- Environment variables `CRON_SECRET`, `INBOUND_EMAIL_DOMAIN` and `INBOUND_EMAIL_SECRET` are no
  longer read.

### Changed

- Vault "Journal Ties" is now "Notes".
- `FIRECRAWL_API_KEY` is documented as being for Trips and Research only.

### Migration

- `0027_drop_extracts.sql` and `0028_drop_feeds_journal.sql` permanently delete the data in
  `extract_*`, `feed*`, `newsletter_inboxes` and `journal_entries`. Back up before running
  `pnpm db:migrate`.

### Kept

- OPML library export/import, article extraction, and the Firecrawl client used by Trips and Research.

## [1.0.0]

Baseline: the app as it was before versioning began (library, reader, shelves, vault, trips,
research, feeds, journal, extracts).
