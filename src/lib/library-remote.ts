import { clearBulkSave } from "@/lib/bulk-save-store";
import { ApiError, orNull } from "@/lib/api/client";
import { collectionsApi, type CollectionsResult } from "@/lib/api/collections";
import { libraryApi, type LibraryItemPatch, type LibraryTagOp } from "@/lib/api/library";
import {
  LIBRARY_BOOT_LIMIT,
  type LibraryCursor,
  type LibraryPage,
  type LibrarySnapshot,
} from "@/lib/api/types";
import { forgetOfflineUser, readKeptLibrary, type KeptLibrary } from "@/lib/pwa/offline-library";
import { clearServiceWorkerUserCache } from "@/lib/pwa/service-worker";
import { replaceArticle, type Collection, type CollectionOp } from "@/lib/collections";
import {
  articlesIn,
  isCollectionOp,
  renameArticles,
  replayOnCollections,
  type LibraryOp,
} from "@/lib/library-ops";
import { getAppQueryClient, queryKeys } from "@/lib/query-client";
import { useLibraryStore } from "@/lib/store";
import { clampLibraryItem, type Folder, type LibraryItem } from "@/lib/library-item";
import { discardShareSaves, startShareSaveQueue, stopShareSaveQueue } from "@/lib/share-save-queue";
import { createSyncQueue, localOnceFlag } from "@/lib/sync-queue";

const LEGACY_KEY = "quarto-library";
const MIGRATED_FLAG = "quarto-library-migrated-v1";

async function runLibraryOp(op: LibraryOp): Promise<void> {
  await sendLibraryOp(op);
  if (op.kind === "upsert" || op.kind === "remove" || op.kind === "patch") refreshThisWeek();
}

let weekTimer: ReturnType<typeof setTimeout> | undefined;

/** "This week" on Home counts on the server, so look again once a write has landed there. */
function refreshThisWeek() {
  clearTimeout(weekTimer);
  // One look after a burst: an outbox can send many writes in a row.
  weekTimer = setTimeout(() => {
    void getAppQueryClient().invalidateQueries({ queryKey: queryKeys.shelves.week() });
  }, 250);
}

function sendLibraryOp(op: LibraryOp): Promise<unknown> {
  if (isCollectionOp(op)) return runCollectionOp(op);
  switch (op.kind) {
    case "upsert": {
      const learn = idLearner(op.item.id);
      return libraryApi.items.upsert(op.item).then(learn);
    }
    case "patch":
      return libraryApi.items.patch(
        op.id,
        op.at === undefined
          ? op.patch
          : { ...op.patch, archivedAgoMs: Math.max(0, Date.now() - op.at) },
      );
    case "remove":
      return libraryApi.items.remove(op.id);
    case "tags":
      return libraryApi.tagEverywhere(op.op);
    case "folderAdd":
      return libraryApi.folders.add(op.folder);
    case "folderRename":
      return libraryApi.folders.rename(op.id, op.name);
    case "folderRemove":
      return libraryApi.folders.remove(op.id);
  }
}

/**
 * A 4xx the same request will always get again (the item is gone, the input
 * is invalid). Not 401/403 (signed out, a stale session), 408 or 429: those
 * can pass on a retry, so the op waits for one.
 */
function isRefusedForGood(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status >= 400 && err.status < 500 && ![401, 403, 408, 425, 429].includes(err.status);
}

const queue = createSyncQueue("library", runLibraryOp, {
  // An upsert with an empty body never clobbers the stored one, so a body is
  // the first thing to drop when localStorage is full.
  shrink: (op) => (op.kind === "upsert" ? { ...op, item: { ...op.item, contentHtml: "" } } : op),
  isPermanent: isRefusedForGood,
});
const sync = queue.sync;

/** Bumped when the loaded library is dropped: answers to earlier requests aren't for this one. */
let session = 0;

/**
 * Ids the server replaced this session. An article saved offline carries an id
 * made from its URL; if somebody else already has that id, the server keeps it
 * under another. Only collections follow: queued collection changes name an
 * article by the server's id, the screen by the id its row has here.
 */
