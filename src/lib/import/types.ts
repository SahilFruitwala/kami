/** Shared shapes for the import bridges (read-later libraries + Letterboxd). */

export type ImportHighlight = {
  text: string;
  note?: string;
  /** Epoch ms. */
  createdAt?: number;
};

/** One link to add to the library; the body of `POST /api/library/import-links`. */
export type ImportLink = {
  url: string;
  title?: string;
  author?: string;
  tags?: string[];
  archived?: boolean;
  favorited?: boolean;
  /** Epoch ms. */
  savedAt?: number;
  /** Offline article HTML (Matter zips); sanitized again on the server. */
  contentHtml?: string;
  /** Library folder to file under (created when missing, within the folder cap). */
  folderName?: string;
  highlights?: ImportHighlight[];
};

export type ReadLaterSource = "pocket" | "instapaper" | "matter" | "omnivore";

export const READ_LATER_LABELS: Record<ReadLaterSource, string> = {
  pocket: "Pocket",
  instapaper: "Instapaper",
  matter: "Matter",
  omnivore: "Omnivore",
};

export type ParsedReadLater = {
  source: ReadLaterSource;
  /** Valid, de-duplicated links. */
  links: ImportLink[];
  /** Rows with no usable http(s) address (blank, malformed, `instapaper-private://`…). */
  invalid: number;
  /** Repeated URLs inside the file (the richest row is kept). */
  duplicates: number;
};

/** One film for `POST /api/shelves/movie/import`. */
export type ImportMovie = {
  title: string;
  year?: number;
  /** 0.5–5 in half stars. */
  rating?: number;
  status: "to_try" | "done";
  letterboxdUri?: string;
  /** ISO date the film was watched / rated. */
  date?: string;
};

export type ParsedLetterboxd = {
  movies: ImportMovie[];
  /** Repeated title+year across (or inside) the files. */
  duplicates: number;
};
