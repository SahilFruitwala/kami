import { useEffect, useId, useMemo, useRef } from "react";
import { Link2, LoaderCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { MAX_BULK_URLS, type useBulkSave } from "@/hooks/use-bulk-save.ts";
import { retryable, summarize, type BulkOutcome } from "@/lib/bulk-save.ts";
import {
  setBulkFolder,
  setBulkTags,
  useBulkSaveStore,
  watchBulkSave,
} from "@/lib/bulk-save-store.ts";
import { cleanTags } from "@/lib/library-item.ts";
import { isHttpUrl } from "@/lib/safe-url.ts";
import { useLibraryStore } from "@/lib/store.ts";
import { cn } from "@/lib/utils.ts";

type BulkSave = ReturnType<typeof useBulkSave>;

const FIELD =
  "h-11 w-full min-w-0 rounded-md border border-line bg-surface px-3 text-base text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink/20 sm:h-9 sm:text-sm";
const MAX_SUGGESTED = 8;

/** Folder and tags to save with. Folders are picked here, and made in the library. */
export function SaveTargetFields({
  folderId,
  tagText,
  onFolder,
  onTags,
}: {
  folderId: string | null;
  tagText: string;
  onFolder: (id: string | null) => void;
  onTags: (text: string) => void;
}) {
  const id = useId();
  const folders = useLibraryStore((s) => s.folders);
  const library = useLibraryStore((s) => s.library);
  const suggested = useMemo(() => {
    const uses = new Map<string, number>();
    for (const item of library) {
      for (const tag of item.tags) uses.set(tag, (uses.get(tag) ?? 0) + 1);
    }
    return [...uses]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SUGGESTED)
      .map(([tag]) => tag);
  }, [library]);
  const chosen = cleanTags(tagText.split(","));
  const has = (tag: string) => chosen.some((t) => t.toLowerCase() === tag.toLowerCase());
  // A folder deleted meanwhile must not stay chosen unseen.
  const known = folders.some((f) => f.id === folderId) ? folderId : null;
  useEffect(() => {
    if (folderId && !known) onFolder(null);
  }, [folderId, known, onFolder]);

  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-1">
        <label htmlFor={`${id}-folder`} className="kami-label block">
          Folder
        </label>
        <select
          id={`${id}-folder`}
          className={FIELD}
          value={known ?? ""}
          onChange={(e) => onFolder(e.target.value || null)}
        >
          <option value="">No folder</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-0 space-y-1">
        <label htmlFor={`${id}-tags`} className="kami-label block">
          Tags
        </label>
        <Input
          id={`${id}-tags`}
          className={FIELD}
          value={tagText}
          onChange={(e) => onTags(e.target.value)}
          placeholder="Separate with commas"
          autoCapitalize="off"
          autoComplete="off"
          name="save-tags"
        />
      </div>
      {suggested.length > 0 ? (
        <div role="group" aria-label="Your tags" className="flex flex-wrap gap-1.5 sm:col-span-2">
          {suggested.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-pressed={has(tag)}
              className="g-chip pl-3!"
              onClick={() =>
                onTags(
                  (has(tag)
                    ? chosen.filter((t) => t.toLowerCase() !== tag.toLowerCase())
                    : [...chosen, tag]
                  ).join(", "),
                )
              }
            >
              {tag}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The same fields, for the app-wide bulk save. */
export function BulkTargetFields() {
  const folderId = useBulkSaveStore((s) => s.folderId);
  const tagText = useBulkSaveStore((s) => s.tagText);
  return (
    <SaveTargetFields
      folderId={folderId}
      tagText={tagText}
      onFolder={setBulkFolder}
      onTags={setBulkTags}
    />
  );
}

export function SaveLinksButton({
  count,
  busy,
  progress,
  onSave,
}: {
  count: number;
  busy: boolean;
  progress: BulkSave["progress"];
  onSave: () => void;
}) {
  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <>
      <Button type="button" className="w-full" disabled={busy || count === 0} onClick={onSave}>
        {busy ? (
          <>
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            Saving {progress.done}/{progress.total} {progress.total === 1 ? "link" : "links"}…
          </>
        ) : (
          <>
            <Link2 className="size-4" aria-hidden="true" />
            Save {count > 0 ? count : ""} {count === 1 ? "link" : "links"}
          </>
        )}
      </Button>
      {busy ? (
        <div role="status" aria-live="polite">
          <div
            className="h-1 overflow-hidden rounded-full bg-paper-warm"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
            aria-label="Bulk save progress"
          >
            <div
              className="h-full rounded-full bg-hanko transition-[width]"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-1.5 font-sans text-xs text-ink-muted tabular-nums">
            Reading the pages… {progress.done}/{progress.total}. You can close this; saving goes on.
          </p>
        </div>
      ) : null}
    </>
  );
}

/** Textarea, detected-link list and Save button, shared by the dialog and the Add palette. */
export function BulkSaveForm({ bulk, autoFocus }: { bulk: BulkSave; autoFocus?: boolean }) {
  useEffect(() => watchBulkSave(), []);
  if (bulk.outcomes) return <BulkResults bulk={bulk} outcomes={bulk.outcomes} />;
  const { urls, leftOut, busy } = bulk;
  return (
    <div className="min-w-0 space-y-3">
      <textarea
        aria-label="Links to save"
        className="min-h-36 w-full max-w-full rounded-md border border-line bg-surface px-3.5 py-2.5 font-mono text-base leading-relaxed break-all text-ink outline-none placeholder:font-sans placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-ink/20 sm:text-[13px]"
        placeholder={"https://example.com/essay\nhttps://x.com/user/status/123…"}
        value={bulk.draft}
        onChange={(e) => bulk.setDraft(e.target.value)}
        name="bulk-links"
        autoFocus={autoFocus}
        disabled={busy}
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
      />
      <p className="font-sans text-xs text-ink-muted" role="status" aria-live="polite">
        {urls.length === 0 ? (
          "No links detected yet."
        ) : (
          <>
            {urls.length} {urls.length === 1 ? "link" : "links"} ready
            {leftOut > 0 ? `. ${leftOut} more left out: ${MAX_BULK_URLS} is the most at once.` : ""}
          </>
        )}
      </p>
      {urls.length > 0 ? (
        <>
          <ul
            className="max-h-28 min-w-0 space-y-1 overflow-x-hidden overflow-y-auto rounded-md bg-bg/60 p-2"
            aria-label="Detected links"
          >
            {urls.slice(0, 8).map((u) => (
              <li
                key={u}
                title={u}
                className="block w-full min-w-0 truncate font-mono text-[11px] text-ink-muted"
              >
                {u}
              </li>
            ))}
            {urls.length > 8 ? (
              <li className="font-sans text-[11px] text-ink-muted">…and {urls.length - 8} more</li>
            ) : null}
          </ul>
          <BulkTargetFields />
        </>
      ) : null}
      <SaveLinksButton
        count={urls.length}
        busy={busy}
        progress={bulk.progress}
        onSave={() => void bulk.saveAll()}
      />
    </div>
  );
}

const GROUPS: { status: BulkOutcome["status"]; title: string; hint?: string }[] = [
  { status: "failed", title: "Not saved" },
  {
    status: "unread",
    title: "Saved without text",
    hint: "KAMI tries again when you open them. For a page you have to sign in to, use the KAMI button or bookmarklet on the page itself.",
  },
  {
    status: "already",
    title: "Already in your library",
    hint: "Left as they were, with their own folder and tags.",
  },
];

/** What happened to each link, with the failed ones ready to send again. */
export function BulkResults({
  bulk,
  outcomes,
}: {
  bulk: Pick<BulkSave, "retryFailed" | "dismiss">;
  outcomes: BulkOutcome[];
}) {
  const heading = useRef<HTMLParagraphElement>(null);
  // The button that was pressed is gone, so take the reader to the answer.
  useEffect(() => heading.current?.focus(), []);
  const again = retryable(outcomes).length;
  return (
    <div className="min-w-0 space-y-4">
      <p
        ref={heading}
        tabIndex={-1}
        role="status"
        className="font-sans text-sm font-medium text-ink outline-none"
      >
        {summarize(outcomes)}
      </p>
      {GROUPS.map(({ status, title, hint }) => {
        const rows = outcomes.filter((o) => o.status === status);
        if (rows.length === 0) return null;
        return (
          <section key={status} aria-label={title} className="min-w-0 space-y-1.5">
            <h3 className="kami-label">
              {title} ({rows.length})
            </h3>
            {hint ? <p className="font-sans text-xs text-ink-muted">{hint}</p> : null}
            <ul
              className={cn(
                "min-w-0 divide-y divide-line rounded-md bg-bg/60 px-3",
                // Retry comes right below, and must not be fifty rows away.
                status === "failed" &&
                  "max-h-[20dvh] overflow-y-auto overscroll-contain sm:max-h-[38dvh]",
              )}
            >
              {rows.map((row) => (
                <li key={row.url} className="min-w-0 py-2 font-sans text-sm">
                  <OutcomeLink row={row} />
                  {row.reason ? (
                    <p className={status === "failed" ? "text-danger" : "text-ink-muted"}>
                      {row.reason}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
            {status === "failed" && again > 0 ? (
              <div className="min-w-0 space-y-3 pt-2">
                <BulkTargetFields />
                <Button type="button" className="w-full" onClick={() => void bulk.retryFailed()}>
                  <RotateCcw className="size-4" aria-hidden="true" />
                  Retry failed ({again})
                </Button>
              </div>
            ) : null}
          </section>
        );
      })}
      <Button
        type="button"
        variant={again > 0 ? "outline" : "default"}
        className="w-full"
        onClick={bulk.dismiss}
      >
        Done
      </Button>
    </div>
  );
}

function OutcomeLink({ row }: { row: BulkOutcome }) {
  const label = row.title || row.url.replace(/^https?:\/\/(www\.)?/, "");
  const className = "block w-full min-w-0 truncate text-ink";
  if (!isHttpUrl(row.url)) return <span className={className}>{label}</span>;
  return (
    <a
      href={row.url}
      title={row.url}
      target="_blank"
      rel="noreferrer noopener"
      className={`${className} rounded-sm underline decoration-line underline-offset-2 hover:decoration-ink focus-visible:ring-2 focus-visible:ring-ink/30 focus-visible:outline-none`}
    >
      {label}
    </a>
  );
}

export function BulkSaveDialog({ bulk }: { bulk: BulkSave }) {
  return (
    <Dialog open={bulk.open} onOpenChange={bulk.setOpen}>
      <DialogContent className="w-full overflow-x-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Bulk save links</DialogTitle>
          <DialogDescription className="break-words">
            {bulk.outcomes
              ? "Here is what happened to your links."
              : `Paste up to ${MAX_BULK_URLS} links, one per line or separated by commas or spaces.`}
          </DialogDescription>
        </DialogHeader>
        <BulkSaveForm bulk={bulk} />
      </DialogContent>
    </Dialog>
  );
}