const newIds = new Map<string, string>();
const serverId = (id: string) => newIds.get(id) ?? id;

/** Call before saving `from`; give the result the row the server answered with. */
function idLearner(from: string) {
  const asked = session;
  return (row: LibraryItem): LibraryItem => {
    if (asked !== session) return row;
    // That id is a live row's now, whatever it stood for before.
    newIds.delete(row.id);
    if (row.id !== from) {
      newIds.set(from, row.id);
      queue.rewrite((op) => (isCollectionOp(op) ? renameArticles(op, serverId) : op));
    }
    return row;
  };
}

/** Collections from the server, naming articles as this tab's rows do. */
function withLocalIds(collections: Collection[]): Collection[] {
  if (newIds.size === 0) return collections;
  const rows = new Set(useLibraryStore.getState().library.map((row) => row.id));
  let next = collections;
  for (const [here, there] of newIds) {
    if (rows.has(here) && !rows.has(there)) next = replaceArticle(next, there, here);
  }
  return next;
}

/** Articles `persistArticleItem` is saving outside the queue. */
const saving = new Map<string, object>();
/**
 * Collection changes that name an article still being saved, and those made
 * after them: the server would refuse an article it doesn't have yet.
 */
let held: CollectionOp[] = [];

export function syncCollection(op: CollectionOp) {
  held.push(op);
  releaseHeld();
}

function releaseHeld() {
  while (held.length > 0 && !articlesIn(held[0]).some((id) => saving.has(id))) {
    const op = renameArticles(held.shift()!, serverId);
    recent.push(op);
    sync("collection", op);
  }
}

/** This session's changes to what collections hold, in the order they were sent off. */
let recent: LibraryOp[] = [];

/**
 * Call before reading collections from the server. The result gives the changes
 * the answer may be missing: unsent when the read began, or made during it.
 */
function changesFromNow(unsent = queue.waiting()): () => LibraryOp[] {
  const log = recent;
  const from = log.length;
  return () => [...unsent, ...log.slice(from), ...held];
}

/** What waits behind the op the server just answered. */
const waitingBehind = () => queue.waiting().slice(1);

/** The server's collections with changes on top that it may not have had yet. */
function withChanges(fromServer: Collection[], changes: readonly LibraryOp[]): Collection[] {
  // An id may have been replaced since the change was made.
  const named = changes.map((op) => (isCollectionOp(op) ? renameArticles(op, serverId) : op));
  return replayOnCollections(fromServer, named);
}

function showCollections(fromServer: Collection[], changes: readonly LibraryOp[]) {
  useLibraryStore.getState().setCollections(withLocalIds(withChanges(fromServer, changes)));
  void loadMissingArticles();
}

/** Every answer carries all the collections, so other tabs' changes show up too. */
async function runCollectionOp(op: CollectionOp): Promise<void> {
  const asked = session;
  try {
    const answer = await sendCollectionOp(op);
    if (answer && asked === session) {
      showCollections(answer.collections, [...waitingBehind(), ...held]);
    }
  } catch (err) {
    // Refused: handled here, so the queue moves on to what is behind it.
    if (!isRefusedForGood(err)) throw err;
    console.error("[collections]", err);
    if (asked === session) collectionRefused(op, err);
  }
}

/** Null when there was nothing left to undo: the collection or article is already gone. */
async function sendCollectionOp(op: CollectionOp): Promise<CollectionsResult | null> {
  switch (op.kind) {
    case "collectionCreate":
      return collectionsApi.create(op.collection);
    case "collectionPatch":
      return collectionsApi.patch(op.id, op.patch);
    case "collectionDelete":
      return orNull(collectionsApi.remove(op.id));
    case "collectionAdd":
      return collectionsApi.add(op.id, { articleIds: op.articleIds, after: op.after });
    case "collectionMove":
      return collectionsApi.move(op.id, op.articleId, op.after);
    case "collectionRemove":
      return orNull(collectionsApi.removeArticle(op.id, op.articleId));
    case "collectionReplace":
      return orNull(collectionsApi.replaceArticle(op.from, op.to));
    default:
      // Saved by a newer version of the app: nothing this one can do with it.
      return null;
  }
}

