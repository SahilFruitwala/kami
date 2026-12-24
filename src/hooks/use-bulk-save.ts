import { useMemo, useState } from "react";
import { toast } from "sonner";
import { allSaved, summarize, type BulkLink, type BulkOutcome } from "@/lib/bulk-save.ts";
import {
  OPEN_BULK_EVENT,
  dismissBulkResults,
  isBulkSaveWatched,
  retryBulkSave,
  setBulkDraft,
  startBulkSave,
  useBulkSaveStore,
} from "@/lib/bulk-save-store.ts";
import { parseBulkUrls } from "@/lib/session-article.ts";

export const MAX_BULK_URLS = 50;

/** One screen's view of the app-wide bulk save (see `bulk-save-store.ts`). */
export function useBulkSave(onAllSaved?: () => void) {
  const [open, setOpen] = useState(false);
  const { draft, busy, progress, outcomes } = useBulkSaveStore();

  const found = useMemo(() => parseBulkUrls(draft), [draft]);
  const urls = useMemo(() => found.slice(0, MAX_BULK_URLS), [found]);

  // Runs to the end even if this screen is closed meanwhile.
  async function finish(saving: Promise<BulkOutcome[] | null>) {
    const outcomes = await saving;
    if (!outcomes) return;
    if (allSaved(outcomes)) {
      toast.success(summarize(outcomes));
      setOpen(false);
      onAllSaved?.();
    } else if (!isBulkSaveWatched()) {
      toast.message(summarize(outcomes), {
        action: {
          label: "See links",
          onClick: () => window.dispatchEvent(new Event(OPEN_BULK_EVENT)),
        },
      });
    }
  }

  return {
    open,
    setOpen,
    draft,
    setDraft: setBulkDraft,
    busy,
    progress,
    outcomes,
    urls,
    leftOut: found.length - urls.length,
    save: (links: BulkLink[]) => finish(startBulkSave(links)),
    saveAll: () => finish(startBulkSave(urls.map((url) => ({ url })))),
    retryFailed: () => finish(retryBulkSave()),
    dismiss: () => {
      dismissBulkResults();
      setOpen(false);
    },
  };
}
