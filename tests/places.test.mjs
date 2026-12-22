import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  addShelfItemBody,
  bookEditBody,
  placeDetails,
  shelfPatchBody,
} from "@/lib/api/schemas/shelves";
import { statusLabels, statusToast } from "@/lib/shelf-labels";
import { defaultStatus, parseStatusFilter, statusMeta } from "@/lib/shelf-status";
import { googleMapsPlaceUrl, SHELF_TABS, shelfPath, shelfTabFromParam } from "@/lib/shelves";

// The lookup service imports the database module, which refuses to load without a URL.
process.env.DATABASE_URL ??= "postgres://offline:offline@127.0.0.1:1/offline";
const { lookupStatus, placeSearchQuery, searchPlaces } = await import("@/server/services/lookup");

describe("place and restaurant shelves", () => {
  it("have a page each, reachable from the legacy ?tab= link", () => {
    assert.ok(SHELF_TABS.includes("place") && SHELF_TABS.includes("restaurant"));
    for (const tab of SHELF_TABS) {
      assert.equal(shelfTabFromParam(tab), tab);
      assert.equal(shelfTabFromParam(shelfPath(tab).split("/").pop()), tab);
    }
  });

  it("offer want to go, been and skipped, but nothing in progress", () => {
    for (const tab of ["place", "restaurant"]) {
      assert.deepEqual(
        statusMeta(tab).map((s) => [s.id, s.label]),
        [
          ["to_try", "Want to go"],
          ["done", "Been"],
          ["abandoned", "Skipped"],
          ["all", "All"],
        ],
      );
      assert.equal(defaultStatus(tab), "to_try");
      assert.equal(parseStatusFilter("abandoned", tab), "abandoned");
      assert.equal(parseStatusFilter("in_progress", tab), "to_try");
    }
    // The other shelves are unchanged.
    assert.equal(parseStatusFilter("abandoned", "movie"), "to_try");
    assert.equal(parseStatusFilter("in_progress", "book"), "in_progress");
    assert.equal(statusLabels("book").abandoned, "Paused");
  });

  it("word their toasts for going somewhere", () => {
    assert.equal(statusToast("place", "Kew", "done"), "You've been to “Kew”");
    assert.equal(statusToast("place", "Kew", "to_try"), "Moved “Kew” back to want to go");
    assert.equal(statusToast("restaurant", "Koya", "abandoned"), "Marked “Koya” skipped");
    assert.equal(statusToast("movie", "Heat", "done"), "Marked “Heat” watched");
    assert.equal(statusToast("book", "Dune", "abandoned"), "Marked “Dune” paused");
  });
});

describe("place request bodies", () => {
  it("need only a name to add", () => {
    assert.equal(addShelfItemBody.parse({ title: " Kew " }).title, "Kew");
  });

  it("accept ratings from 0 to 5 and nothing else", () => {
    for (const rating of ["", "0", "4", "4.5", "4.35", "5", "5.0", null])
      assert.ok(placeDetails.safeParse({ rating }).success, String(rating));
    for (const rating of ["5.1", "6", "-1", "great", "4.", "1e1", "45"])
      assert.ok(!placeDetails.safeParse({ rating }).success, rating);
    assert.ok(!placeDetails.safeParse({ address: "x".repeat(501) }).success);
  });

  it("don't mix up a place edit, a book edit and a status change", () => {
    const place = { title: "Koya", notes: null, link: null, imageUrl: null, cuisine: "Udon" };
    assert.deepEqual(shelfPatchBody.parse(place), place);
    const book = { title: "Dune", author: null, publishYear: 1965, overview: null, pageCount: 1 };
    assert.deepEqual(shelfPatchBody.parse(book), bookEditBody.parse(book));
    assert.deepEqual(shelfPatchBody.parse({ status: "done" }), { status: "done" });
  });
});

