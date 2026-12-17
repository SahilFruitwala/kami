import { ApiError } from "@/lib/api/client";
import { libraryApi } from "@/lib/api/library";
import type { SaveUrlResult } from "@/lib/api/types";
import { useLibraryStore } from "@/lib/store";
import { createSyncQueue } from "@/lib/sync-queue";

export type ShareSaveOp = { kind: "saveUrl"; url: string };

type Deps = {
  saveUrl: (url: string) => Promise<SaveUrlResult>;
  upsert: (item: Extract<SaveUrlResult, { ok: true }>["item"]) => void;
};

const defaultDeps: Deps = {
  saveUrl: (url) => libraryApi.saveUrl(url),
  upsert: (item) => useLibraryStore.getState().upsertItem(item, { sync: false }),
};

/** The server said no for this URL (extract refused, invalid): retrying cannot help. */
class ShareSaveRefused extends Error {
  readonly refused = true;
}

/** Save a queued URL; throws when it should be retried or dropped (see `isShareSavePermanent`). */
export async function runShareSave(op: ShareSaveOp, deps: Deps = defaultDeps): Promise<void> {
  const result = await deps.saveUrl(op.url);
  if (!result.ok) throw new ShareSaveRefused(result.error);
  deps.upsert(result.item);
}

/** Refusals and non-transient 4xx are dropped; network errors, 401/403/408/425/429 and 5xx retry. */
export function isShareSavePermanent(err: unknown): boolean {
  if (err instanceof ShareSaveRefused) return true;
  if (!(err instanceof ApiError)) return false;
  return err.status >= 400 && err.status < 500 && ![401, 403, 408, 425, 429].includes(err.status);
}

const queue = createSyncQueue<ShareSaveOp>("share-save", (op) => runShareSave(op), {
  isPermanent: isShareSavePermanent,
});

/** Queue a shared URL to save when the connection allows (offline share). */
export function queueSharedSave(url: string) {
  queue.sync(`Save ${url}`, { kind: "saveUrl", url });
}

export const startShareSaveQueue = queue.start;
export const stopShareSaveQueue = queue.stop;
