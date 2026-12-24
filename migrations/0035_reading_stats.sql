-- "This week" on Home (#123): when an article was archived, and how far along a
-- book was before each recent change. Requires 0002 (articles) and the books table.
--
-- Only adds nullable columns, so code from before this migration keeps working,
-- and it is safe to run twice. Nothing is filled in: when something was archived
-- before this is unknown, and stays that way.

-- When the article was archived. Null when it isn't, or the date is unknown.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- Where the reader was before each progress change of the last few days, oldest
-- first: [{"at": epoch ms, "page": int | null, "percent": int}]. Null until the
-- first change. A date alone couldn't tell reading from a corrected typo.
ALTER TABLE books ADD COLUMN IF NOT EXISTS progress_log jsonb;