describe("searchPlaces", () => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.GOOGLE_PLACES_API_KEY;
  const realWarn = console.warn;
  let calls;
  let warnings;
  const answer = (body, status = 200) => {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), { status });
    };
  };

  beforeEach(() => {
    calls = [];
    warnings = [];
    console.warn = (...args) => warnings.push(args.join(" "));
    process.env.GOOGLE_PLACES_API_KEY = "secret-key";
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
    if (realKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = realKey;
  });

  it("is off without a key and never calls Google", async () => {
    answer({ places: [] });
    for (const key of [undefined, "", "  "]) {
      if (key === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
      else process.env.GOOGLE_PLACES_API_KEY = key;
      assert.deepEqual(lookupStatus(), { places: false });
      assert.deepEqual(await searchPlaces({ q: "dishoom" }), []);
    }
    assert.equal(calls.length, 0);
  });

  it("reports only that search is on, not the key", () => {
    assert.deepEqual(lookupStatus(), { places: true });
  });

  it("asks for a short field mask with the key in a header, and maps the hits", async () => {
    answer({
      places: [
        {
          id: "ChIJ1",
          displayName: { text: "Dishoom", languageCode: "en" },
          formattedAddress: "7 Boundary St, London",
          primaryTypeDisplayName: { text: "Indian restaurant" },
          attributions: [
            { provider: "Example", providerUri: "https://example.com/" },
            { provider: "Sneaky", providerUri: "javascript:alert(1)" },
          ],
        },
        { id: "ChIJ2", displayName: { text: "Bare" } },
        { id: "ChIJ3" },
      ],
    });
    const hits = await searchPlaces({ q: " dishoom london " });
    assert.deepEqual(hits, [
      {
        placeId: "ChIJ1",
        name: "Dishoom",
        address: "7 Boundary St, London",
        kind: "Indian restaurant",
        attributions: [
          { provider: "Example", uri: "https://example.com/" },
          { provider: "Sneaky", uri: null },
        ],
      },
      { placeId: "ChIJ2", name: "Bare", address: null, kind: null, attributions: [] },
    ]);

    const [{ url, init }] = calls;
    assert.equal(url, "https://places.googleapis.com/v1/places:searchText");
    assert.equal(init.method, "POST");
    assert.equal(init.headers["X-Goog-Api-Key"], "secret-key");
    const mask = init.headers["X-Goog-FieldMask"];
    assert.doesNotMatch(mask, /\s|\*/);
    // These would bill every search at a higher tier.
    assert.doesNotMatch(mask, /rating|priceLevel|photos|reviews/);
    assert.deepEqual(JSON.parse(init.body), { textQuery: "dishoom london", pageSize: 8 });
    assert.ok(init.signal instanceof AbortSignal);
  });

  it("never writes results to the shared cache", async () => {
    const { setCacheClientForTests } = await import("@/lib/cache.server.ts");
    const touched = [];
    setCacheClientForTests(
      new Proxy(
        {},
        {
          get:
            (_t, op) =>
            (...args) => (touched.push([op, ...args]), null),
        },
      ),
    );
    try {
      answer({ places: [{ id: "a", displayName: { text: "A" } }] });
      await searchPlaces({ q: "same words" });
      await searchPlaces({ q: "same words" });
    } finally {
      setCacheClientForTests(undefined);
    }
    assert.equal(calls.length, 2);
    assert.deepEqual(touched, []);
  });

  it("turns a refusal or a dead connection into a 502 that says nothing about the key", async () => {
    const unavailable = (err) => {
      assert.equal(err.status, 502);
      assert.doesNotMatch(err.message, /secret|key|google/i);
      return true;
    };
    answer({ error: { message: "API key secret-key not valid" } }, 403);
    await assert.rejects(searchPlaces({ q: "koya" }), unavailable);
    globalThis.fetch = async () => {
      throw new TypeError("fetch failed: secret-key");
    };
    await assert.rejects(searchPlaces({ q: "koya" }), unavailable);
    assert.equal(warnings.length, 2);
    assert.doesNotMatch(warnings.join(), /secret-key/);
  });

  it("skips one-letter searches and caps long ones", async () => {
    answer({ places: [] });
    assert.deepEqual(await searchPlaces({ q: " a " }), []);
    assert.equal(calls.length, 0);
    assert.ok(!placeSearchQuery.safeParse({ q: "x".repeat(201) }).success);
  });

  it("links to a place by its ID", () => {
    const url = new URL(googleMapsPlaceUrl("Dishoom & co", "ChIJ_1-2"));
    assert.equal(url.origin + url.pathname, "https://www.google.com/maps/search/");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      api: "1",
      query: "Dishoom & co",
      query_place_id: "ChIJ_1-2",
    });
  });
});
