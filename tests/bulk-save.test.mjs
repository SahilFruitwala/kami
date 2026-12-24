import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ApiError } from "../src/lib/api/client.ts";
import { bulkSaveBody } from "../src/lib/api/schemas/library.ts";
import { NOT_REACHED, OUT_OF_TIME, unreadReason } from "../src/lib/bulk-reasons.ts";
import {
  mergeOutcomes,
  outcomesOf,
  requestFailure,
  retryable,
  runBulkSave,
  summarize,
} from "../src/lib/bulk-save.ts";
import { parseBulkUrls } from "../src/lib/session-article.ts";

const links = (n, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ url: `https://example.com/${from + i}` }));
const item = (url, extra = {}) => ({
  id: url,
  url,
  canonicalUrl: url,
  title: url,
  wordCount: 100,
  tags: [],
  folderId: null,
  ...extra,
});
const allSaved = (body) => ({
  saved: body.urls.map((u) => item(u)),
  skipped: [],
  errors: [],
  unread: [],
});
const NONE = { folderId: null, tags: [] };

async function run(list, send, { target = NONE, offline = () => false } = {}) {
  let outcomes = [];
  const saved = [];
  const sent = [];
  await runBulkSave(list, target, {
    send: (body) => {
      sent.push(body);
      return send(body, sent.length);
    },
    isOffline: offline,
    onChunk: (chunk, items) => {
      outcomes = mergeOutcomes(outcomes, chunk);
      saved.push(...items);
      return true;
    },
  });
  return { outcomes, saved, sent };
}
const statuses = (outcomes) => outcomes.map((o) => o.status);

