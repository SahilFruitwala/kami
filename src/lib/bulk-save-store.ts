import { create } from "zustand";
import { libraryApi } from "@/lib/api/library";
import {
  allSaved,
  mergeOutcomes,
  retryable,
  runBulkSave,
  type BulkLink,
  type BulkOutcome,
} from "@/lib/bulk-save";
import { cleanTags } from "@/lib/library-item";
import { useLibraryStore } from "@/lib/store";

/**
 * One bulk save at a time, for the whole app. It lives outside the components
 * so closing the palette or changing page neither stops it nor loses what
 * happened to each link.
 */
type BulkSaveState = {
  draft: string;
  folderId: string | null;
  /** Comma-separated, as typed. */
  tagText: string;
  busy: boolean;
  progress: { done: number; total: number };
  /** What became of each link, until dismissed. Null before a save, or when all went well. */
  outcomes: BulkOutcome[] | null;
};

const EMPTY: BulkSaveState = {
  draft: "",
  folderId: null,
  tagText: "",
  busy: false,
  progress: { done: 0, total: 0 },
  outcomes: null,
};

export const useBulkSaveStore = create<BulkSaveState>()(() => EMPTY);
const { getState, setState } = useBulkSaveStore;

export const setBulkDraft = (draft: string) => setState({ draft });
export const setBulkFolder = (folderId: string | null) => setState({ folderId });
export const setBulkTags = (tagText: string) => setState({ tagText });

/** The run in progress; anything older is ignored (signed out, dismissed). */
let run = 0;

/** Forget everything, e.g. when another account signs in. */
export function clearBulkSave() {
  run += 1;
  setState(EMPTY);
}

/** Close the results. A save still running keeps going. */
export function dismissBulkResults() {
  if (!getState().busy) clearBulkSave();
}

/** Screens showing the save right now; without one, a toast says how it went. */
let watching = 0;
export const isBulkSaveWatched = () => watching > 0;
export function watchBulkSave(): () => void {
  watching += 1;
  return () => {
    watching -= 1;
  };
}

/** Fired from the toast; the palette opens on the results. */
export const OPEN_BULK_EVENT = "kami:open-bulk";

export const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/** What a save ended with; null when it never ran or no longer matters. */
type Finished = Promise<BulkOutcome[] | null>;

/** Save these links. */
export function startBulkSave(links: BulkLink[]): Finished {
  return save(links, []);
}

/** Send only the failed links again; what is already saved stays as it is. */
export function retryBulkSave(): Finished {
  const outcomes = getState().outcomes ?? [];
  return save(retryable(outcomes), outcomes);
}

async function save(links: BulkLink[], before: BulkOutcome[]): Finished {
  // Read and set in one go, so a double tap can't start a second run.
  if (getState().busy || links.length === 0) return null;
  const mine = (run += 1);
  const target = { folderId: getState().folderId, tags: cleanTags(getState().tagText.split(",")) };
  let outcomes = before;
  setState({ busy: true, progress: { done: 0, total: links.length }, outcomes: null });

  await runBulkSave(links, target, {
    send: libraryApi.bulkSave,
    isOffline,
    onChunk: (chunk, saved) => {
      if (run !== mine) return false;
      const store = useLibraryStore.getState();
      for (const item of saved) {
        store.upsertItem(item, { sync: false });
        // A server from before folders and tags ignored them.
        if (target.folderId && item.folderId !== target.folderId) {
          store.setItemFolder(item.id, target.folderId);
        }
        for (const tag of target.tags) if (!item.tags.includes(tag)) store.addTag(item.id, tag);
      }
      outcomes = mergeOutcomes(outcomes, chunk);
      setState((s) => ({
        progress: { ...s.progress, done: s.progress.done + chunk.length },
      }));
      return true;
    },
  });
  if (run !== mine) return null;

  loadUnseen(outcomes);
  if (allSaved(outcomes)) clearBulkSave();
  else setState({ busy: false, outcomes });
  return outcomes;
}

/**
 * An article can be in the library without this tab knowing: saved elsewhere,
 * or by a request whose answer got lost. Load it, so it shows up in the list.
 */
function loadUnseen(outcomes: BulkOutcome[]) {
  const { library, libraryComplete } = useLibraryStore.getState();
  if (!libraryComplete) return;
  const known = new Set(library.flatMap((i) => [i.url, i.canonicalUrl]));
  const unseen = outcomes.some((o) => {
    if (o.status !== "already") return false;
    try {
      return !known.has(new URL(o.url).href);
    } catch {
      return false;
    }
  });
  if (!unseen) return;
  void import("@/lib/library-remote")
    .then((m) => m.reloadLibraryFromServer())
    .catch((err) => console.error("[bulk-save] reload failed:", err));
}