/** Collections the server refused to create. */
const neverMade = new Set<string>();

/** The server won't take a change this tab already shows: say so, and show what it has. */
function collectionRefused(op: CollectionOp, err: unknown) {
  if (op.kind === "collectionCreate") neverMade.add(op.collection.id);
  // What was then done to a collection that was never made fails too: one message is enough.
  if (!("id" in op && neverMade.has(op.id))) {
    const full = err instanceof ApiError && err.status === 409;
    const message = full
      ? err.message
      : "That collection was changed somewhere else. Showing the latest.";
    void import("sonner").then(({ toast }) => toast.error(message, { id: "collections-refused" }));
  }
  const asked = session;
  const changes = changesFromNow(waitingBehind());
  void collectionsApi
    .list()
    .then(({ collections }) => {
      if (asked === session) showCollections(collections, changes());
    })
    .catch((e) => console.error("[collections]", e));
}

/** Articles looked for on their own and not found: deleted, so not asked for again. */
const notFoundIds = new Set<string>();

/** Articles being looked for now, for the library loaded as of `seq`. */
let lookingFor = { seq: -1, ids: new Set<string>() };

/**
 * A collection can name an article this tab has no row for: saved in another
 * tab since the boot, or saved here and still queued when the page was
 * reloaded. Bring those in, so it doesn't look as if it had vanished.
 */
async function loadMissingArticles(): Promise<void> {
  const { library, collections, libraryComplete } = useLibraryStore.getState();
  // Until every page is in, a missing row may just be on its way.
  if (!libraryComplete) return;
  const asked = session;
  const seq = bootSeq;
  const loaded = new Set(library.map((row) => row.id));
  if (lookingFor.seq !== seq) lookingFor = { seq, ids: new Set() };
  // Every answer about collections comes through here: don't ask twice at once.
  const { ids: asking } = lookingFor;
  const missing = [...new Set(collections.flatMap((c) => c.articleIds))].filter(
    (id) => !loaded.has(id) && !notFoundIds.has(id) && !asking.has(id),
  );
  for (const id of missing) asking.add(id);
  try {
    await bringIn(missing, () => asked === session && seq === bootSeq);
  } finally {
    for (const id of missing) asking.delete(id);
  }
}

async function bringIn(ids: string[], isCurrent: () => boolean): Promise<void> {
  for (const id of ids) {
    const unsent = queue
      .waiting()
      .flatMap((op) => (op.kind === "upsert" && op.item.id === id ? [op.item] : []))
      .at(-1);
    if (unsent) {
      const store = useLibraryStore.getState();
      // Never in place of a row the server sent.
      if (!store.library.some((row) => row.id === id || row.url === unsent.url)) {
        store.upsertItem(unsent, { sync: false });
      }
      continue;
    }
    // Unreachable: leave it for the next look.
    const item = await libraryApi.items.get(id).catch(() => undefined);
    if (!isCurrent() || item === undefined) return;
    if (item === null) notFoundIds.add(id);
    else useLibraryStore.getState().appendLibraryItems([item], true);
  }
}

/** Drop what was only true of the library that was loaded. */
function forgetSession() {
  session += 1;
  newIds.clear();
  saving.clear();
  held = [];
  recent = [];
  neverMade.clear();
  notFoundIds.clear();
  kept = null;
  lookingFor = { seq: -1, ids: new Set() };
}

const legacyMigrated = localOnceFlag(MIGRATED_FLAG);

function hydrateLibrary(snapshot: LibrarySnapshot) {
  useLibraryStore
    .getState()
    .setLibrarySnapshot(
      snapshot.library,
      snapshot.folders,
      snapshot.library.length,
      true,
      snapshot.collections,
    );
}

/** The first page, its Up Next articles that belong on later ones, and the collections. */
function hydrateFirstPage(page: LibraryPage, changes: readonly LibraryOp[]) {
  useLibraryStore
    .getState()
    .setLibrarySnapshot(
      [...page.library, ...(page.queued ?? [])],
      page.folders,
      page.total,
      page.nextCursor == null,
      withChanges(page.collections ?? [], changes),
    );
  void loadMissingArticles();
}

