#!/usr/bin/env node
/**
 * Turn shared shelves on or off for one user: whether they can make them, and
 * whether the ones they made are open to the people they invited. Off hides
 * those shelves from everyone else and stops their join codes; nothing is
 * deleted, and on brings it all back. People who are invited don't need it.
 *
 *   pnpm sharing:grant <email> on
 *   pnpm sharing:grant <email> off
 *
 * Loads `.env` / `.env.local` like the migrator; needs DATABASE_URL.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadDotenv } from "./load-dotenv.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDotenv(root);

const [email, rawOn] = process.argv.slice(2);
const on = rawOn === "on" ? true : rawOn === "off" ? false : null;

if (!email || on === null) {
  console.error("Usage: pnpm sharing:grant <email> on|off");
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error("[sharing:grant] DATABASE_URL is required.");
  process.exit(1);
}

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  const found = await client.query(
    'select id from "user" where lower(email) = lower($1) and deleted_at is null',
    [email.trim()],
  );
  if (!found.rows.length) {
    console.error(`[sharing:grant] No user with email ${email}.`);
    process.exitCode = 1;
  } else {
    const userId = found.rows[0].id;
    await client.query(
      `insert into user_feature_flags (user_id, sharing, ai, updated_at)
       values ($1, $2, false, now())
       on conflict (user_id) do update set sharing = excluded.sharing, updated_at = now()`,
      [userId, on],
    );
    console.log(`[sharing:grant] Shared shelves ${on ? "on" : "off"} for ${email}.`);
  }
} catch (err) {
  console.error("[sharing:grant] Failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await client.end();
}
