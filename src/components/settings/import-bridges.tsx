import { useRef, useState } from "react";
import { toast } from "sonner";
import { libraryApi } from "@/lib/api/library";
import { useImportMovies } from "@/hooks/use-shelf-queries.ts";
import { parseLetterboxdFile } from "@/lib/import/letterboxd.ts";
import { parseReadLaterFile } from "@/lib/import/read-later.ts";
import { runLinkImport, runMovieImport } from "@/lib/import/run.ts";
import {
  READ_LATER_LABELS,
  type ParsedLetterboxd,
  type ParsedReadLater,
} from "@/lib/import/types.ts";
import { reloadLibraryFromServer } from "@/lib/library-remote.ts";
import { toastError } from "@/lib/errors";
import { cn } from "@/lib/utils.ts";

const BUTTON =
  "rounded-lg bg-paper-warm px-4 py-2 font-sans text-xs font-medium text-ink hover:bg-line disabled:opacity-60";

/** What the dry run found, waiting on the reader's Confirm. */
type Pending =
  | {
      kind: "links";
      parsed: ParsedReadLater;
      fresh: number;
      present: number;
      invalid: number;
      warnings: string[];
    }
  | {
      kind: "movies";
      parsed: ParsedLetterboxd;
      fresh: number;
      present: number;
      unmatched: number;
    };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Read-later (Pocket, Instapaper, Matter, Omnivore) and Letterboxd imports:
 * pick a file → parse + dry run → inline summary → confirm → chunked commit.
 */
