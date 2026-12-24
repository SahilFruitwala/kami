import { useEffect, useState } from "react";
import {
  BulkResults,
  BulkTargetFields,
  SaveLinksButton,
  SaveTargetFields,
} from "@/components/library/bulk-save.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { useBulkSave } from "@/hooks/use-bulk-save.ts";
import type { BookmarkletPayload } from "@/lib/bookmarklet.ts";
import type { BulkTarget } from "@/lib/bulk-save.ts";
import { watchBulkSave } from "@/lib/bulk-save-store.ts";
import { MAX_HANDOFF_LINKS, type LinksPayload } from "@/lib/capture-handoff.ts";
import { cleanTags } from "@/lib/library-item.ts";

/** "example.com/some/page", for showing. */
const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** "Save with folder or tags…" in the extension: one captured page, not saved yet. */
export function SavePageDialog({
  page,
  onSave,
  onCancel,
}: {
  page: BookmarkletPayload;
  onSave: (target: BulkTarget) => void;
  onCancel: () => void;
}) {
  const [folderId, setFolderId] = useState<string | null>(null);
  const [tagText, setTagText] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="w-full overflow-x-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Save this page</DialogTitle>
          <DialogDescription>Nothing is saved until you press Save.</DialogDescription>
        </DialogHeader>
        <form
          className="min-w-0 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ folderId, tags: cleanTags(tagText.split(",")) });
          }}
        >
          <div className="min-w-0 rounded-md bg-bg/60 px-3 py-2">
            <p className="line-clamp-2 text-base text-ink">{page.title || "Untitled"}</p>
            <p className="truncate text-xs text-ink-muted" title={page.url}>
              {shortUrl(page.url)}
            </p>
          </div>
          <SaveTargetFields
            folderId={folderId}
            tagText={tagText}
            onFolder={setFolderId}
            onTags={setTagText}
          />
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button type="submit" className="sm:flex-1">
              Save
            </Button>
            <Button type="button" variant="outline" className="sm:flex-1" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Which tabs are not in the list, and why. */
function leftOutNotes({ leftOut, tooLong, withLogin }: LinksPayload): string[] {
  const tabs = (n: number, more = "") =>
    `${n} ${more}${n === 1 ? "tab was" : "tabs were"} left out`;
  return [
    leftOut > 0
      ? `${tabs(leftOut, "more ")}: ${MAX_HANDOFF_LINKS} is the most at once. Close some of these and try again for the rest.`
      : "",
    tooLong > 0 ? `${tabs(tooLong)}: the address is too long to save.` : "",
    withLogin > 0 ? `${tabs(withLogin)}: the address contains a user name or password.` : "",
  ].filter(Boolean);
}

/** "Save all open tabs…" in the extension: pick which ones, then save them together. */
export function TabsReviewDialog({
  payload,
  onClose,
}: {
  payload: LinksPayload;
  onClose: () => void;
}) {
  const bulk = useBulkSave(onClose);
  useEffect(() => watchBulkSave(), []);
  const { links } = payload;
  const missing = leftOutNotes(payload);
  const [picked, setPicked] = useState(() => new Set(links.map((l) => l.url)));
  const chosen = links.filter((l) => picked.has(l.url));

  function toggle(url: string) {
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(url)) next.add(url);
      return next;
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-full overflow-x-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Save open tabs</DialogTitle>
          <DialogDescription>
            {bulk.outcomes
              ? "Here is what happened to your tabs."
              : "Untick the ones you don't want. Nothing is saved until you press Save."}
          </DialogDescription>
        </DialogHeader>
        {bulk.outcomes ? (
          <BulkResults
            outcomes={bulk.outcomes}
            bulk={{
              retryFailed: bulk.retryFailed,
              dismiss: () => {
                bulk.dismiss();
                onClose();
              },
            }}
          />
        ) : (
          <div className="min-w-0 space-y-4">
            {missing.length > 0 ? (
              <div className="space-y-1 rounded-md bg-paper-warm px-3 py-2 text-sm text-ink">
                {missing.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </div>
            ) : null}
            <fieldset className="min-w-0" disabled={bulk.busy}>
              <legend className="sr-only">Tabs to save</legend>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-ink-muted" role="status" aria-live="polite">
                  {chosen.length} of {links.length} chosen
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setPicked(
                      chosen.length === links.length ? new Set() : new Set(links.map((l) => l.url)),
                    )
                  }
                >
                  {chosen.length === links.length ? "Untick all" : "Tick all"}
                </Button>
              </div>
              <ul className="max-h-[38dvh] min-w-0 divide-y divide-line overflow-x-hidden overflow-y-auto overscroll-contain rounded-md bg-bg/60">
                {links.map((link) => (
                  <li key={link.url} className="min-w-0">
                    <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-paper-warm">
                      <input
                        type="checkbox"
                        checked={picked.has(link.url)}
                        onChange={() => toggle(link.url)}
                        className="size-4 shrink-0 accent-ink focus-visible:ring-2 focus-visible:ring-ink/40"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-ink">
                          {link.title || shortUrl(link.url)}
                        </span>
                        <span className="block truncate text-xs text-ink-muted" title={link.url}>
                          {shortUrl(link.url)}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
            <BulkTargetFields />
            <p className="text-xs text-ink-muted">
              KAMI opens each link itself, without your sign-ins. A page behind a login may be saved
              as its sign-in page, or without text: for those, use the KAMI button on the page.
            </p>
            <SaveLinksButton
              count={chosen.length}
              busy={bulk.busy}
              progress={bulk.progress}
              onSave={() => void bulk.save(chosen)}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
