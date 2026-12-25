import { createFileRoute } from "@tanstack/react-router";
import { runInBackground } from "@/server/background";

/** At most one database wake-up a minute from each server instance. */
const DB_WAKE_EVERY_MS = 60_000;
let dbWokenAt = 0;

/** Clerk's hint that this browser has a session. Anyone can set it: a hint, never proof. */
function looksSignedIn(cookies: string): boolean {
  return /(?:^|;\s*)__client_uat[^=;]*=[1-9]/.test(cookies);
}

/**
 * Pages come from the CDN, so nothing else starts a sleeping server before the
 * first real request does. A page calls this while Clerk is still loading, and
 * the library request that follows finds the server (and database) awake.
 * Says nothing, reads nothing and needs no session.
 */
export const Route = createFileRoute("/api/warm")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const now = Date.now();
        if (
          looksSignedIn(request.headers.get("cookie") ?? "") &&
          now - dbWokenAt > DB_WAKE_EVERY_MS
        ) {
          dbWokenAt = now;
          runInBackground("warm", async () => {
            const [{ getDb }, { sql }] = await Promise.all([
              import("@/lib/db.server"),
              import("drizzle-orm"),
            ]);
            await (await getDb()).execute(sql`select 1`);
          });
        }
        return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
      },
    },
  },
});
