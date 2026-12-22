import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { compassFixtures } from "../support/compass.mjs";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

describe("when a book was paused", { skip: skipWithoutDb }, () => {
  let user;
  let fx;
  before(async () => {
    user = await testUser();
    fx = await compassFixtures(user.id);
  });
  after(async () => {
    await user?.cleanup();
    await closeDb();
  });
  const set = (id, status) => fx.shelves.setShelfItemStatus(user.id, { type: "book", id, status });
  const pausedAt = async (id) => {
    const { books } = fx.schema;
    const [row] = await fx.db.select().from(books).where(eq(books.id, id));
    return row.pausedAt;
  };

  it("is kept from the first pause and cleared when the book moves on", async () => {
    const id = await fx.item("book", "Middlemarch", { pages: "800" });
    assert.equal(await pausedAt(id), null);
    await set(id, "abandoned");
    const first = await pausedAt(id);
    assert.ok(Math.abs(Date.now() - first.getTime()) < 60_000);
    await set(id, "abandoned");
    assert.deepEqual(await pausedAt(id), first);

    for (const status of ["in_progress", "to_try", "done"]) {
      await set(id, "abandoned");
      assert.ok(await pausedAt(id));
      await set(id, status);
      assert.equal(await pausedAt(id), null, status);
    }
    await set(id, "abandoned");
    await fx.shelves.setBookProgress(user.id, id, { mode: "percent", percent: 40 });
    assert.equal(await pausedAt(id), null, "saving progress resumes it");
  });

  it("is never made up for a book paused before dates were kept", async () => {
    const id = await fx.item("book", "Ulysses");
    const { books } = fx.schema;
    await fx.db.update(books).set({ status: "abandoned" }).where(eq(books.id, id));
    await set(id, "abandoned");
    assert.equal(await pausedAt(id), null);
  });
});