/**
 * This device's copy of the library, on screen while the server's is on its
 * way: what was shown, to tell apart from what the reader changes meanwhile.
 */
let kept: { rows: Map<string, LibraryItem>; folders: Folder[] } | null = null;

function showKeptLibrary(copy: KeptLibrary, changes: readonly LibraryOp[]) {
  kept = { rows: new Map(copy.library.map((row) => [row.id, row])), folders: copy.folders };
  useLibraryStore
    .getState()
    .setLibrarySnapshot(
      copy.library,
      copy.folders,
      copy.total,
      copy.complete,
      withChanges(copy.collections, changes),
    );
}

/**
 * Put rows from the server in place of the kept ones. A row the reader has
 * changed or deleted since it was shown stays that way: the change is already
 * on its way to the server. After the last page, kept rows the server never
 * mentioned are gone.
 */
function overKept(items: LibraryItem[], last: boolean): LibraryItem[] {
  const waiting = kept?.rows ?? new Map<string, LibraryItem>();
  const rows = new Map(useLibraryStore.getState().library.map((row) => [row.id, row]));
  for (const item of items) {
    const was = waiting.get(item.id);
    const here = rows.get(item.id);
    if (here ? here === was : !was) rows.set(item.id, item);
    if (here) waiting.delete(item.id);
  }
  if (last) {
    for (const [id, was] of waiting) if (rows.get(id) === was) rows.delete(id);
    kept = null;
  }
  return [...rows.values()].sort((a, b) => b.savedAt - a.savedAt);
}

/** The server's first page, over the kept library already on screen. */
function refreshFirstPage(page: LibraryPage, changes: readonly LibraryOp[]) {
  const store = useLibraryStore.getState();
  const folders = store.folders === kept?.folders ? page.folders : store.folders;
  const complete = page.nextCursor == null;
  store.setLibrarySnapshot(
    overKept([...page.library, ...(page.queued ?? [])], complete),
    folders,
    page.total,
    complete,
    withChanges(page.collections ?? [], changes),
  );
  void loadMissingArticles();
}

function addPage(page: LibraryPage) {
  const complete = page.nextCursor == null;
  if (kept) {
    useLibraryStore.setState({
      library: overKept(page.library, complete),
      libraryComplete: complete,
      libraryStalled: false,
    });
  } else {
    useLibraryStore.getState().appendLibraryItems(page.library, complete);
  }
  void loadMissingArticles();
}

function readLegacySnapshot(): LibrarySnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      state?: { library?: LibraryItem[]; folders?: Folder[] };
    };
    const library = Array.isArray(parsed.state?.library) ? parsed.state.library : [];
    const folders = Array.isArray(parsed.state?.folders) ? parsed.state.folders : [];
    if (!library.length && !folders.length) return null;
    return { library, folders };
  } catch {
    return null;
  }
}

/**
 * Paging state for the signed-in session. `bootSeq` is bumped on every boot
 * and on sign-out; page appends check it, so a late page can never
 * repopulate the store after sign-out or an account switch.
 */
let bootSeq = 0;
/** Whose library is loaded. */
let bootUser: string | null = null;
/** Cursor for the next background/on-demand page; null once the end is reached. */
let nextPageCursor: LibraryCursor | null | undefined;
let fillInflight: Promise<void> | null = null;

/**
 * Load the signed-in user's library (one-time import from old localStorage
 * if the account is empty). Call it through `useLibraryBoot`, which runs it
 * once per user and caches the result: re-running would replace the store
 * and drop an item saved optimistically a moment before.
 *
 * With a copy of it on this device, that is shown at once and the server's
 * version follows in the background. Otherwise the first page (100 newest)
 * unblocks first paint, then the rest streams in.
 */
