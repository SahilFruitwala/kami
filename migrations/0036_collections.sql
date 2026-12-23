-- Collections and Up Next (#124): named reading lists in an order the reader
-- chose. Requires 0002_library.sql.
--
-- Only adds tables, so code from before this migration keeps working (deleting
-- an article there still takes its places with it), and it is safe to run twice.

CREATE TABLE IF NOT EXISTS collections (
  id text PRIMARY KEY NOT NULL,
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  name text NOT NULL,
  is_up_next boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS collections_user_idx ON collections (user_id, created_at);

-- At most one Up Next per reader, whatever the code does.
CREATE UNIQUE INDEX IF NOT EXISTS collections_up_next_uidx ON collections (user_id) WHERE is_up_next;

-- `position` only orders the rows of one collection. Every write renumbers
-- them 1..n under a lock on the collection, so gaps (a deleted article) are
-- harmless. The unique rule is checked at commit, because a renumbering passes
-- through states where two rows share a number.
CREATE TABLE IF NOT EXISTS collection_items (
  collection_id text NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
  article_id text NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  position integer NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, article_id),
  CONSTRAINT collection_items_position_uq UNIQUE (collection_id, position)
    DEFERRABLE INITIALLY DEFERRED
);

-- Deleting an article looks its places up by article.
CREATE INDEX IF NOT EXISTS collection_items_article_idx ON collection_items (article_id);
