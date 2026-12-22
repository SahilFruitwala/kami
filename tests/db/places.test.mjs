import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { closeDb, skipWithoutDb, testUser } from "../support/db.mjs";

describe("places and restaurants", { skip: skipWithoutDb }, () => {
  let user;
  let other;
  let reads;
  let writes;

  const list = (type, opts = {}) =>
    reads.listShelfItems(user.id, { type, q: "", limit: 60, offset: 0, ...opts });
  const add = (type, input) =>
    writes.addShelfItem(user.id, { type, status: "to_try", ...input }).then((r) => r.id);
  const get = (type, id) => reads.getShelfItem(user.id, { type, id });

  before(async () => {
    reads = await import("@/server/services/shelves");
    writes = await import("@/server/services/shelves-write");
    user = await testUser();
    other = await testUser();
  });
  after(async () => {
    await user?.cleanup();
    await other?.cleanup();
    await closeDb();
  });

  it("adds, lists, counts and opens a place with only a name", async () => {
    const id = await add("place", { title: "Kew Gardens" });
    const detail = await get("place", id);
    assert.equal(detail.type, "place");
    assert.equal(detail.item.title, "Kew Gardens");
    assert.equal(detail.item.address, null);
    const [card] = await list("place");
    assert.equal(card.id, id);
    assert.equal(card.type, "place");
    assert.equal(card.subtitle, null);
    const counts = await reads.getShelfCounts(user.id);
    assert.deepEqual(counts, {
      movie: 0,
      tv: 0,
      book: 0,
      wishlist: 0,
      place: 1,
      restaurant: 0,
    });
  });

  it("stores a restaurant's details in its columns, once", async () => {
    const id = await add("restaurant", {
      title: "Koya",
      notes: "Go early",
      link: "https://koya.example/",
      imageUrl: "https://koya.example/a.jpg",
      metadata: {
        cuisine: " Udon ",
        price: "$$",
        rating: "4.5",
        address: "50 Frith St",
        googlePlaceId: "ChIJ1",
      },
      status: "done",
    });
    const { item } = await get("restaurant", id);
    assert.equal(item.cuisine, "Udon");
    assert.equal(item.price, "$$");
    assert.equal(item.rating, "4.5");
    assert.equal(item.address, "50 Frith St");
    assert.equal(item.link, "https://koya.example/");
    assert.ok(item.completedAt);
    assert.deepEqual(item.extraMetadata, { googlePlaceId: "ChIJ1" });
    const [card] = await list("restaurant");
    assert.equal(card.subtitle, "Udon · $$");
  });

  it("finds restaurants by cuisine or address, and places by address", async () => {
    assert.equal((await list("restaurant", { q: "udon" })).length, 1);
    assert.equal((await list("restaurant", { q: "frith" })).length, 1);
    assert.equal((await list("restaurant", { q: "sushi" })).length, 0);
    const id = await add("place", { title: "Barbican", metadata: { address: "Silk St" } });
    assert.deepEqual(
      (await list("place", { q: "silk" })).map((c) => c.id),
      [id],
    );
  });

  it("warns about a name already on the same shelf only", async () => {
    const same = await writes.findShelfDuplicates(user.id, { type: "restaurant", title: "koya" });
    assert.deepEqual(
      same.map((d) => [d.title, d.status]),
      [["Koya", "done"]],
    );
    assert.deepEqual(
      await writes.findShelfDuplicates(user.id, { type: "place", title: "koya" }),
      [],
    );
  });

  it("refuses links and images that aren't web addresses, and bad ratings", async () => {
    const before = (await list("place")).length;
    for (const input of [
      { link: "javascript:alert(1)" },
      { link: "koya.example" },
      { imageUrl: "data:image/png;base64,AAAA" },
    ])
      await assert.rejects(add("place", { title: "Nope", ...input }), { status: 400 });
    await assert.rejects(add("restaurant", { title: "Nope", metadata: { rating: "11" } }), {
      name: "ZodError",
    });
    assert.equal((await list("place")).length, before);
  });

  it("edits every field, keeps the ones left out and clears the blank ones", async () => {
    const [{ id }] = await list("restaurant");
    const edit = { title: "Koya Soho", notes: null, link: null, imageUrl: null };
    await writes.updatePlace(
      user.id,
      { type: "restaurant", id },
      { ...edit, cuisine: "Japanese", address: "" },
    );
    const { item } = await get("restaurant", id);
    assert.equal(item.title, "Koya Soho");
    assert.equal(item.cuisine, "Japanese");
    assert.equal(item.address, null);
    assert.equal(item.notes, null);
    assert.equal(item.rating, "4.5");
    assert.equal(item.status, "done");
    assert.equal(
      (await writes.findShelfDuplicates(user.id, { type: "restaurant", title: "koya soho" }))
        .length,
      1,
    );
    await assert.rejects(
      writes.updatePlace(user.id, { type: "restaurant", id }, { ...edit, link: "ftp://x.example" }),
      { status: 400 },
    );
    await assert.rejects(writes.updatePlace(user.id, { type: "movie", id }, edit), { status: 400 });
  });

  it("moves between want to go, been and skipped, and refuses in progress", async () => {
    const id = await add("place", { title: "Skye" });
    const set = (status) => writes.setShelfItemStatus(user.id, { type: "place", id, status });
    await set("done");
    assert.ok((await get("place", id)).item.completedAt);
    await set("abandoned");
    const skipped = await list("place", { status: "abandoned" });
    assert.deepEqual(
      skipped.map((c) => c.id),
      [id],
    );
    assert.equal(skipped[0].completedAt, null);
    await set("to_try");
    await assert.rejects(set("in_progress"), { status: 400 });
    assert.equal((await get("place", id)).item.status, "to_try");
  });

  it("keeps other people out, and deletes", async () => {
    const id = await add("place", { title: "Private" });
    const target = { type: "place", id };
    const edit = { title: "Mine now", notes: null, link: null, imageUrl: null };
    await assert.rejects(reads.getShelfItem(other.id, target), { status: 404 });
    await assert.rejects(writes.updatePlace(other.id, target, edit), { status: 404 });
    assert.deepEqual(await writes.deleteShelfItem(other.id, target), { deleted: false });
    assert.equal((await get("place", id)).item.title, "Private");
    assert.deepEqual(await writes.deleteShelfItem(user.id, target), { deleted: true });
    await assert.rejects(get("place", id), { status: 404 });
  });
});