export async function bootstrapLibraryFromServer(userId: string): Promise<void> {
  const seq = ++bootSeq;
  bootUser = userId;
  queue.start(userId);
  startShareSaveQueue(userId);
  const changes = changesFromNow();
  const copy = await readKeptLibrary(userId).catch(() => null);
  if (seq !== bootSeq) return;
  if (copy?.library.length) {
    showKeptLibrary(copy, changes());
    void refreshKeptLibrary(seq, changes);
    return;
  }
  const page = await libraryApi.page({ userId: bootUser, limit: LIBRARY_BOOT_LIMIT });
  if (seq !== bootSeq) return;

  if ((page.total ?? 0) === 0 && page.folders.length === 0 && !legacyMigrated.isSet()) {
    const legacy = readLegacySnapshot();
    if (legacy && (legacy.library.length > 0 || legacy.folders.length > 0)) {
      const snapshot = await libraryApi.import(legacy);
      legacyMigrated.set();
      if (seq !== bootSeq) return;
      hydrateLibrary({ ...snapshot, collections: page.collections });
      nextPageCursor = null;
      return;
    }
    legacyMigrated.set();
  }

  hydrateFirstPage(page, changes());
  nextPageCursor = page.nextCursor;
  // Stream the rest without blocking first paint; failures surface via the
  // Load-more affordance (the cursor is preserved).
  if (page.nextCursor) void fillRemainingLibrary().catch(() => undefined);
}

async function refreshKeptLibrary(seq: number, changes: () => LibraryOp[]): Promise<void> {
  try {
    const page = await libraryApi.page({ userId: bootUser, limit: LIBRARY_BOOT_LIMIT });
    if (seq !== bootSeq) return;
    refreshFirstPage(page, changes());
    nextPageCursor = page.nextCursor;
    if (page.nextCursor) void fillRemainingLibrary().catch(() => undefined);
  } catch (err) {
    if (seq !== bootSeq) return;
    console.error("[library] refresh failed:", err);
    // Signed out after all: the gate is already on its way to the sign-in page.
    if (err instanceof ApiError && err.status === 401) return;
    void import("sonner").then(({ toast }) =>
      toast.error("Couldn't refresh your library. This is the copy on this device.", {
        id: "library-refresh",
        action: {
          label: "Try again",
          onClick: () => {
            if (seq === bootSeq) void refreshKeptLibrary(seq, changesFromNow());
          },
        },
      }),
    );
  }
}

/**
 * Re-read the library from the server after a bulk import wrote rows the
 * store has never seen. Like a boot, it replaces the loaded rows.
 */
export async function reloadLibraryFromServer(): Promise<void> {
  const seq = ++bootSeq;
  const changes = changesFromNow();
  const page = await libraryApi.page({ userId: bootUser, limit: LIBRARY_BOOT_LIMIT });
  if (seq !== bootSeq) return;
  kept = null;
  hydrateFirstPage(page, changes());
  nextPageCursor = page.nextCursor;
  fillInflight = null;
  if (page.nextCursor) void fillRemainingLibrary().catch(() => undefined);
}

/** Sequentially fetch every remaining page in the background. */
async function fillRemainingLibrary(): Promise<void> {
  if (fillInflight) return fillInflight;
  const seq = bootSeq;
  fillInflight = (async () => {
    while (nextPageCursor && seq === bootSeq) {
      const page = await libraryApi.page({
        userId: bootUser,
        limit: LIBRARY_BOOT_LIMIT,
        cursor: nextPageCursor,
      });
      // Signed out or switched account mid-fill: stop; the new boot restarts.
      if (seq !== bootSeq) return;
      addPage(page);
      nextPageCursor = page.nextCursor;
    }
  })();
  try {
    await fillInflight;
  } catch (err) {
    console.error("[library] background fill failed:", err);
    if (seq === bootSeq) useLibraryStore.setState({ libraryStalled: true });
    throw err;
  } finally {
    fillInflight = null;
  }
}

/**
 * On-demand next page (powers the "Load more" button and recovers a failed
 * background fill). Returns true when further pages may exist.
 */
export async function loadMoreLibrary(): Promise<boolean> {
  const state = useLibraryStore.getState();
  if (state.libraryComplete) return false;
  const seq = bootSeq;
  let cursor = nextPageCursor;
  if (cursor === undefined) {
    const last = state.library[state.library.length - 1];
    cursor = last ? { savedAt: last.savedAt, id: last.id } : null;
  }
  const page = await libraryApi.page({ userId: bootUser, limit: LIBRARY_BOOT_LIMIT, cursor });
  if (seq !== bootSeq) return false;
  addPage(page);
  nextPageCursor = page.nextCursor;
  return page.nextCursor != null;
}

