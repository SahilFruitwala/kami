import { ApiError, orNull } from "@/lib/api/client";
import { collectionsApi, type CollectionsResult } from "@/lib/api/collections";
import { libraryApi, type LibraryItemPatch, type LibraryTagOp } from "@/lib/api/library";
import {
  LIBRARY_BOOT_LIMIT,
  type LibraryCursor,
  type LibraryPage,
  type LibrarySnapshot,
} from "@/lib/api/types";
import { forgetOfflineUser } from "@/lib/pwa/offline-library";
import { clearServiceWorkerUserCache } from "@/lib/pwa/service-worker";
import type { Collection, CollectionOp } from "@/lib/collections";
import {
  articlesIn,
  isCollectionOp,
  renameArticles,
  replayOnArticles,
  replayOnCollections,
  type LibraryOp,
} from "@/lib/library-ops";
import { useLibraryStore } from "@/lib/store";
import { clampLibraryItem, type Folder, type LibraryItem } from "@/lib/library-item";
import { discardShareSaves, startShareSaveQueue, stopShareSaveQueue } from "@/lib/share-save-queue";
import { createSyncQueue, localOnceFlag } from "@/lib/sync-queue";

const LEGACY_KEY = "quarto-library";
const MIGRATED_FLAG = "quarto-library-migrated-v1";

/**
 * Ids the server replaced this session. An article saved offline carries an id
 * made from its URL; if somebody else already has that id, the server answers
 * with another, and the edits queued behind the save must follow it there.
 */
const newIds = new Map<string, string>();

function currentId(id: string): string {
  let now = id;
  for (let next = newIds.get(now); next !== undefined && next !== id; next = newIds.get(now)) {
    now = next;
  }
  return now;
}

function adoptId(from: string, to: string) {
  if (from === to) return;
  newIds.delete(to);
  newIds.set(from, to);
  queue.rewrite((op) => renameArticles(op, currentId));
  useLibraryStore.getState().renameItem(from, to);
}

/**
 * Saves sent outside the queue (`persistArticleItem`) and not answered yet. An
 * op that names such an article would be refused if it got there first, so the
 * save is queued ahead of it, and skipped there if the direct one went through.
 */
type DirectSave = { item: LibraryItem; saved: Promise<boolean>; queued: boolean };
const directSaves = new Map<string, DirectSave>();

async function savedDirectly(item: LibraryItem): Promise<boolean> {
  const direct = directSaves.get(item.id);
  if (!direct?.queued || JSON.stringify(direct.item) !== JSON.stringify(item)) return false;
  const saved = await direct.saved;
  directSaves.delete(item.id);
  return saved;
}

async function runLibraryOp(queued: LibraryOp): Promise<void> {
  const user = bootUser;
  if (queued.kind === "upsert" && (await savedDirectly(queued.item))) return;
  const op = renameArticles(queued, currentId);
  if (isCollectionOp(op)) {
    const result = await sendCollectionOp(op);
    if (result && user === bootUser) adoptCollections(result.collections, queued);
    return;
  }
  const result = await sendLibraryOp(op);
  if (op.kind === "upsert" && user === bootUser) adoptId(op.item.id, (result as LibraryItem).id);
}

type SavedOp = Exclude<LibraryOp, CollectionOp>;

function sendLibraryOp(op: SavedOp): Promise<unknown> {
  switch (op.kind) {
    case "upsert":
      return libraryApi.items.upsert(op.item);
    case "patch":
      return libraryApi.items.patch(op.id, op.patch);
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
    default:
      // Saved by a newer version of the app: nothing this one can do with it.
      return Promise.resolve();
  }
}