export function ImportBridges() {
  const readLaterRef = useRef<HTMLInputElement>(null);
  const letterboxdRef = useRef<HTMLInputElement>(null);
  const importMovies = useImportMovies();
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  async function previewReadLater(file: File) {
    setPending(null);
    setBusy("Reading file…");
    try {
      const parsed = parseReadLaterFile(file.name, new Uint8Array(await file.arrayBuffer()));
      if (parsed.links.length === 0) {
        toast.error(
          `No saved links found in that ${READ_LATER_LABELS[parsed.source]} export` +
            (parsed.invalid ? ` (${parsed.invalid} had no usable address).` : "."),
        );
        return;
      }
      setBusy("Checking your library…");
      const totals = await runLinkImport(parsed.links, {
        dryRun: true,
        send: (chunk, dryRun) => libraryApi.importLinks(chunk, { dryRun }),
      });
      setPending({
        kind: "links",
        parsed,
        fresh: totals.imported,
        present: totals.skipped + parsed.duplicates,
        invalid: parsed.invalid + totals.errors,
        warnings: totals.warnings,
      });
    } catch (err) {
      toastError(err, "Could not read that file.");
    } finally {
      setBusy(null);
    }
  }

  async function previewLetterboxd(file: File) {
    setPending(null);
    setBusy("Reading file…");
    try {
      const parsed = parseLetterboxdFile(file.name, new Uint8Array(await file.arrayBuffer()));
      if (parsed.movies.length === 0) {
        toast.error("No films found in that Letterboxd export.");
        return;
      }
      setBusy("Matching films on TMDB…");
      const totals = await runMovieImport(parsed.movies, {
        dryRun: true,
        send: (chunk, dryRun) => importMovies.mutateAsync({ movies: chunk, dryRun }),
        onProgress: (done, total) => setBusy(`Matching films on TMDB… ${done} / ${total}`),
      });
      setPending({
        kind: "movies",
        parsed,
        fresh: totals.imported,
        present: totals.skipped + parsed.duplicates,
        unmatched: totals.unmatched,
      });
    } catch (err) {
      toastError(err, "Could not read that file.");
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    const job = pending;
    if (!job) return;
    setPending(null);
    try {
      if (job.kind === "links") {
        const { source, links } = job.parsed;
        setBusy(`Imported 0 / ${links.length}…`);
        const totals = await runLinkImport(links, {
          dryRun: false,
          send: (chunk, dryRun) => libraryApi.importLinks(chunk, { dryRun }),
          onProgress: (done, total) => setBusy(`Imported ${done} / ${total}…`),
        });
        await reloadLibraryFromServer().catch(() => undefined);
        const already = totals.skipped + job.parsed.duplicates;
        const skipped = job.parsed.invalid + totals.errors;
        const notes = [
          already ? `${already} already saved` : "",
          skipped ? `${skipped} skipped` : "",
        ].filter(Boolean);
        toast.success(
          `Imported ${totals.imported} from ${READ_LATER_LABELS[source]}` +
            (notes.length ? ` (${notes.join(", ")})` : ""),
        );
        for (const warning of totals.warnings) toast.message(warning);
      } else {
        const { movies } = job.parsed;
        setBusy(`Imported 0 / ${movies.length}…`);
        const totals = await runMovieImport(movies, {
          dryRun: false,
          send: (chunk, dryRun) => importMovies.mutateAsync({ movies: chunk, dryRun }),
          onProgress: (done, total) => setBusy(`Imported ${done} / ${total}…`),
        });
        const already = totals.skipped + job.parsed.duplicates;
        const notes = [
          already ? `${already} already shelved` : "",
          totals.unmatched ? `${totals.unmatched} unmatched` : "",
        ].filter(Boolean);
        toast.success(
          `Imported ${totals.imported} from Letterboxd` +
            (notes.length ? ` (${notes.join(", ")})` : ""),
        );
      }
    } catch (err) {
      toastError(
        err,
        "The import stopped part-way. Anything already added is kept; run it again to finish.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => readLaterRef.current?.click()}
          className={BUTTON}
        >
          {busy && !pending ? busy : "Import read-later…"}
        </button>
        <input
          ref={readLaterRef}
          type="file"
          accept=".csv,.html,.htm,.json,.zip,text/csv,text/html,application/json,application/zip"
          className="hidden"
          aria-label="Import a Pocket, Instapaper, Matter or Omnivore export"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void previewReadLater(file);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => letterboxdRef.current?.click()}
          className={BUTTON}
        >
          Import Letterboxd…
        </button>
        <input
          ref={letterboxdRef}
          type="file"
          accept=".zip,.csv,application/zip,text/csv"
          className="hidden"
          aria-label="Import a Letterboxd export"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void previewLetterboxd(file);
            e.target.value = "";
          }}
        />
      </div>

      {busy ? (
        <p role="status" className="font-sans text-xs text-ink-muted">
          {busy}
        </p>
      ) : null}

      {pending ? (
        <div
          role="region"
          aria-label="Import summary"
          className={cn("rounded-lg border border-line bg-bg/60 p-4")}
        >
          <p className="font-sans text-sm font-semibold text-ink">
            {pending.kind === "links"
              ? `Ready to import from ${READ_LATER_LABELS[pending.parsed.source]}`
              : "Ready to import from Letterboxd"}
          </p>
          <p className="mt-1 font-body text-sm text-ink">
            {pending.fresh} new / {pending.present} already present
            {pending.kind === "links"
              ? ` / ${pending.invalid} skipped (invalid or private)`
              : ` / ${pending.unmatched} unmatched on TMDB (will not import)`}
          </p>
          <p className="mt-1 font-body text-xs text-ink-muted">
            {pending.kind === "links"
              ? "Links arrive as stubs: the page itself is fetched when you first open it. Paywalled or script-heavy pages stay stubs until opened or saved with the browser extension."
              : "Rated films land as watched with their rating, watched films as watched, watchlist films as to-watch. Films already on your shelf are left exactly as they are."}
          </p>
          {pending.kind === "links"
            ? pending.warnings.map((w) => (
                <p key={w} className="mt-1 font-body text-xs text-ink-muted">
                  {w}
                </p>
              ))
            : null}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={busy !== null || pending.fresh === 0}
              onClick={() => void confirm()}
              className="rounded-lg bg-ink px-4 py-2 font-sans text-xs font-semibold text-paper hover:brightness-110 disabled:opacity-60"
            >
              {pending.fresh === 0
                ? "Nothing new to import"
                : `Import ${plural(pending.fresh, pending.kind === "links" ? "link" : "film", pending.kind === "links" ? "links" : "films")}`}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setPending(null)}
              className={BUTTON}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      <p className="font-body text-xs text-ink-muted">
        Pocket: the CSV (or older ril_export.html) from its Export page; Pocket has shut down, so
        use the file you saved while it was open. Instapaper: Settings → Export → Download .csv.
        Matter: Settings → Export, then pick the zip (or _matter_history.csv). Omnivore: the export
        zip or a metadata_*.json. Letterboxd: Settings → Data → Export your data, then pick the zip
        (ratings, watched and watchlist). Imported links keep their tags, folders and save dates;
        Matter zips bring offline text and highlights. Private Instapaper saves have no address and
        are skipped, and Letterboxd titles TMDB can&apos;t place are reported, not imported.
      </p>
    </>
  );
}
