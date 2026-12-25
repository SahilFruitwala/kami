# Architecture

How KAMI (package name **quarto**) is put together — so you can change one layer without breaking another.

## Mental model

```
Browser (React + Zustand + React Query)
        │  fetch /api/* JSON (src/lib/api)
        ▼
src/routes/api/*  ──apiHandler (src/server/http.ts)──►  userId
        │
src/server/services/*  (business logic)
        │
        ├─ Drizzle → Postgres (DATABASE_URL)
        ├─ extract.server.ts → Defuddle / Readability / Jina / X APIs
        └─ cache.server.ts → Upstash Redis (optional)
```

Signed-in users pass **`AppGate`**, which starts the per-user library boot (`useLibraryBoot`: a React Query entry that runs `bootstrapLibraryFromServer` once per user and fills the **Zustand** library store); pages that need the library wait on it through **`LibraryGate`**. Mutations update the store immediately and sync through the **REST API (`/api/*`) + Drizzle**, always scoped by Clerk **`userId`**. Shelves skip the optimistic store and use **React Query**. Article HTML is produced only on the server.

---

## System context

```mermaid
flowchart TB
  subgraph Client
    UI[React routes + components]
    Z[Zustand — library / prefs]
    RQ[React Query — shelves / lookups]
  end

  subgraph Start["TanStack Start (Vite / Nitro)"]
    CSRF[CSRF middleware]
    ClerkMW[Clerk middleware]
    SFNs["/api/* routes → services<br/>src/server/services"]
    Extract[extract.server.ts]
    Img["/api/img proxy"]
  end

  subgraph Data
    PG[(Postgres / Neon)]
    Redis[(Upstash Redis)]
  end

  subgraph External
    Clerk[Clerk]
    TMDB[TMDB]
    OL[Open Library]
    Jina[Jina Reader]
    FX[fxtwitter / X helpers]
  end

  UI --> Z
  UI --> RQ
  UI --> CSRF --> ClerkMW --> SFNs
  SFNs --> PG
  SFNs --> Redis
  SFNs --> Extract
  Extract --> Jina
  Extract --> FX
  RQ --> SFNs
  Z --> SFNs
  SFNs --> Clerk
  SFNs --> TMDB
  SFNs --> OL
  Img --> Clerk
```

---

