import { normalizeTitle } from "../normalize-title.ts";
import { compact, parseTimestamp, readTable } from "./common.ts";
import type { CsvTable } from "./common.ts";
import type { ImportMovie, ParsedLetterboxd } from "./types.ts";
import { baseName, isZip, unzipText } from "./zip.ts";

type Kind = "ratings" | "watched" | "watchlist";
/** Richer wins when one film shows up in several files. */
const RANK: Record<Kind, number> = { ratings: 3, watched: 2, watchlist: 1 };

export type LetterboxdFiles = Partial<Record<Kind, string>>;

/** `3.5` → 3.5; Letterboxd rates 0.5–5 in half stars. */
function halfStars(value: string | undefined): number | undefined {
  const n = Math.round(Number.parseFloat(value ?? "") * 2) / 2;
  return n >= 0.5 && n <= 5 ? n : undefined;
}

function isoDay(value: string | undefined): string | undefined {
  const ms = parseTimestamp(value);
  return ms === undefined ? undefined : new Date(ms).toISOString().slice(0, 10);
}

function rowsOf(table: CsvTable, kind: Kind): { movie: ImportMovie; rank: number }[] {
  if (!table.header.includes("name"))
    throw new Error("That doesn't look like a Letterboxd export.");
  const out: { movie: ImportMovie; rank: number }[] = [];
  for (const row of table.rows) {
    const title = table.get(row, "name");
    if (!title) continue;
    const year = Number.parseInt(table.get(row, "year") ?? "", 10);
    const rating = kind === "ratings" ? halfStars(table.get(row, "rating")) : undefined;
    out.push({
      movie: compact({
        title,
        year: Number.isFinite(year) && year > 0 ? year : undefined,
        rating,
        status: kind === "watchlist" ? ("to_try" as const) : ("done" as const),
        letterboxdUri: table.get(row, "letterboxd uri"),
        date: isoDay(table.get(row, "date")),
      }),
      // A rated row outranks a plain "watched" row, which outranks the watchlist.
      rank: RANK[kind] + (rating ? 0.5 : 0),
    });
  }
  return out;
}

/** The export's CSVs (`ratings`, `watched`, `watchlist`) merged into one list of films. */
export function parseLetterboxd(files: LetterboxdFiles): ParsedLetterboxd {
  const best = new Map<string, { movie: ImportMovie; rank: number }>();
  let duplicates = 0;
  for (const kind of ["ratings", "watched", "watchlist"] as const) {
    const csv = files[kind];
    if (csv === undefined) continue;
    for (const cand of rowsOf(readTable(csv), kind)) {
      const key = `${normalizeTitle(cand.movie.title)}|${cand.movie.year ?? ""}`;
      const prior = best.get(key);
      if (!prior) {
        best.set(key, cand);
        continue;
      }
      duplicates += 1;
      if (cand.rank > prior.rank) {
        // Keep what the richer row lacks (date, link) from the one it replaces.
        best.set(key, { rank: cand.rank, movie: { ...prior.movie, ...cand.movie } });
      }
    }
  }
  return { movies: [...best.values()].map((b) => b.movie), duplicates };
}

function kindOf(name: string): Kind | null {
  const base = baseName(name).toLowerCase();
  if (base === "ratings.csv") return "ratings";
  if (base === "watched.csv") return "watched";
  if (base === "watchlist.csv") return "watchlist";
  return null;
}

/** A Letterboxd export zip, or one of its CSVs on its own (told apart by header, then file name). */
export function parseLetterboxdFile(name: string, bytes: Uint8Array): ParsedLetterboxd {
  let files: LetterboxdFiles;
  if (isZip(name, bytes)) {
    const found = unzipText(bytes, (path) => kindOf(path) !== null);
    files = {};
    for (const [path, text] of found) {
      const kind = kindOf(path)!;
      // A nested copy (e.g. under deleted/) never overrides the top-level one.
      if (files[kind] === undefined || path.split("/").length === 1) files[kind] = text;
    }
    if (Object.keys(files).length === 0) {
      throw new Error("No ratings.csv, watched.csv or watchlist.csv found in that zip.");
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    const header = readTable(text).header;
    const lower = name.toLowerCase();
    const kind: Kind = header.includes("rating")
      ? "ratings"
      : lower.includes("watchlist")
        ? "watchlist"
        : "watched";
    files = { [kind]: text };
  }
  return parseLetterboxd(files);
}
