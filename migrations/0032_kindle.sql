-- Send to Kindle: the Kindle email address each reader's articles are sent to.
-- Requires 0001_auth.sql.
CREATE TABLE IF NOT EXISTS kindle_settings (
  user_id text PRIMARY KEY NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  email text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
