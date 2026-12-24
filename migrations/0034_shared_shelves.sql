-- Shared shelves (#120): a shelf made to be shared with a few people, with one
-- membership per person and an activity feed. Requires 0003_shelves.sql.
--
-- Safe on existing data, safe to run twice, and code from before it keeps
-- working: it only adds columns and widens rules. If the code is ever rolled
-- back while shared shelves exist, the older code doesn't know `shared_at`: it
-- would show an owner's shared items on their own pages, and hide them from
-- everyone else. Nothing is lost, and rolling forward again puts it right.

-- `shared_at` is what makes a shelf shared. Codes and members the older app's
-- import brought over sit on shelves without it, and so give no access.
ALTER TABLE lists ADD COLUMN IF NOT EXISTS shared_at timestamptz;

-- A default shelf holds one person's own things, private notes included.
ALTER TABLE lists DROP CONSTRAINT IF EXISTS lists_shared_not_default;
ALTER TABLE lists ADD CONSTRAINT lists_shared_not_default
  CHECK (shared_at IS NULL OR NOT is_default);

-- One membership per person per shelf, so joining twice at once can't make two.
-- Removing repeats first loses nothing: a row says only that a person belongs
-- to a list and in what role, nothing points at its id, and the row kept is the
-- owner's if there is one, then the oldest. The lock (writes wait, reads don't)
-- stops a repeat slipping in between the delete and the index.
LOCK TABLE list_members IN SHARE ROW EXCLUSIVE MODE;
DELETE FROM list_members m
USING (
  SELECT id,
         row_number() OVER (
           PARTITION BY list_id, user_id
           ORDER BY (role = 'owner') DESC, created_at, id
         ) AS n
  FROM list_members
) ranked
WHERE m.id = ranked.id AND ranked.n > 1;
CREATE UNIQUE INDEX IF NOT EXISTS list_members_list_user_uidx
  ON list_members (list_id, user_id);

-- The feed: which item, what exactly ("S1E2", "35%"), and the new kinds of entry.
ALTER TABLE activity ADD COLUMN IF NOT EXISTS item_id text;
ALTER TABLE activity ADD COLUMN IF NOT EXISTS detail text;
ALTER TABLE activity DROP CONSTRAINT IF EXISTS activity_action_check;
ALTER TABLE activity ADD CONSTRAINT activity_action_check CHECK (action IN (
  'added', 'completed', 'abandoned', 'reverted', 'removed', 'joined',
  'created', 'started', 'progress', 'watched', 'unwatched', 'edited', 'left', 'member_removed'
));
CREATE INDEX IF NOT EXISTS activity_list_created_idx
  ON activity (list_id, created_at DESC, id DESC);

-- What someone added to a shared shelf stays when their account goes. Their own
-- shelves still go with them, through lists.owner_id. The old foreign keys are
-- found by definition, not name.
DO $$
DECLARE
  t text;
  c record;
BEGIN
  FOREACH t IN ARRAY ARRAY['restaurants', 'movies', 'tv_shows', 'books', 'places', 'wishlist_items']
  LOOP
    FOR c IN
      SELECT conname
      FROM pg_constraint
      WHERE contype = 'f'
        AND conrelid = t::regclass
        AND conkey = ARRAY[(
          SELECT attnum FROM pg_attribute WHERE attrelid = t::regclass AND attname = 'added_by'
        )]
    LOOP
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, c.conname);
    END LOOP;
    EXECUTE format('ALTER TABLE %I ALTER COLUMN added_by DROP NOT NULL', t);
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (added_by) REFERENCES "user"(id) ON DELETE SET NULL',
      t, t || '_added_by_fkey'
    );
  END LOOP;
END $$;