/** Null when there was nothing left to undo: the collection or article is already gone. */
function sendCollectionOp(op: CollectionOp): Promise<CollectionsResult | null> {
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
      return Promise.resolve(null);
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

const queue = createSyncQueue<LibraryOp>("library", runLibraryOp, {
  // An upsert with an empty body never clobbers the stored one, so a body is
  // the first thing to drop when localStorage is full.
  shrink: (op) => (op.kind === "upsert" ? { ...op, item: { ...op.item, contentHtml: "" } } : op),
  isPermanent: isRefusedForGood,
  onRefused: (op, err) => {
    if (isCollectionOp(op)) collectionRefused(op, err);
  },
  // Two tabs edit the same library; neither may drop the other's unsent changes.
  shared: true,
});

/**
 * Changes made while the library is being read from the server. A page may have
 * been read before they got there, so they are applied again on top of it.
 * Starts with whatever was still queued.
 */
const journals = new Set<LibraryOp[]>();

function openJournal(): LibraryOp[] {
  const ops = queue.ops();
  journals.add(ops);
  return ops;
}

function sync(label: string, op: LibraryOp) {
  for (const id of articlesIn(op)) {
    const direct = directSaves.get(id);
    if (!direct || direct.queued) continue;
    direct.queued = true;
    syncUpsertItem(direct.item);
  }
  for (const journal of journals) journal.push(op);
  queue.sync(label, op);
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

/** Show the first page, with this device's own unsent changes on top. */
function hydrateFirstPage(page: LibraryPage) {
  const loaded = new Set(page.library.map((row) => row.id));
  const queued = (page.queued ?? []).filter((row) => !loaded.has(row.id));
  useLibraryStore
    .getState()
    .setLibrarySnapshot(
      replayOnArticles([...page.library, ...queued], fillJournal),
      page.folders,
      page.total,
      page.nextCursor == null,
      replayOnCollections(page.collections ?? [], fillJournal),
    );
  if (page.nextCursor == null) libraryFilled();
}

function appendPage(page: LibraryPage) {
  useLibraryStore
    .getState()
    .appendLibraryItems(
      replayOnArticles(page.library, fillJournal, { additions: false }),
      page.nextCursor == null,
    );
  if (page.nextCursor == null) libraryFilled();
}

/** Everything the server had when the boot began is loaded. */
function libraryFilled() {
  journals.delete(fillJournal);
  fillJournal = [];
  void loadMissingArticles();
}

function startFill() {
  journals.delete(fillJournal);
  fillJournal = openJournal();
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
/** Own changes since the current read of the library began (see `journals`). */
let fillJournal: LibraryOp[] = [];

/**
 * Load the signed-in user's library (one-time import from old localStorage
 * if the account is empty). Call it through `useLibraryBoot`, which runs it
 * once per user and caches the result: re-running would replace the store
 * and drop an item saved optimistically a moment before.
 *
 * Paged: the first page (100 newest) unblocks first paint, then the rest
 * streams in the background.
 */
export async function bootstrapLibraryFromServer(userId: string): Promise<void> {
  const seq = ++bootSeq;
  bootUser = userId;
  queue.start(userId);
  startShareSaveQueue(userId);
  startFill();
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
      libraryFilled();
      return;
    }
    legacyMigrated.set();
  }

  hydrateFirstPage(page);
  nextPageCursor = page.nextCursor;
  // Stream the rest without blocking first paint; failures surface via the
  // Load-more affordance (the cursor is preserved).
  if (page.nextCursor) void fillRemainingLibrary().catch(() => undefined);
}

/**
 * Re-read the library from the server after a bulk import wrote rows the
 * store has never seen. Like a boot, it replaces the loaded rows.
 */
export async function reloadLibraryFromServer(): Promise<void> {
  const seq = ++bootSeq;
  startFill();
  const page = await libraryApi.page({ userId: bootUser, limit: LIBRARY_BOOT_LIMIT });
  if (seq !== bootSeq) return;
  hydrateFirstPage(page);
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
      appendPage(page);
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
  appendPage(page);
  nextPageCursor = page.nextCursor;
  return page.nextCursor != null;
}

/** Articles looked for on their own and not found: deleted, so not asked for again. */
const notFoundIds = new Set<string>();

/**
 * A collection can name an article this tab never loaded (saved in another
 * tab since the boot). Fetch those, so it doesn't look as if it had vanished.
 */
async function loadMissingArticles(): Promise<void> {
  const { library, collections, libraryComplete } = useLibraryStore.getState();
  if (!libraryComplete) return;
  const seq = bootSeq;
  const loaded = new Set(library.map((row) => row.id));
  const missing = [...new Set(collections.flatMap((c) => c.articleIds))].filter(
    (id) => !loaded.has(id) && !notFoundIds.has(id),
  );
  for (const id of missing) {
    // Unreachable: leave it for the next look.
    const item = await libraryApi.items.get(id).catch(() => undefined);
    if (seq !== bootSeq) return;
    if (item === undefined) return;
    if (item === null) notFoundIds.add(id);
    else useLibraryStore.getState().appendLibraryItems([item], true);
  }
}

/** Show the server's collections, with changes it hasn't had yet on top. */
function showCollections(fromServer: Collection[], unsent: readonly LibraryOp[]) {
  useLibraryStore.getState().setCollections(replayOnCollections(fromServer, unsent));
  void loadMissingArticles();
}

/** A write's answer carries every collection, so other tabs' changes show up too. */
function adoptCollections(fromServer: Collection[], sent: LibraryOp) {
  const [head, ...unsent] = queue.ops();
  // Anything else at the head: the queue was emptied or taken over meanwhile.
  if (JSON.stringify(head) !== JSON.stringify(sent)) return;
  showCollections(fromServer, unsent);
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
  void refreshCollections().catch((e) => console.error("[collections]", e));
}

async function refreshCollections(): Promise<void> {
  const seq = bootSeq;
  const journal = openJournal();
  try {
    const { collections } = await collectionsApi.list();
    if (seq === bootSeq) showCollections(collections, journal);
  } finally {
    journals.delete(journal);
  }
}

export function syncCollection(op: CollectionOp) {
  sync("collection", op);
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
  const user = bootUser;
  const request = libraryApi.items.upsert(prepared, { fresh: true }).then((row) => {
    if (user === bootUser) adoptId(prepared.id, row.id);
    return row;
  });
  const direct: DirectSave = {
    item: prepared,
    saved: request.then(
      () => true,
      () => false,
    ),
    queued: false,
  };
  directSaves.set(prepared.id, direct);
  useLibraryStore.getState().upsertItem(prepared, { sync: false });
  let saved: LibraryItem;
  try {
    saved = await request;
  } catch (err) {
    if (!direct.queued) syncUpsertItem(prepared);
    throw err;
  } finally {
    if (!direct.queued && directSaves.get(prepared.id) === direct) directSaves.delete(prepared.id);
  }
  // Signed out meanwhile: it is saved, but not for this screen.
  if (user !== bootUser) return saved;
  useLibraryStore.getState().upsertItem(saved, { sync: false });
  return saved;
}

export function syncArchiveItem(id: string, archived: boolean) {
  sync("archive", { kind: "patch", id, patch: { archived } });
}

export function syncRemoveItem(id: string) {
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
  // A page still on its way was read before the wipe.
  bootSeq += 1;
  forgetSession();
  nextPageCursor = null;
  useLibraryStore.getState().resetLibrary(0, true);
}

export function clearLibraryLocal() {
  clearServiceWorkerUserCache();
  forgetOfflineUser();
  queue.stop();
  stopShareSaveQueue();
  nextPageCursor = undefined;
  bootSeq += 1;
  bootUser = null;
  forgetSession();
  useLibraryStore.getState().resetLibrary(null, false);
}

/** Drop what was only true of the library that was loaded. */
function forgetSession() {
  newIds.clear();
  directSaves.clear();
  neverMade.clear();
  notFoundIds.clear();
  journals.clear();
  fillJournal = [];
}