## Request lifecycle

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Start middleware
  participant F as /api route + apiHandler
  participant D as Drizzle / DB
  participant R as Redis (optional)

  B->>S: fetch /api/… / navigation
  S->>S: CSRF (/api/* only)
  S->>S: clerkMiddleware
  B->>F: e.g. GET /api/library
  F->>F: assertSameSiteRequest + JSON content-type
  F->>F: requireUserId → userId, rate limit, Zod parse
  alt cache hit
    F->>R: GET quarto:v1:u:&lt;id&gt;:…
    R-->>F: payload
  else miss / no Redis
    F->>D: SELECT … WHERE user_id = userId
    D-->>F: rows
    F->>R: SET (if enabled)
  end
  F-->>B: JSON (errors as { error } + status)
  Note over B: Library hydrates Zustand;<br/>shelves hydrate React Query
```

---

## Layering

| Layer        | Location                                     | Responsibility                                                                                     |
| ------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Routes       | `src/routes/*.tsx`                           | URL, search params, compose shell + page                                                           |
| UI           | `src/components/**`                          | Presentation; call hooks / stores / `src/lib/api`                                                  |
| Hooks        | `src/hooks/**`                               | Capture, filters, shelf queries                                                                    |
| Domain       | `library-item.ts`, `item-ops.ts`, `id.ts`    | Isomorphic types, size limits, pure helpers — shared by client and server; never imports the store |
| Client state | `store.ts`, `*-remote.ts`, `reader-prefs.ts` | Optimistic library + offline outbox; per-device reader preferences                                 |
| API client   | `src/lib/api/**`                             | Typed `fetch` wrappers + shared request/response types                                             |
| HTTP routes  | `src/routes/api/**`                          | Method + path → service call; no business logic                                                    |
| HTTP layer   | `src/server/http.ts`                         | Auth, same-site, rate limit, Zod, error → status                                                   |
| Services     | `src/server/services/**`                     | Business logic, DB reads/writes, cache invalidation                                                |
| Server-only  | `*.server.ts`                                | Node/ALS code that must not ship to the browser                                                    |
| Schema       | `schema.ts` + `migrations/*.sql`             | Source of truth for tables                                                                         |
| Bootstrap    | `start.ts`, `router.tsx`, `__root.tsx`       | Middleware, router, providers                                                                      |

### File naming conventions

| Pattern                 | Meaning                                                      |
| ----------------------- | ------------------------------------------------------------ |
| `src/routes/api/**`     | REST endpoints (see [API reference](./API.md))               |
| `src/server/**`         | Server-only (guarded by `@tanstack/react-start/server-only`) |
| `*-remote.ts`           | Client sync / bootstrap / outbox                             |
| `*.server.ts`           | Server-only module — never import from client components     |
| `migrations/NNNN_*.sql` | Ordered SQL; basename recorded in `_migrations`              |
| `@/` alias              | Maps to `src/`                                               |

Package/repo identifiers often say **quarto** (`quarto-library` localStorage key, `quarto:v1` Redis prefix, Docker `quarto-pg`). Product copy says **KAMI**.

---

## Auth & isolation

```mermaid
flowchart LR
  A["Incoming /api/* request"] --> B[assertSameSiteRequest]
  B --> C[requireUserId via Clerk auth]
  C --> D[ensureLocalUser upsert]
  D --> E["All queries: eq(userId, userId)"]
```

Rules that must not be broken:

1. **Never trust a client-supplied user id** — only the `userId` `apiHandler` resolves from Clerk.
2. Scope every read/write with that id. For shelves that means `requireItem`, `requireSharedShelf` or `personalLists` from `src/lib/shelf-access.server.ts`; never compare owner or member ids anywhere else.
3. `VITE_AUTH_ENABLED=false` is fail-closed — every request is rejected. Use Clerk for local dev.
4. Global middleware in `src/start.ts`: CSRF for `/api/*`, and `clerkMiddleware()` for `/api/*` and server functions only. Pages carry nothing about the user, so they skip it (and Clerk's handshake redirect). `/api/warm` skips it too: it reads and returns nothing.
5. Per-endpoint: every JSON route is wrapped in `apiHandler` (`src/server/http.ts`), which also requires an `application/json` body on writes.

UI gates: `AppGate`, Clerk `Show`, `/login`. Image proxy `/api/img` also checks Clerk when auth is enabled.

---

## Client state split

```mermaid
flowchart TB
  subgraph Zustand
    Lib[Articles / folders / highlights / collections]
    Prefs[Reader prefs / theme]
  end

  subgraph ReactQuery
    Shelf[Shelf lists / counts / detail]
    Lookup[TMDB / Open Library / link preview]
  end

  Lib <-->|library-remote outbox| SF1["/api/library, /api/collections, /api/articles"]
  Shelf <-->|invalidate on mutate| SF3["/api/shelves"]
  Lookup --> SF4["/api/lookup"]
```

| Domain               | Store            | Why                                           |
| -------------------- | ---------------- | --------------------------------------------- |
| Library + highlights | Zustand + outbox | Large HTML bodies, optimistic UI, offline     |
| Shelves              | React Query      | Server-authoritative lists, easy invalidation |
| Lookups              | React Query      | External APIs with TTLs                       |

**Outbox** (`src/lib/sync-queue.ts`): library writes are plain-data ops (`{ kind: "patch", id, patch }`, …). They reach the server one at a time, in the order they were made, so a retried edit never lands on top of a newer one: an op runs at once only when nothing is queued or in flight, otherwise it waits its turn. A failed op is saved to localStorage under the signed-in user's id and retried on reconnect, on the next edit, on the next boot for that same user, or from the offline pill; the ops behind it wait. An op the server refuses for good (a 4xx other than 401, 403, 408, 425 or 429, such as 404 for a deleted item) is dropped instead. Ops older than 7 days are dropped instead of replayed, and wiping the library discards the queue. The `share-save` queue is `shared`: `/share` is often a short-lived page beside other tabs, so an op is saved before it is first sent, and tabs take turns sending (Web Locks) from what is saved, so a link is neither lost nor sent twice.

**Collections** go through the same library queue, because adding an article depends on it having been saved. The rules for ordering are pure functions in `src/lib/collections.ts`, run by the store at once and by the server later. A move is sent as "after this article", with the ones above it as fallbacks, never as an index or a whole list, so two tabs moving different articles both win. Every answer carries all collections; the store takes it over with the unsent collection changes replayed on top (`src/lib/library-ops.ts`), and does the same with the first page of a boot, so they survive a reload. An article still queued to be saved is shown too when a collection names it, but only once the whole library is loaded and has no row with its id or URL. Queued edits to articles are not replayed: they could hide something newer. When the server refuses a change, the list is fetched again and the reader is told. `removeItem` remembers an article's places for the session, so saving it again puts it back. `useUpNext` (`src/hooks/use-collections.ts`) picks what leads Home; on the server, `unreadInCollection` gives a collection's unread articles in order.

A collection change that names an article being saved outside the queue (`persistArticleItem`) is held in memory, with every collection change made after it (to any collection), until that save settles; closing the page before then loses them. If the server keeps an article under another id than the one it was saved with, queued collection changes follow it (`newIds` in `library-remote.ts`); the row on screen, and edits to it, keep the old id until the next load.

Replaying a collection change that is already in effect does nothing, but an add sent again after the article was taken out somewhere else puts it back. That takes a change still saved on the device that the server has already applied: one whose answer was lost, or one sent from the queue (made while another was being sent) when the page closed before the answer. A change sent straight away isn't saved until it fails, so closing the page then sends nothing again. A version of the app from before collections drops the collection changes it finds in the queue and sends the rest.
**This week** (`src/server/services/reading-week.ts`): the counts on Home are made on the server, from the week's first local midnight (`dayStart` in `src/lib/compass/dates.ts`). They are cached in two halves, under "library" and "shelves", so the existing invalidation of each covers them. In the browser the query sits under the shelves keys, and the library outbox asks for it again once a write has reached the server. An archive op carries the time the reader acted, so one made offline counts in the right week.

---

## Article capture pipeline

```mermaid
flowchart TD
  A[Paste URL / share sheet / bookmarklet / extension / paste HTML] --> B{Source}
  B -->|URL| C[POST /api/articles/extract]
  B -->|HTML| D[POST /api/articles/import]
  B -->|link only| E[POST /api/articles/link]
  C --> F{Classify}
  F -->|web| G[SSRF-safe fetch → site rules e.g. Substack, forums → Defuddle → Readability]
  F -->|X| H[fxtwitter / helpers]
  G -->|fail| I[Jina Reader fallback]
  H --> J[Normalized article]
  G --> J
  I --> J
  D -->|captured page| G
  D -->|pasted HTML/text| J
  E --> J
  J --> K[Optimistic Zustand + POST /api/library/items]
  K --> L[invalidateUserCache]
```

Extraction lives in `src/lib/extract.server.ts`. Public URL checks and redirect handling are intentional security surfaces — tighten, don’t bypass.

Site rules run before Readability when a site's markup is known: `src/lib/extract-substack.server.ts` takes Substack's `.body.markup` directly (custom domains included) and strips subscribe widgets / share buttons, unwraps image links, renders footnotes and embeds, and notes paywalled tails. Add new site rules alongside it.

Two more rules go by the markup of the software behind a page, never its hostname:

- `src/lib/extract-forum.server.ts`: Discourse (server-rendered page), XenForo and phpBB threads. Each post is labelled with its author and date, and member statistics, notices, like counts and lists of other threads are left out. Attached pictures stay, without their file names and sizes. Only the page that was read is kept, with a link to the next one. The rule returns null, and the page is read the usual way, when the opening post or a long later one has no readable text, when posts are nested, or when much of the text is outside the posts.
- `src/lib/extract-rfc.server.ts`: RFCs and Internet-Drafts made by xml2rfc, kept whole with their section titles and cross references. Returns null if a section, or more than half the words, would be lost.

A rule returns null when the markup isn't there, and one that yields under 40 words is ignored: the page then takes the usual path. A rule only picks elements. Its output goes through `buildArticle`, so the sanitizer always runs last, and none of them makes a request. Tests run on small saved page shapes with our own placeholder text in `tests/fixtures/extract/`; never commit a site's article text.

Everything else goes to [Defuddle](https://github.com/kepano/defuddle) (pinned in `package.json`), which keeps footnotes, code and math, has its own rules for many sites, and reads schema.org / meta tags too. Our own metadata reading (`extractJsonLd`, og/meta tags) still wins for site name and date, and fills gaps: Defuddle misses plain-string JSON-LD authors and images inside `@graph`, and can report the author as the site. The Substack rule stays because Defuddle's Substack handling drops footnotes, the paywall note and custom-domain detection. It runs with `useAsync: false`, so it never calls third-party APIs from the server, and with `removeContentPatterns: false`, because that step removed real short lists at the end of posts. The sanitizer still drops `<math>`, so formulas are kept as their LaTeX source in `<code>`. If it finds fewer than 40 words, Readability gets a fresh copy of the page. It also gets one when Defuddle kept less than a quarter of the page's text, which happens on long specifications and mailing lists; its version is used only if it is more than four times longer.

Before either of them reads a page, `src/lib/extract-references.server.ts` rewrites markup they misread: in-page cross references (deleted by Defuddle as footnote markers), Sphinx and PEP footnotes, and chapters named "Comments" or "Related work", though only where the heading carries the permalink Sphinx or docutils adds, so an article's real comments stay out. It changes markup, never words. If a rule or a repair throws, the page is read again without any of them.

### Bulk save

Links pasted into Add or the library's bulk dialog, and the open tabs sent by the extension, share one path. `src/lib/bulk-save.ts` splits them into requests of ten to `POST /api/library/bulk` and works out what became of each link: saved, saved without text, already in the library, or failed with a reason. A failed request marks only its own links; when the cause would stop the next one too (offline, signed out, rate limited, folder gone) the rest are listed as failed without being sent. A link the answer does not mention is never called saved: it is listed as unsure, with Retry. **Retry failed** sends only failed links that could still work.

The state lives in `src/lib/bulk-save-store.ts`, outside React: one save runs at a time, and closing the palette or changing page neither stops it nor loses the results. Signing out clears it. Reasons shown to the reader come from a fixed list (`src/lib/bulk-reasons.ts`), so network details from the server never reach the page.

### Browser capture handoff

The bookmarklet and the `extension/` browser extension capture the page in the user's browser and hand it to `/capture` with `postMessage` — never in a URL, so long articles aren't truncated:

1. `/capture` pings `kami:ready` to its opener (bookmarklet popup) and to itself (extension content script).
2. The sender answers with `kami:capture` + `{ url, title, html }` (scripts/styles stripped, ≤ 1.4 MB).
3. `/capture` accepts it only from its opener **for the opener's own origin**, or from same-origin/extension script; stashes it in `sessionStorage` and routes to `/app`, which imports it once the session is confirmed (`POST /api/articles/import` with `capture: true` → full extraction).

**Asking first.** The extension's "Save with folder or tags…" adds `ask: true` to the capture; `/app` then shows `SavePageDialog` and imports only after Save. "Save all open tabs…" sends `kami:links` + `{ links: [{ url, title }], leftOut, tooLong, withLogin }` (counts of the tabs left out, by reason) instead of a page. `acceptHandoff` (`src/lib/capture-handoff.ts`) takes that message **only from `/capture`'s own window and origin, never from an opener**, keeps http(s) addresses only (no credentials, no KAMI pages, no duplicates, at most 50) and treats titles as plain text. `TabsReviewDialog` lists them, and the reader's Save sends them through the ordinary bulk save, so the server fetches each link without the reader's sign-ins.

**The extension's side.** It opens `/capture`, checks that the tab is still on KAMI's own `/capture`, and only then delivers; `/capture` answers `kami:received` (an older KAMI is recognised by it leaving `/capture`). A failure opens the extension's `problem.html` with the reason and Retry. What to retry (tab id, address, title) sits in `storage.session`, in memory only; page HTML is never stored, so a retry captures again and refuses if the tab has moved to another page. The record is kept until that retry is over, so nothing is lost when it could not start (for example, site access was withdrawn). Firefox reports a new tab as loaded before it has begun, without an address, so the extension listens for the load starting and takes a missing address as an answer only after that, or after five seconds. `tabs` is an optional permission, requested from `tabs.html` after an explanation.

There is no URL-carried capture: the old `?import=<base64>` links were removed because any site could link one and plant content (with a forged source URL) in a reader's library.

`/share` is the PWA Web Share Target (`site.webmanifest`): a standalone **Share confirm** page (`src/components/share/share-confirm.tsx`). It takes the first http(s) URL from `url`, then `text` (`parseSharedUrl` in `src/lib/share-target.ts`; any other scheme is refused) and shows **Save to KAMI** / **Cancel**. Saving always takes the reader's tap — any site can link to `/share`, so arriving there must not change the library: nothing in the route's load path mutates. Save goes through `POST /api/library/save`; an existing URL reports "Already in your list" untouched. A server error is shown with **Try again**. Offline (or on a network failure) the URL goes to the `share-save` sync outbox (`src/lib/share-save-queue.ts`) and is saved on reconnect; a server refusal is dropped, not retried. Signed out, the page links to `/login?redirect_url=/share?…`; the login page honours only same-origin relative return paths (`safeReturnPath` in `src/lib/auth/return-path.ts`).

### PWA shell and offline

- **Manifest:** `public/site.webmanifest` — `start_url: /app`, standalone, 192/512 `any` + `maskable` icons (regenerate with `scripts/make-pwa-icons.py`), `share_target` (Android). iOS gets install + listening, not a share-sheet target — that needs a native client.
- **Service worker:** hand-written `public/sw.js` (no build step; `vercel.json` serves it `no-cache`), registered in production only by `src/lib/pwa/service-worker.ts`. Pages always come from the network; offline, one kept copy of `/app` is served instead, with its own CSP header. That copy is fetched without cookies, because a page rendered for a signed-in user carries their session claims, and it replaces the previous one only after every asset it names is stored, so it never points at files a deploy removed. Hashed `/assets/*` are cache-first; once a user is confirmed, `SessionWatch` also stores the code for Home, Library, the reader and `/share`. `GET /api/library` is network-first with the last good JSON kept. Nothing else under `/api/`, no article bodies, no audio and nothing cross-origin is cached.
- **Whose list it is:** `GET /api/library` answers with the verified user's id in `x-kami-user`, and the client names its user in the same request header (the server ignores it). The worker keeps a response only when the two agree and hands it back only to the same user, so one person's list can't reach another who signs in on the same browser, even when nobody signed out. The list is dropped on sign-out, account wipe, any 401, and as soon as Clerk confirms that nobody, or somebody else, is signed in (`src/components/session-watch.tsx`).
- **Offline without Clerk:** Clerk's script and session check need its servers, so with no connection the app can't tell who is signed in and stays signed out. `AppGate` then shows a read-only list of titles, Up Next first (`OfflineLibraryScreen`), read straight from this device's cache for the last user Clerk confirmed here, for at most 24 hours after that confirmation (`OFFLINE_WINDOW_MS`) and never past the session's own end. `src/lib/pwa/offline-library.ts` keeps the user id, display name, confirmation time and session end in localStorage, never a token. `SessionWatch` renews the confirmation while the app is open (every 15 minutes, on becoming visible and on reconnect), only while Clerk is `ready` and the browser is online, so an offline device can't extend its own window. When the time is up, the app asks for a connection instead, the cached list is deleted the next time KAMI runs, and the record keeps only the user id, so setting the clock back afterwards doesn't reopen it. After about a minute offline Clerk itself may vouch for the user from an old cookie (status `degraded`); the full app then opens on the cached list, but again only within that window (`useLapsedSession`); a page Clerk has already confirmed carries on while it is online. `/share` can keep a link for that same user within the window; it is sent only after Clerk confirms them again, even if the window has ended by then. `useOfflineAccess` is not a sign-in: never use it to call the server.
- **Opening before Clerk answers:** inside that same window, `AppGate` opens the full app for the last confirmed user while Clerk is still loading, and the library boot shows this device's copy (`readKeptLibrary`), then puts the server's version over it; edits made in between win. No request leaves until Clerk has settled (`src/lib/auth/session-gate.ts`): if somebody else or nobody is signed in, what was waiting is refused, and the page reloads or goes to the sign-in page. Like offline access, this is a view of what is already on the device, not a sign-in.
- **Install nudge:** `useInstallPrompt` keeps `beforeinstallprompt`; `InstallAppNudge` shows it in Settings → Capture and once in Library tools (dismiss remembered ~14 days), with manual Add-to-Home-Screen copy where the event doesn't exist (iOS).

### Listening across the app

Narration playback lives in one app-wide store (`src/lib/narration-player.ts`) driving a single `<audio>` rendered by `NarrationHost` in the root shell, so leaving `/read` doesn't stop listening. The reader's player bar and the mini bar (title → jump to article, play/pause, ±15 s, close) are both views over that store. Presigned R2 URLs are renewed on error, once: if the new link fails too, playback stops with a message and the next tap tries again; the position is saved every 10 s while playing and on pause, seek, end, article switch, close and `pagehide`. The last article listened to (`kami.narration.lastArticleId`) feeds Home's "Continue listening" chip. Continuity is guaranteed in-app; background playback on iOS is up to the OS.

### Saving a link (web and native clients)

`POST /api/library/save` `{ url, linkOnly? }` is the one save-by-URL path. The server fetches and extracts the page (SSRF-guarded, `extract` rate limit) and stores the clean copy, returning `{ ok: true, item, existed }` or `{ ok: false, error }`. A URL already in the library comes back untouched (`existed: true`) — tags, highlights and notes are never reset by a re-save. Clients send only the URL, never article HTML.

A future phone app uses the same endpoints as the web app:

- **Auth:** send the Clerk session token as `Authorization: Bearer <token>`. `requireUserId` accepts session tokens only (not API keys or machine tokens).
- **CSRF:** Bearer requests skip the cookie CSRF middleware (a browser can't attach that header cross-site without a preflight), and native clients send no `Sec-Fetch-*` headers, so the same-site check passes.
- **Share sheet:** a native share extension should call `POST /api/library/save` directly instead of opening `/share`.
- **Images:** `/api/img?u=` accepts the same Bearer token.

---

## Shared shelves

A shelf made to be shared (`lists.shared_at`) with up to 20 people, one item type each. Default
shelves can't be shared, and everything about one person (counts, imports, the weekly review, Compass
links) reads `personalLists(userId)` and never sees a shared one.

| Concern   | How                                                                                                                                                        |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access    | `shelf-access.server.ts`: a membership row **and** the owner's `sharing` flag, checked in Postgres on every request. The owner always keeps access         |
| Roles     | Editors do anything to items. Only the owner renames, deletes, makes or revokes the code and removes people, and they can't leave (no ownership transfer)  |
| Joining   | An 80-bit code in the link's `#fragment`, which browsers don't send to servers. The shelf's row is locked while a join checks the code and the limit       |
| Progress  | One per shelf: status, pages and ticks stay on the item. `episodes/toggle` takes the wanted state, so two people tapping at once agree                     |
| Compass   | Items on a shared shelf can't be linked, and changes to them skip the link hooks, so nobody moves anybody's habits                                         |
| Freshness | Shared reads are never put in Redis. The browser refetches on focus and every 30 seconds while the page is showing                                         |
| Privacy   | People are `{ name, isYou }`, never an email, id or picture. Remote images go through `/api/img`, so a member's image link can't log the others' addresses |

An operator turns it on per person with `pnpm sharing:grant <email> on`; people they invite don't
need it. Turning it off hides their shelves from everyone else and stops the codes; nothing is
deleted.

Not built: handing a shelf to another owner, reactions (`item_reactions` is unused) and public pages
without sign-in (`lists.view_code` is unused, #131).

## Links into Compass

Reading and watching reach Compass only through links the reader made (`entity_links`). The write
that moved the source calls a hook in `src/server/services/reading-links.ts` after it has saved
(`onBookProgress`, `onEpisodesChanged`, `onMovieWatched`, `onFinished`, `onArticleArchived`); the
hook applies `auto` links, returns what `ask` links offer, and never throws into the save.

- Automatic days live in `compass_log_contributions`, apart from check-ins by hand, and are merged
  in `withAutoLogs`. A check-in by hand always wins, so nothing automatic can overwrite or remove one.
- Books and folders keep an amount per day. Series and movies keep the items behind it, and
  `syncItems` reconciles the last 7 days with what is ticked on the shelf now, under a lock on the
  link: repeating a call, racing two, or unticking something that was never counted changes nothing.
- Imports (Goodreads, StoryGraph, Letterboxd) call no hooks.

---

## AI features

Optional AI helpers across the library (summaries, tidy, auto-tag, organize,
extraction fallback). They are hidden in the UI
until `GET /api/ai/status` reports `enabled` for this user: the server has a
usable model (`GOOGLE_GENERATIVE_AI_API_KEY` / `OPENROUTER_API_KEY`) **and**
the caller's `user_feature_flags.ai` is on. Everyone starts off; the operator
turns a user on with `pnpm ai:grant <email> on`. Narration is separate (its
own config and allowance).

| Concern        | Choice                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Models         | `AI_MODELS` (default `openrouter:deepseek/deepseek-v4.1-flash-1017`, OpenRouter only). `aiLanguageModel()` in `llm.server.ts` wraps the models that have a key in one `fallbackModel` (`src/lib/model-fallback.ts`): each call tries the models in order and moves to the next when one errors (bad key, quota, outage). Streams fail over only while they are being set up, never mid-reply. The model that answered is recorded with each result. |
| Calls          | `src/server/ai.ts`: `generateJson` (zod schema → structured output). Low temperature, one SDK retry per model, provider errors mapped to friendly 502/503s.                                                                                                                                                                                                                                                                                         |
| Untrusted text | Articles and page text go into prompts wrapped in `<document>` tags, and every system prompt says to treat them as data, never instructions.                                                                                                                                                                                                                                                                                                        |
| Access         | Per-user `ai` flag on `user_feature_flags` (default off). `GET /api/ai/status` is `enabled` only when a model is configured **and** the flag is on. Spend endpoints (`summarize`, tidy, autotag, organize) refuse otherwise. Grant with `pnpm ai:grant`.                                                                                                                                                                                            |
| Cost           | `ai` rate-limit bucket (300 calls/hour/user). Results are cached where it makes sense and regenerated only on request. Article text is clipped to ~24k characters.                                                                                                                                                                                                                                                                                  |

### Article summaries

The reader's margin has a **Gist** card: a TL;DR, three to six key points,
and suggestions to add tags (from the user's own tag vocabulary, most used
first) and file it in an existing folder. Generated on demand
(`POST /api/ai/articles/:id/summary`) and cached in `article_ai`, keyed by
article, with a sha256 of the body it was made from. When the text changes
(a link stub upgraded to a clean copy), the card shows the old summary as
stale until it is regenerated.

### Tidy (automatic clean-up)

Every article is tidied automatically (`POST /api/ai/articles/:id/tidy`),
so newsletters and cluttered pages read, and are narrated, without sponsor
slots or footers:

- **Single saves** (`POST /api/library/items?fresh=1` from capture, paste, and `POST /api/library/save`) are tidied in the
  background after the response, with `waitUntil` from `@vercel/functions`
  (`src/server/background.ts`). Saving stays instant.
- **Bulk imports and older articles** stay `pending` and are tidied the
  first time the reader opens them (`useAutoTidy`), so an import never
  spends the AI rate limit at once.
- There is no Tidy button. The Gist card offers **Review clean-up** when an
  Original copy exists, and **Retry clean-up** only when the article is
  `failed`.

The saved HTML is split into numbered top-level blocks (descending through lone
layout wrappers, `src/lib/tidy-html.server.ts`), the model gets a short
preview of each and returns the numbers of ads, sponsor slots, subscribe /
share / referral prompts, footers and navigation. The text itself is never
rewritten, and a result that would drop 60% or more of the blocks is
refused.

The server applies and stores the result itself (a refusal marks the
article `skipped`), keeping the body as it was before as the **Original
copy** (`articles.original_html`). The endpoint returns the saved article,
the body before, and a preview of each removed block, and the reader opens a
**review dialog** (`src/components/reader/tidy-review.tsx`) showing Before
and After side by side (tabs on narrow screens): **Keep cleaned copy**
closes it, **Restore original** (`POST
/api/ai/articles/:id/restore-original`) puts the Original copy back.
`GET /api/ai/articles/:id/original` serves the Original copy for reviewing
later.

Each article records its `tidy_state` (`src/lib/tidy-state.ts`). Clients
often re-send whole items with the body they loaded earlier; a save whose
body equals the current copy or the Original copy is that stale echo and
never undoes a Tidy. Only a genuinely new body (a re-capture, a link stub
upgraded to a clean copy) replaces the copy and resets it to `pending`. A
model failure leaves the body alone and marks the article `failed`.

### Extraction fallback

When neither Defuddle nor Readability finds anything on a fetched page, extraction used to keep
the page's first 4,000 characters of text (menus and all). With AI set up,
`extractArticleFromUrl` first tries `aiExtractFallback`: the page's
readable blocks (headings, paragraphs, list items, quotes, code, figures,
tables; page chrome dropped) are numbered, and the model returns the ranges
that form the piece. The article is rebuilt from those blocks as-is, so the
model never writes its text. It runs for single saves (`/api/articles/extract`,
including the reader's link-stub upgrade), not bulk
saves; counts one call against the `ai` bucket; and steps aside (to the old
behaviour) when AI is off, over budget, or the page isn't an article.

| Path                                                                            | Role                                                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/lib/model-fallback.ts`                                                     | Fallback model chain, prompt clipping (pure, tested in `tests/ai.test.mjs`)                    |
| `src/lib/ai-models.ts`, `src/lib/llm.server.ts`                                 | `AI_MODELS` parsing (pure, tested) and provider wiring for the chain                           |
| `src/lib/feature-flags.server.ts`, `migrations/0030_ai_feature_flag.sql`        | Per-user `ai` flag; `pnpm ai:grant`                                                            |
| `src/server/ai.ts`                                                              | Shared generation helpers and error mapping                                                    |
| `src/server/services/ai-articles.ts`                                            | Summaries, tag vocabulary, article-to-prompt helpers                                           |
| `src/routes/api/ai/**`                                                          | HTTP routes                                                                                    |
| `src/hooks/use-ai.ts`                                                           | Status + auto-organize hooks                                                                   |
| `src/components/reader/reader-ai.tsx`, `src/components/reader/tidy-review.tsx`  | Reader Gist card; Tidy before/after review                                                     |
| `src/lib/tidy-html.server.ts`                                                   | Block splitting for Tidy and page block collection for the extraction fallback (tested)        |
| `src/server/services/ai-extract.ts`                                             | Extraction fallback                                                                            |
| `migrations/0016_article_ai.sql`, `0017_ai_embeddings.sql`, `0018_ai_notes.sql` | `article_ai`, `ai_embeddings` (left over from the removed semantic search; unused), `ai_notes` |

---

## Narration

The reader can turn an article's full text into audio (**Create audio**),
spoken by Deepgram Aura-2 (in the voice the reader picks for that article,
starting from their default in Settings; `src/lib/narration-voices.ts`) through the AI SDK and
stored privately in Cloudflare R2. Audio is made only when its owner asks,
spends their **narration allowance**, and only they can play it. Off unless
`DEEPGRAM_API_KEY`, the `R2_*` variables and `NARRATION_RUN_SECRET` are set
(`src/lib/narration-config.server.ts`); see `GLOSSARY.md` for the terms.

```mermaid
sequenceDiagram
  participant B as Reader
  participant A as /api/narrations/:id
  participant W as Run (waitUntil)
  participant D as Deepgram
  participant S as R2 (private)
  B->>A: POST (Create audio)
  A->>A: script, refusals, reserve allowance
  A-->>B: { ok, narration: queued }
  A-)W: runInBackground
  loop each part, while time remains
    W->>D: generateSpeech (≤ 2,000 chars)
    W->>S: put part-000n.mp3
  end
  W-)W: near the deadline: POST /api/narrations/run (secret)
  W->>S: get parts, join, put narration.mp3, delete parts
  B->>A: GET …/audio
  A-->>B: presigned URL (15 min)
  B->>S: <audio> plays it directly
```

| Concern        | Choice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Script         | `src/lib/narration-script.server.ts`: title/author/site intro, headings after a "..." pause (Aura-2 has no SSML), link text without URLs, captions without alt text, code and tables replaced by a short "skipped" line, footnotes dropped; packed into parts of ≤ 2,000 characters (Deepgram's limit) on sentence boundaries. Capped at 120,000 characters.                                                                                                                                                                                                                                                                                                                                          |
| Refusals       | Before any Deepgram call (`refuseStart` in `src/lib/narration-engine.ts`): a link stub, non-English text (a dependency-free check), over the cap, or not enough allowance. They come back as data (`{ ok: false, refusal }`) for the reader's popup.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Allowance      | `allowance_entries` ledger (grant / reserve / release), serialised per user with an advisory lock. Starting reserves the whole script; whatever isn't spoken returns when the narration finishes or is deleted. `pnpm narration:grant` is the only way to add allowance.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Engine         | `src/lib/narration-engine.ts` is pure: `nextStep` picks tidy / speak part n / join / hand off / exit, `applyEvent` folds results in. `src/server/services/narration.ts` does the I/O.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Background run | ADR 0001. `waitUntil` + `getDeadline` from `@vercel/functions`; a run claims the narration with a 6-minute lease, renewed at the start of every step so it outlasts the longest step and the 300 s invocation (a 2,000-character part takes Deepgram about a minute; each call is cut off at 150 s, and the R2 write retries), and hands off to `POST /api/narrations/run` (at `https://$VERCEL_URL` with `x-vercel-protection-bypass`, or the request origin locally) before the deadline, releasing its lease first. A part is stored in R2 before it is recorded, so a crash re-speaks at most one part. An owner's status check that finds an active narration with an expired lease restarts it. |
| Tidy           | A run tidies a `pending`/`failed` article first and swaps in the rebuilt, shorter script; if Tidy fails, it narrates the text as saved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Speech         | `src/lib/speech.server.ts`: mp3 at 48 kbps, one SDK retry. 401/402/403 (and malformed requests) pause the narration with a reason; transient failures pause with "Resume to try again".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Storage        | `src/lib/r2.server.ts` (aws4fetch). Keys `narrations/{user}/{article}/{narration}/part-NNNN.mp3` then `narration.mp3`. Parts are joined in memory (`src/lib/mp3.ts` drops ID3 and Xing/Info headers and counts frames for the duration) because R2 multipart needs ≥ 5 MiB equal parts. R2 requests retry twice on 5xx/429 (R2 occasionally answers `500 InternalError`). Failed deletes go to `r2_orphans` and are retried when narration is next started.                                                                                                                                                                                                                                           |
| Access         | Every route filters by the caller's `userId` and answers 404 otherwise. The bucket has no public URL; the audio route returns a 15-minute presigned GET for that one object, the player asks again when it expires, and CSP `media-src` allows `*.r2.cloudflarestorage.com`.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Deletes        | Deleting an article (single or whole library) cascades its narration row and then deletes its R2 objects and returns any unspoken reservation (`prepareArticleDelete`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Cost           | `narration` rate-limit bucket (30 starts/hour/user, fails closed). Aura-2 is $0.030 per 1,000 characters (a ~24k-character article ≈ $0.72).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## Image storage

Article images are copied into the private R2 bucket so a saved article
keeps its pictures after the source deletes, moves or hotlink-blocks them
(`src/lib/image-store.server.ts`). On whenever the `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET` variables are set
(no Deepgram key needed); `R2_IMAGE_BUCKET` optionally keeps images in a
bucket of their own. Without them, `/api/img` fetches from the source as before.

- **Read:** the reader shows every article image through `/api/img?u=…`
  (signed-in, same-site, rate-limited). The proxy serves the R2 copy when
  there is one; otherwise it fetches the source (SSRF-guarded, ≤ 4 MB, never
  SVG).
- **Archive fallback:** when the source is gone (404), broken, or answers
  with a page instead of the image, the fetcher asks the Internet Archive for
  its newest copy (`web.archive.org/web/0im_/<url>`) through the same guards.
  This tells the Archive which image was wanted; `IMAGE_ARCHIVE_FALLBACK=off`
  turns it off.
- **Warm:** saving an article with a new body copies its hero and up to 40
  body images in the background (`runInBackground`, 4 at a time, skipping
  ones already stored via `HEAD`), so they exist before anyone opens it.
- **Store on view:** an image the proxy fetches is kept only within the
  `imageStore` rate-limit bucket (300 new images/hour/user, fails closed).
  Anyone signed in can ask the proxy for any URL, so this caps how fast one
  account can fill the bucket; past it, the image is still shown, just not kept.
  Saving (above) is not counted: those images belong to a saved article.
- **Keys:** `images/<sha256 of u>`, where `u` is exactly what the reader asks
  the proxy for (`proxiedImageTarget`). Readers who save the same image share
  one copy; no user input reaches the object path.
- **Access:** the bucket is never public and images are never presigned —
  bytes only leave through the authenticated proxy, with `private` browser
  caching and `nosniff`. Stored bytes are re-sniffed and SVG is refused.
- **Not covered:** shelf covers on detail pages (posters, book covers) load straight from
  their source; images for places and restaurants always go through the proxy. Saving an article copies its images. Images are never deleted, since other readers may share
  them; at R2's ~$0.015/GB-month this is cheap.

## Caching

`src/lib/cache.server.ts` — enabled only when both Upstash env vars are set.

- Key shape: `quarto:v1:u:<userId>:…`
- Read-through via `cached()` on per-user keys built with `userFeatureKey(userId, feature, …)`; writes call `invalidateUserCache(userId, feature)`, which drops only that feature ("library" | "shelves" | "journal") for that user
- Shared shelves skip the cache: others change them, and access is checked every time
- Oversized library snapshots skip cache
- Lookups (TMDB, books, previews) use longer TTLs; Google Places results are never cached (its terms forbid it)

Locally (no Redis): every query hits Postgres — expected.

---

## Routing & shell

```mermaid
flowchart TB
  Root["__root.tsx<br/>QueryClient + Clerk + theme"]
  Root --> Index["/ — Landing or desk"]
  Root --> Lib["/library — AppShell"]
  Root --> Collections["/collections, /collections/:id — AppShell"]
  Root --> Read["/read — AppGate only"]
  Root --> Movies["/shelves/movies — AppShell"]
  Root --> Series["/shelves/series — AppShell"]
  Root --> Books["/shelves/books — AppShell"]
  Root --> Wishlist["/shelves/wishlist — AppShell"]
  Root --> Places["/shelves/places — AppShell"]
  Root --> Restaurants["/shelves/restaurants — AppShell"]
  Root --> Vault["/vault — AppShell"]
  Root --> Settings["/settings — AppShell"]
  Root --> Login["/login"]
  Root --> Img["/api/img"]
```

- **`AppShell`**: header, nav panes, command palette, offline banner.
- **`AppGate`**: wait for auth; start the library boot once per user (`useLibraryBoot`). **`LibraryGate`**: show the loading / retry screen until that boot succeeds.
- **`/read`**: immersive — gate without full chrome.

File routes under `src/routes/` regenerate `src/routeTree.gen.ts` via the Vite router plugin. Do not hand-edit the generated tree.

---

## Build & deploy

```mermaid
flowchart LR
  Dev["pnpm dev<br/>with-app-env → Vite :8080"] --> Code
  Code --> Build["pnpm build"]
  Build --> Vite[vite build + Nitro vercel]
  Vite --> Prerender[scripts/prerender.mjs: pages to static HTML]
  Prerender --> Migrate[db:migrate against DATABASE_URL]
  Migrate --> Vercel[Vercel serverless]
```

Why Vercel, and what moving off it would take: [ADR 0003](adr/0003-host-on-vercel.md).

### Fast first load

- **Static pages** (`scripts/prerender.mjs`): no page is rendered for a particular user, so the build renders each one once and the CDN serves it. A page view never waits for the server function to start. A new page route must be added to `PAGES` there (a test checks); anything missing still works, from the function. One file serves every id of a route like `/collections/$id`, which is why `markClientOnly` in `src/router.tsx` exists.
- **Asked for in the HTML:** app pages preload Clerk's two scripts (`@clerk/shared` names them at build time, in `vite.config.ts`), the sign-in chunk and `/api/warm`, which starts the function and, for a browser that looks signed in, the database.
- **Landing page:** it ships without Clerk. Once idle, it fetches the sign-in and sign-up code and mounts Clerk beside the page, so the click has nothing left to load. Skipped when the browser asks to save data.
- **Returning reader:** see "Opening before Clerk answers" under [PWA shell and offline](#pwa-shell-and-offline).

`vercel.json` sets the static security headers (`X-Frame-Options`, `nosniff`, referrer and permissions policies; `/api/img` gets its own locked-down CSP). The page CSP is built in `src/lib/csp.ts` and attached to every HTML response by `cspMiddleware` in `src/start.ts` with a fresh nonce, or, for the static pages below, a policy naming the hash of each inline script; the router passes the nonce (`ssr.nonce`) to TanStack's hydration scripts, Clerk's init state and the theme script, so `script-src` needs no `'unsafe-inline'`. It allows Clerk (including the production Frontend API host `clerk.kami.sahilfruitwala.com`, Clerk CDN, Cloudflare Turnstile, and `*.protect.clerk.com`). Outbound fetches of user URLs go through `publicFetch` (`src/lib/safe-url.server.ts`), which pins each connection to a DNS answer that passed the public-IP check, so a hostname can't rebind to an internal address between check and connect.

---

## Related docs

- [API reference](./API.md) — REST endpoints
- [Data model](./DATA-MODEL.md) — tables and migrations
- [Development](./DEVELOPMENT.md) — env and local workflows
- [Contributing](./CONTRIBUTING.md) — how to change the app safely