describe("one answered request", () => {
  it("tells saved, unread, already and failed apart, with reasons", () => {
    const list = links(5);
    const [a, b, c, d, e] = list.map((l) => l.url);
    const outcomes = outcomesOf(list, {
      saved: [item(a), item(b)],
      skipped: [c],
      errors: [
        { url: d, error: "That address cannot be fetched." },
        { url: e, error: "KAMI couldn't store this one.", retry: true },
      ],
      unread: [{ url: b, reason: "The page wasn't found (404)." }],
    });
    assert.deepEqual(statuses(outcomes), ["saved", "unread", "already", "failed", "failed"]);
    assert.equal(outcomes[1].reason, "The page wasn't found (404).");
    assert.equal(outcomes[3].reason, "That address cannot be fetched.");
    // An address that can't be saved won't do better next time.
    assert.deepEqual(
      retryable(outcomes).map((l) => l.url),
      [e],
    );
  });

  it("works with an older server, which has no `unread` or `retry`", () => {
    const list = [{ url: "https://example.com" }, { url: "https://example.com/b" }];
    const outcomes = outcomesOf(list, {
      saved: [item("https://example.com/", { wordCount: 0 }), item("https://example.com/b")],
      skipped: [],
      errors: [],
    });
    assert.deepEqual(statuses(outcomes), ["unread", "saved"]);
    assert.ok(outcomes[0].reason);
  });

  it("believes the server about which pages had no text", () => {
    const [link] = links(1);
    const saved = [item(link.url, { wordCount: 0 })];
    const result = { saved, skipped: [], errors: [], unread: [] };
    assert.deepEqual(statuses(outcomesOf([link], result)), ["saved"]);
  });

  it("never claims a link was saved when the answer doesn't show it", () => {
    const [a, b, c] = links(3);
    const result = { saved: [item(a.url)], skipped: [], errors: [{ url: c.url, error: "No." }] };
    const outcomes = outcomesOf([a, b, c], result);
    assert.deepEqual(statuses(outcomes), ["saved", "failed", "failed"]);
    assert.match(outcomes[1].reason, /didn't say/);
    assert.deepEqual(
      retryable(outcomes).map((l) => l.url),
      [b.url],
    );
  });

  it("knows a saved article whose address changed on the way", () => {
    const [a, b] = links(2);
    const saved = [item("https://example.com/moved"), item(b.url)];
    assert.deepEqual(statuses(outcomesOf([a, b], { saved, skipped: [], errors: [], unread: [] })), [
      "saved",
      "saved",
    ]);
  });

  it("keeps the title a link came with", () => {
    const [outcome] = outcomesOf([{ url: "https://example.com/0", title: "Mine" }], {
      saved: [],
      skipped: ["https://example.com/0"],
      errors: [],
      unread: [],
    });
    assert.equal(outcome.title, "Mine");
  });
});

describe("sending many links", () => {
  it("splits into tens and sends the folder and tags with each", async () => {
    const target = { folderId: "f1", tags: ["tea"] };
    const { sent, outcomes } = await run(links(23), async (b) => allSaved(b), { target });
    assert.deepEqual(
      sent.map((b) => b.urls.length),
      [10, 10, 3],
    );
    for (const body of sent) {
      assert.equal(body.folderId, "f1");
      assert.deepEqual(body.tags, ["tea"]);
    }
    assert.ok(outcomes.every((o) => o.status === "saved"));
  });

  it("sends only `urls` when no folder or tag is chosen, as an older client did", async () => {
    const { sent } = await run(links(1), async (b) => allSaved(b));
    assert.deepEqual(Object.keys(sent[0]), ["urls"]);
  });

  it("marks only the failed request's links, and still sends the rest", async () => {
    const { outcomes, saved, sent } = await run(links(30), async (b, nth) => {
      if (nth === 2) throw new ApiError(500, "Something went wrong. Please try again.");
      return allSaved(b);
    });
    assert.equal(sent.length, 3);
    assert.equal(saved.length, 20);
    assert.deepEqual(
      retryable(outcomes).map((l) => l.url),
      links(10, 10).map((l) => l.url),
    );
    assert.ok(retryable(outcomes).length === 10 && outcomes[10].reason);
  });

  it("carries on after a dropped connection", async () => {
    const { outcomes, sent } = await run(links(20), async (b, nth) => {
      if (nth === 1) throw new TypeError("Failed to fetch");
      return allSaved(b);
    });
    assert.equal(sent.length, 2);
    assert.equal(outcomes[0].reason, "The connection to KAMI dropped.");
    assert.equal(outcomes[19].status, "saved");
  });

  for (const [name, err, offline] of [
    ["over the limit", new ApiError(429, "Too many requests"), false],
    ["signed out", new ApiError(401, "Unauthorized"), false],
    ["the folder is gone", new ApiError(404, "That folder isn't in your library any more."), false],
    ["offline", new TypeError("Failed to fetch"), true],
  ]) {
    it(`stops sending when ${name}, keeping what was saved and offering the rest again`, async () => {
      const { outcomes, sent } = await run(
        links(30),
        async (b, nth) => {
          if (nth === 2) throw err;
          return allSaved(b);
        },
        { offline: () => offline },
      );
      assert.equal(sent.length, 2);
      assert.equal(outcomes.filter((o) => o.status === "saved").length, 10);
      assert.equal(retryable(outcomes).length, 20);
      assert.ok(outcomes.slice(10).every((o) => o.reason));
    });
  }

  it("fails an over-long link by itself, without sending it", async () => {
    const long = { url: `https://example.com/${"a".repeat(2000)}` };
    const { outcomes, sent } = await run([...links(2), long], async (b) => allSaved(b));
    assert.equal(sent[0].urls.length, 2);
    const failed = outcomes.find((o) => o.url === long.url);
    assert.equal(failed.status, "failed");
    assert.equal(failed.retry, false);
  });

  it("stops at once when the run is abandoned", async () => {
    let calls = 0;
    await runBulkSave(links(30), NONE, {
      send: async (b) => ((calls += 1), allSaved(b)),
      isOffline: () => false,
      onChunk: () => false,
    });
    assert.equal(calls, 1);
  });
});

describe("retrying", () => {
  it("turns a request whose answer was lost into `already`, not a failure", async () => {
    const stored = new Set();
    let drop = true;
    const send = async (body) => {
      const skipped = body.urls.filter((u) => stored.has(u));
      const fresh = body.urls.filter((u) => !stored.has(u));
      for (const u of fresh) stored.add(u);
      if (drop) {
        drop = false;
        throw new TypeError("Failed to fetch");
      }
      return { saved: fresh.map((u) => item(u)), skipped, errors: [], unread: [] };
    };
    const first = await run(links(3), send);
    assert.deepEqual(statuses(first.outcomes), ["failed", "failed", "failed"]);
    const second = await run(retryable(first.outcomes), send);
    const merged = mergeOutcomes(first.outcomes, second.outcomes);
    assert.deepEqual(statuses(merged), ["already", "already", "already"]);
    assert.equal(summarize(merged), "3 already in your library.");
  });

  it("keeps the order and the untouched outcomes", () => {
    const before = [
      { url: "a", status: "saved" },
      { url: "b", status: "failed", retry: true },
      { url: "c", status: "already" },
    ];
    assert.deepEqual(statuses(mergeOutcomes(before, [{ url: "b", status: "saved" }])), [
      "saved",
      "saved",
      "already",
    ]);
  });
});

describe("what people read", () => {
  it("sums up in one line", () => {
    const of = (...list) => summarize(list.map((status, i) => ({ url: String(i), status })));
    assert.equal(of("saved"), "Saved 1 link.");
    assert.equal(
      of("saved", "unread", "already", "failed"),
      "Saved 2 links, 1 already in your library, 1 not saved.",
    );
  });

  it("never passes on what the network layer said", () => {
    for (const leak of [
      "Could not reach that page. connect ECONNREFUSED 10.0.0.4:443",
      "Could not reach that page. getaddrinfo ENOTFOUND internal.corp",
      "TypeError: x is undefined\n    at /var/task/index.js:1:2",
    ]) {
      assert.equal(unreadReason(leak), NOT_REACHED);
    }
    assert.equal(
      unreadReason("Could not reach that page. The operation was aborted due to timeout"),
      OUT_OF_TIME,
    );
    assert.match(unreadReason("Could not reach that page. The page returned 403."), /403/);
    assert.match(
      unreadReason("Could not reach that page. The page returned 404."),
      /found \(404\)/,
    );
    const failure = requestFailure(new ApiError(500, "connect ECONNREFUSED 10.0.0.4"), false);
    assert.doesNotMatch(failure.reason, /10\.0/);
  });
});

describe("reading pasted links", () => {
  it("drops repeats, but not links that differ only in case", () => {
    assert.deepEqual(
      parseBulkUrls(
        "https://example.com/watch?v=abC\nhttps://example.com/watch?v=aBc, https://EXAMPLE.com/watch?v=abC",
      ),
      ["https://example.com/watch?v=abC", "https://example.com/watch?v=aBc"],
    );
  });
});

describe("the request body", () => {
  it("still takes what an older client sends", () => {
    assert.ok(bulkSaveBody.safeParse({ urls: ["https://example.com/"] }).success);
  });
  it("caps the number of links and refuses the wrong types", () => {
    const urls = links(51).map((l) => l.url);
    assert.ok(!bulkSaveBody.safeParse({ urls }).success);
    assert.ok(!bulkSaveBody.safeParse({ urls: [] }).success);
    assert.ok(!bulkSaveBody.safeParse({ urls: ["https://a.example"], folderId: 3 }).success);
    assert.ok(!bulkSaveBody.safeParse({ urls: ["https://a.example"], tags: "x" }).success);
  });
});

describe("the app-wide save", () => {
  const realFetch = globalThis.fetch;
  let store;
  let library;
  let calls;
  let answer;
  beforeEach(async () => {
    store = await import("../src/lib/bulk-save-store.ts");
    library = (await import("../src/lib/store.ts")).useLibraryStore;
    store.clearBulkSave();
    library.setState({ library: [], folders: [], libraryComplete: false });
    calls = [];
    answer = allSaved;
    globalThis.fetch = async (path, init) => {
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ path, method: init.method, body });
      return Response.json(path === "/api/library/bulk" ? await answer(body) : {});
    };
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("sends once for a double tap", async () => {
    await Promise.all([store.startBulkSave(links(2)), store.startBulkSave(links(2))]);
    assert.equal(calls.length, 1);
    assert.equal(library.getState().library.length, 2);
  });

  it("clears itself when everything went well, and keeps the list when not", async () => {
    store.setBulkDraft("x");
    assert.deepEqual(statuses(await store.startBulkSave(links(1))), ["saved"]);
    assert.equal(store.useBulkSaveStore.getState().draft, "");
    assert.equal(store.useBulkSaveStore.getState().outcomes, null);

    answer = (b) => ({ saved: [], skipped: b.urls, errors: [], unread: [] });
    assert.deepEqual(statuses(await store.startBulkSave(links(1))), ["already"]);
    assert.equal(store.useBulkSaveStore.getState().outcomes.length, 1);
    assert.equal(store.useBulkSaveStore.getState().busy, false);
  });

  it("keeps going when the screen is closed meanwhile", async () => {
    const saving = store.startBulkSave(links(1));
    store.dismissBulkResults();
    assert.deepEqual(statuses(await saving), ["saved"]);
    assert.equal(library.getState().library.length, 1);
  });

  it("retries only the failed links", async () => {
    const [a, b] = links(2).map((l) => l.url);
    answer = () => ({
      saved: [item(a)],
      skipped: [],
      errors: [{ url: b, error: "KAMI couldn't store this one.", retry: true }],
      unread: [],
    });
    await store.startBulkSave(links(2));
    answer = allSaved;
    assert.deepEqual(statuses(await store.retryBulkSave()), ["saved", "saved"]);
    assert.deepEqual(calls.at(-1).body.urls, [b]);
  });

  it("drops the answer of a save that belonged to someone else", async () => {
    let release;
    answer = (b) => new Promise((resolve) => (release = () => resolve(allSaved(b))));
    const saving = store.startBulkSave(links(1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.clearBulkSave(); // signed out
    release();
    assert.equal(await saving, null);
    assert.equal(library.getState().library.length, 0);
    assert.equal(store.useBulkSaveStore.getState().outcomes, null);
  });

  it("files articles itself when an older server ignored the folder and tags", async () => {
    library.setState({ folders: [{ id: "f1", name: "Tea" }] });
    store.setBulkFolder("f1");
    store.setBulkTags("green, Green, black");
    await store.startBulkSave(links(1));
    assert.deepEqual(calls[0].body.tags, ["green", "black"]);
    const [saved] = library.getState().library;
    assert.equal(saved.folderId, "f1");
    assert.deepEqual(saved.tags, ["green", "black"]);
  });
});
