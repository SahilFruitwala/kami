/** Fixtures for DB tests of shared shelves: people, a shelf, and what each table holds. */
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { testUser } from "./db.mjs";

/** Series 990200 has two seasons of two episodes; anything else is unknown to TMDB. */
export const TMDB_SHOW = "990200";

/** Stand in for TMDB, and fail any other outbound request. */
export function stubTmdb() {
  const real = globalThis.fetch;
  process.env.TMDB_API_TOKEN = "test";
  globalThis.fetch = async (url) => {
    const { hostname, pathname } = new URL(url);
    if (hostname !== "api.themoviedb.org") return new Response(null, { status: 404 });
    const season = /\/season\/(\d+)$/.exec(pathname)?.[1];
    if (season) {
      return Response.json({
        episodes: [1, 2].map((n) => ({ season_number: Number(season), episode_number: n })),
      });
    }
    return Response.json({
      seasons: [1, 2].map((n) => ({ season_number: n, episode_count: 2 })),
    });
  };
  return () => {
    globalThis.fetch = real;
    delete process.env.TMDB_API_TOKEN;
  };
}

export async function sharingFixtures() {
  const schema = await import("@/lib/schema");
  const db = await (await import("@/lib/db.server")).getDb();
  const people = [];

  const fx = {
    db,
    schema,

    async person(name, { sharing = false } = {}) {
      const u = await testUser();
      people.push(u);
      await db.execute(sql`update "user" set name = ${name} where id = ${u.id}`);
      if (sharing) await fx.flag(u.id, true);
      return u.id;
    },
    flag: (userId, on) =>
      db
        .insert(schema.userFeatureFlags)
        .values({ userId, sharing: on })
        .onConflictDoUpdate({ target: schema.userFeatureFlags.userId, set: { sharing: on } }),
    deletePerson: (userId) => db.execute(sql`delete from "user" where id = ${userId}`),

    /**
     * A shared shelf written straight to the tables, so the permission tests
     * don't lean on the code that creates and joins shelves.
     */
    async shelf(ownerId, type, editorIds = [], values = {}) {
      const id = randomUUID();
      await db.execute(sql`
        insert into lists (id, name, type, owner_id, is_default, join_code, shared_at)
        values (${id}, ${values.name ?? "Movie night"}, ${type}, ${ownerId}, false,
                ${values.joinCode ?? null}, now())`);
      const members = [[ownerId, "owner"], ...editorIds.map((e) => [e, "editor"])];
      for (const [userId, role] of members) await fx.member(id, userId, role);
      return id;
    },
    member: (listId, userId, role = "editor") =>
      db.insert(schema.listMembers).values({ id: randomUUID(), listId, userId, role }),
    async memberId(listId, userId) {
      const { listMembers: m } = schema;
      const [row] = await db
        .select({ id: m.id })
        .from(m)
        .where(and(eq(m.listId, listId), eq(m.userId, userId)));
      return row?.id ?? null;
    },
    /** An item written straight to a shelf. */
    async item(listId, type, addedBy, title, values = {}) {
      const id = randomUUID();
      const table = {
        movie: schema.movies,
        tv: schema.tvShows,
        book: schema.books,
        wishlist: schema.wishlistItems,
        place: schema.places,
        restaurant: schema.restaurants,
      }[type];
      await db
        .insert(table)
        .values({ id, listId, title, normalizedTitle: title.toLowerCase(), addedBy, ...values });
      return id;
    },
    async code(listId) {
      const [row] = await db
        .select({ code: schema.lists.joinCode })
        .from(schema.lists)
        .where(eq(schema.lists.id, listId));
      return row?.code ?? null;
    },
    async actions(listId) {
      const rows = await db
        .select()
        .from(schema.activity)
        .where(eq(schema.activity.listId, listId))
        .orderBy(schema.activity.createdAt);
      return rows.map((r) => r.action);
    },
    async cleanup() {
      for (const p of people.splice(0)) await p.cleanup();
    },
  };
  return fx;
}

/** Assert `run` fails with an HTTP status, and return the error. */
export async function refused(status, run, label = "") {
  let result;
  try {
    result = await run();
  } catch (err) {
    if (err.status === status) return err;
    throw new Error(`${label}: expected ${status}, got ${err.status ?? ""} ${err.message}`, {
      cause: err,
    });
  }
  throw new Error(`${label}: expected ${status}, but it returned ${JSON.stringify(result)}`);
}
