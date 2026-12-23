import { sql } from "drizzle-orm";
import { books } from "@/lib/schema";

/** A week, plus room for a reader whose timezone changes during it. */
const KEEP_MS = 9 * 24 * 60 * 60_000;

/**
 * `books.progress_log` with the current position added, for the same UPDATE that
 * changes it: there, columns still hold their old values, so the position kept
 * is the one being left. Older marks are dropped. See `movedForward`.
 */
export function progressLogged(now = Date.now()) {
  return sql`(
    select coalesce(jsonb_agg(m order by n), '[]'::jsonb)
    from jsonb_array_elements(coalesce(${books.progressLog}, '[]'::jsonb)) with ordinality as t(m, n)
    where (m->>'at')::bigint >= ${now - KEEP_MS}::bigint
  ) || jsonb_build_object(
    'at', ${now}::bigint, 'page', ${books.currentPage}, 'percent', ${books.progressPercent}
  )`;
}