export function syncUpsertItem(item: LibraryItem) {
  sync("save", { kind: "upsert", item });
}

/**
 * Optimistic article save with server confirmation.
 *
 * Writes the item locally first (so the reader can open instantly), then
 * performs exactly one server write and reconciles the canonical server row
 * — the server can return a *different* id when it matches an existing row
 * by URL — dropping the stale optimistic row if so. The local writes skip
 * the store's fire-and-forget sync so concurrent duplicate upserts can't race
 * each other into a phantom PK conflict. On server failure a single retry is
 * queued in the outbox and the original error is rethrown — callers must
 * surface it instead of toasting a success the next refresh can't see.
 */
export async function persistArticleItem(item: LibraryItem): Promise<LibraryItem> {
  // Same clamp as the server, so local optimistic rows match what the DB keeps.
  const prepared = clampLibraryItem(item);
  const store = useLibraryStore.getState();
  store.upsertItem(prepared, { sync: false });
  let saved: LibraryItem;
  const attempt = {};
  saving.set(prepared.id, attempt);
  const learn = idLearner(prepared.id);
  try {
    saved = learn(await libraryApi.items.upsert(prepared, { fresh: true }));
  } catch (err) {
    syncUpsertItem(prepared);
    throw err;
  } finally {
    // After the retry above is queued, so collection changes land behind it.
    if (saving.get(prepared.id) === attempt) saving.delete(prepared.id);
    releaseHeld();
  }
  const live = useLibraryStore.getState();
  live.upsertItem(saved, { sync: false });
  if (saved.id !== prepared.id) {
    useLibraryStore.setState((s) => ({
      library: s.library.filter((row) => row.id !== prepared.id),
      collections: replaceArticle(s.collections, prepared.id, saved.id),
    }));
  }
  return saved;
}

export function syncArchiveItem(id: string, archived: boolean, at = Date.now()) {
  sync("archive", { kind: "patch", id, patch: { archived }, ...(archived ? { at } : {}) });
}

export function syncRemoveItem(id: string) {
  recent.push({ kind: "remove", id });
  sync("remove", { kind: "remove", id });
}

export function syncPatchItem(id: string, patch: LibraryItemPatch) {
  sync("update", { kind: "patch", id, patch });
}

export function syncTagEverywhere(op: LibraryTagOp) {
  sync("tags", { kind: "tags", op });
}

export function syncAddFolder(folder: Folder) {
  sync("folder", { kind: "folderAdd", folder: { id: folder.id, name: folder.name } });
}

export function syncRenameFolder(id: string, name: string) {
  sync("folder", { kind: "folderRename", id, name });
}

export function syncRemoveFolder(id: string) {
  sync("folder", { kind: "folderRemove", id });
}

/** Delete every server row for this account, then clear local state.
 *  Explicit user action — not queued; throws when unreachable. */
export async function wipeLibraryAccount(): Promise<void> {
  try {
    await libraryApi.wipe();
  } finally {
    // Unreachable server: the caller clears this device, so its offline copy goes too.
    clearServiceWorkerUserCache();
  }
  // Queued writes would recreate rows the wipe just deleted.
  queue.discard();
  discardShareSaves();
  forgetSession();
  nextPageCursor = null;
  useLibraryStore.setState({
    library: [],
    folders: [],
    collections: [],
    libraryTotal: 0,
    libraryComplete: true,
  });
}

export function clearLibraryLocal() {
  clearServiceWorkerUserCache();
  forgetOfflineUser();
  queue.stop();
  stopShareSaveQueue();
  clearBulkSave();
  nextPageCursor = undefined;
  bootSeq += 1;
  bootUser = null;
  forgetSession();
  useLibraryStore.setState({
    library: [],
    folders: [],
    collections: [],
    libraryTotal: null,
    libraryComplete: false,
  });
}
