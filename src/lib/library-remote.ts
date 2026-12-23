import { ApiError } from "@/lib/api/client";
import { libraryApi, type LibraryItemPatch, type LibraryTagOp } from "@/lib/api/library";
import { LIBRARY_BOOT_LIMIT, type LibraryCursor, type LibrarySnapshot } from "@/lib/api/types";
import { forgetOfflineUser } from "@/lib/pwa/offline-library";
import { clearServiceWorkerUserCache } from "@/lib/pwa/service-worker";
import { getAppQueryClient, queryKeys } from "@/lib/query-client";
import { useLibraryStore } from "@/lib/store";
import { clampLibraryItem, type Folder, type LibraryItem } from "@/lib/library-item";
import { discardShareSaves, startShareSaveQueue, stopShareSaveQueue } from "@/lib/share-save-queue";
import { createSyncQueue, localOnceFlag } from "@/lib/sync-queue";

const LEGACY_KEY = "quarto-library";
const MIGRATED_FLAG = "quarto-library-migrated-v1";

/** Library writes as data, so the outbox can be saved and replayed after a reload. */
type LibraryOp =
  | { kind: "upsert"; item: LibraryItem }
  /** `at`: when the reader made the change, for one that is dated (archiving). */
  | { kind: "patch"; id: string; patch: LibraryItemPatch; at?: number }
  | { kind: "remove"; id: string }
  | { kind: "tags"; op: LibraryTagOp }
  | { kind: "folderAdd"; folder: Folder }
  | { kind: "folderRename"; id: string; name: string }
  | { kind: "folderRemove"; id: string };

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
  switch (op.kind) {
    case "upsert":
      return libraryApi.items.upsert(op.item);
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
const legacyMigrated = localOnceFlag(MIGRATED_FLAG);

function hydrateLibrary(snapshot: LibrarySnapshot) {
  useLibraryStore
    .getState()
    .setLibrarySnapshot(snapshot.library, snapshot.folders, snapshot.library.length, true);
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
 * Paged: the first page (100 newest) unblocks first paint, then the rest
 * streams in the background.
 */
export async function bootstrapLibraryFromServer(userId: string): Promise<void> {
  const seq = ++bootSeq;
  bootUser = userId;
  queue.start(userId);
  startShareSaveQueue(userId);
  const page = await libraryApi.page({ userId: bootUser, limit: LIBRARY_BOOT_LIMIT });
  if (seq !== bootSeq) return;

  if ((page.total ?? 0) === 0 && page.folders.length === 0 && !legacyMigrated.isSet()) {
    const legacy = readLegacySnapshot();
    if (legacy && (legacy.library.length > 0 || legacy.folders.length > 0)) {
      const snapshot = await libraryApi.import(legacy);
      legacyMigrated.set();
      if (seq !== bootSeq) return;
      hydrateLibrary(snapshot);
      nextPageCursor = null;
      return;
    }
    legacyMigrated.set();
  }

  const complete = page.nextCursor == null;
  useLibraryStore.getState().setLibrarySnapshot(page.library, page.folders, page.total, complete);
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
  const page = await libraryApi.page({ userId: bootUser, limit: LIBRARY_BOOT_LIMIT });
  if (seq !== bootSeq) return;
  useLibraryStore
    .getState()
    .setLibrarySnapshot(page.library, page.folders, page.total, page.nextCursor == null);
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
      useLibraryStore.getState().appendLibraryItems(page.library, page.nextCursor == null);
      nextPageCursor = page.nextCursor;
    }
  })();
  try {
    await fillInflight;
  } catch (err) {
    console.error("[library] background fill failed:", err);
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
  useLibraryStore.getState().appendLibraryItems(page.library, page.nextCursor == null);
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
  try {
    saved = await libraryApi.items.upsert(prepared, { fresh: true });
  } catch (err) {
    syncUpsertItem(prepared);
    throw err;
  }
  const live = useLibraryStore.getState();
  live.upsertItem(saved, { sync: false });
  if (saved.id !== prepared.id) {
    useLibraryStore.setState((s) => ({
      library: s.library.filter((row) => row.id !== prepared.id),
    }));
  }
  return saved;
}

export function syncArchiveItem(id: string, archived: boolean, at = Date.now()) {
  sync("archive", { kind: "patch", id, patch: { archived }, ...(archived ? { at } : {}) });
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
  nextPageCursor = null;
  useLibraryStore.setState({
    library: [],
    folders: [],
    libraryTotal: 0,
    libraryComplete: true,
  });
}

export function clearLibraryLocal() {
  clearServiceWorkerUserCache();
  forgetOfflineUser();
  queue.stop();
  stopShareSaveQueue();
  nextPageCursor = undefined;
  bootSeq += 1;
  bootUser = null;
  useLibraryStore.setState({
    library: [],
    folders: [],
    libraryTotal: null,
    libraryComplete: false,
  });
}
