-- Series and movies can feed Compass habits and milestones, and a paused book
-- remembers since when. Requires 0031_entity_links.sql.
--
-- Only widens rules and adds columns, so code from before this migration keeps
-- working against it. Constraints are found by definition, not name, so an old
-- rule can't survive alongside the new one.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'c'
      AND (
        (conrelid = 'entity_links'::regclass
          AND pg_get_constraintdef(oid) LIKE '%source_type%')
        OR (conrelid = 'compass_log_contributions'::regclass
          AND pg_get_constraintdef(oid) LIKE '%unit%')
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
END $$;

ALTER TABLE entity_links ADD CONSTRAINT entity_links_source_type_check
  CHECK (source_type IN ('book', 'article', 'folder', 'tv', 'movie'));
ALTER TABLE compass_log_contributions ADD CONSTRAINT compass_log_contributions_unit_check
  CHECK (unit IN ('pages', 'percent', 'minutes', 'articles', 'episodes', 'movies'));

-- Which episodes ("2:5" = season 2, episode 5) or movie ("movie") a day's
-- amount is made of, so unticking one takes back exactly what it added.
-- Empty for books and folders, which only keep an amount.
ALTER TABLE compass_log_contributions
  ADD COLUMN IF NOT EXISTS items jsonb NOT NULL DEFAULT '[]'::jsonb;

-- When a book was paused. Null for a book paused before this column existed:
-- its date is unknown, and nothing guesses one.
ALTER TABLE books ADD COLUMN IF NOT EXISTS paused_at timestamptz;
