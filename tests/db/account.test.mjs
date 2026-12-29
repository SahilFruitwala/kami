/** Deleting an account: everything of theirs goes, everyone else's stays, and a failed attempt can be retried. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { closeDb, skipWithoutDb } from "../support/db.mjs";
import { sharingFixtures } from "../support/sharing.mjs";

describe("deleteAccount", { skip: skipWithoutDb }, () => {
  let fx, deleteAccount, olive, bea;

  before(async () => {
    fx = await sharingFixtures();
    ({ deleteAccount } = await import("@/server/services/account"));
  });
  beforeEach(async () => {
    await fx.cleanup();
    olive = await fx.person("Olive", { sharing: true });
    bea = await fx.person("Bea", { sharing: true });
  });
  after(async () => {
    await fx?.cleanup();
    await closeDb();
  });

  /** Tables with a foreign key to the user, and how many rows each holds for this person. */
  async function rowsOf(userId) {
    const { rows: refs } = await fx.db.execute(sql`
      select c.conrelid::regclass::text as tbl, quote_ident(a.attname) as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = '"user"'::regclass`);
    const held = [];
    for (const { tbl, col } of refs) {
      const { rows } = await fx.db.execute(
        sql`select count(*)::int as n from ${sql.raw(tbl)} where ${sql.raw(col)} = ${userId}`,
      );
      if (rows[0].n) held.push(`${tbl}.${col}`);
    }
    return held;
  }
  const exists = async (userId) =>
    (await fx.db.select().from(fx.schema.user).where(eq(fx.schema.user.id, userId))).length > 0;
  const addFolder = (userId) =>
    fx.db.insert(fx.schema.folders).values({ id: randomUUID(), userId, name: "Mine" });

  it("removes the person's rows and sign-in, and nobody else's", async () => {
    await addFolder(olive);
    await addFolder(bea);
    await fx.shelf(olive, "movie", [bea]);
    const beas = await fx.shelf(bea, "movie", [olive]);
    assert.ok((await rowsOf(olive)).length >= 3);

    const clerk = [];
    await deleteAccount(olive, async (id) => clerk.push(id));

    assert.deepEqual(clerk, [olive]);
    assert.equal(await exists(olive), false);
    assert.deepEqual(await rowsOf(olive), []);
    assert.equal(await exists(bea), true);
    const kept = await fx.db.select().from(fx.schema.lists).where(eq(fx.schema.lists.ownerId, bea));
    assert.equal(kept.length, 1);
    assert.ok(beas);
    assert.ok((await rowsOf(bea)).includes("folders.user_id"));
  });

  it("reports a Clerk failure, and works when tried again", async () => {
    await assert.rejects(
      deleteAccount(olive, async () => {
        throw Object.assign(new Error("down"), { status: 500 });
      }),
      { status: 502 },
    );
    await deleteAccount(olive, async () => {});
    assert.equal(await exists(olive), false);
  });

  it("counts a sign-in that is already gone as deleted", async () => {
    await deleteAccount(olive, async () => {
      throw Object.assign(new Error("gone"), { status: 404 });
    });
    assert.equal(await exists(olive), false);
  });

  it("leaves no row behind when a late request recreates it", async () => {
    await deleteAccount(olive, async (id) => {
      await fx.db.execute(
        sql`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
            values (${id}, 'User', ${`${id}@example.test`}, true, now(), now())`,
      );
    });
    assert.equal(await exists(olive), false);
  });
});
