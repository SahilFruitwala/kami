import { sql, type SQL } from "drizzle-orm";
import { books } from "@/lib/schema";

/** A week, plus room for a reader whose timezone changes during it. */
const KEEP_MS = 9 * 24 * 60 * 60_000;

/**
 * `books.progress_log` with the current position added, for the same UPDATE that
 * changes it: there, columns still hold their old values, so the position kept
 * is the one being left. Older marks are dropped, and so is anything that isn't
 * a dated mark, so a damaged log never stops a save. See `movedForward`.
 */
export function progressLogged(now = Date.now()) {
  return sql`(
    select coalesce(jsonb_agg(m order by n), '[]'::jsonb)
    from jsonb_array_elements(
      case when jsonb_typeof(${books.progressLog}) = 'array' then ${books.progressLog} else '[]'::jsonb end
    ) with ordinality as t(m, n)
    where case when jsonb_typeof(m->'at') = 'number'
      then (m->>'at')::numeric between ${now - KEEP_MS}::bigint and ${now}::bigint
      else false end
  ) || jsonb_build_object(
    'at', ${now}::bigint, 'page', ${books.currentPage}, 'percent', ${books.progressPercent},
    'total', ${books.pageCount}
  )`;
}

/**
 * The log for an UPDATE that sets the page count: the same page then means
 * another place, or is cut down to fit, so the old position is kept with the
 * count it belonged to. Left as it is when the count stays or no page is saved.
 */
export function progressLoggedForPageCount(pageCount: number | null): SQL {
  return sql`case
    when ${books.currentPage} is not null and ${books.pageCount} is distinct from ${pageCount}::int
    then ${progressLogged()} else ${books.progressLog} end`;
}
