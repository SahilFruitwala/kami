import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, describe, it } from "node:test";
import vm from "node:vm";
import { API_CACHE, OWNER_HEADER, readOfflineLibrary } from "@/lib/pwa/offline-library";

const ORIGIN = "https://kami.test";
const source = readFileSync("public/sw.js", "utf8");
const abs = (key) => new URL(typeof key === "string" ? key : key.url, ORIGIN).href;

/** Just enough CacheStorage for the worker. */
function fakeCaches() {
  const all = new Map();
  const open = async (name) => {
    if (!all.has(name)) all.set(name, new Map());
    const entries = all.get(name);
    return {
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      match: async (key) => entries.get(abs(key))?.clone(),
      put: async (key, res) => void entries.set(abs(key), res),
      delete: async (key) => entries.delete(abs(key)),
    };
  };
  return {
    open,
    has: async (name) => all.has(name),
    keys: async () => [...all.keys()],
    delete: async (name) => all.delete(name),
    match: async (key, { cacheName }) => (await open(cacheName)).match(key),
  };
}

let caches, listeners, network, requests;

beforeEach(() => {
  caches = fakeCaches();
  listeners = {};
  requests = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => (listeners[type] = fn),
    skipWaiting() {},
    clients: { claim: async () => {} },
  };
  const fetch = async (input, init) => {
    const req = typeof input === "string" ? { url: abs(input), ...init } : input;
    requests.push(req);
    return network(req);
  };
  vm.runInNewContext(source, { self, caches, fetch, URL, Response, Date, console, Set });
});

/** Dispatch an event; resolves to the response once every waitUntil has settled. */
async function dispatch(type, fields) {
  const waits = [];
  let answer;
  listeners[type]({
    ...fields,
    waitUntil: (p) => waits.push(p),
    respondWith: (p) => (answer = p),
  });
  const result = answer ? await answer.catch((err) => err) : undefined;
  for (const p of waits) await p;
  return result;
}

const get = (path, { user, mode, headers } = {}) =>
  dispatch("fetch", {
    request: {
      url: ORIGIN + path,
      method: "GET",
      mode,
      headers: new Headers({ ...headers, ...(user ? { [OWNER_HEADER]: user } : {}) }),
    },
  });

const page = (owner, ids, status = 200) =>
  Response.json(
    { library: ids.map((id, i) => ({ id, savedAt: 100 - i })) },
    { status, headers: { [OWNER_HEADER]: owner, date: new Date().toUTCString() } },
  );
const down = () => {
  throw new TypeError("Failed to fetch");
};
const kept = async () => (await (await caches.open(API_CACHE)).keys()).map((r) => r.url);
const LIST = "/api/library?limit=100";

describe("service worker: library list", () => {
  it("hands the last list back offline, only to the user it belongs to", async () => {
    network = () => page("alice", ["a1"]);
    await get(LIST, { user: "alice" });
    network = down;
    const again = await get(LIST, { user: "alice" });
    assert.deepEqual((await again.json()).library[0].id, "a1");
    assert.ok((await get(LIST, { user: "bob" })) instanceof TypeError);
    assert.ok((await get(LIST)) instanceof TypeError);
  });

  it("keeps nothing when the server answered for someone else", async () => {
    network = () => page("bob", ["b1"]);
    await get(LIST, { user: "alice" });
    assert.deepEqual(await kept(), []);
  });

  it("drops another user's pages, and older pages when the first page is read", async () => {
    network = () => page("alice", ["a1"]);
    await get(LIST, { user: "alice" });
    await get(`${LIST}&cursorSavedAt=1&cursorId=a1`, { user: "alice" });
    assert.equal((await kept()).length, 2);
    network = () => page("bob", ["b1"]);
    await get(`${LIST}&cursorSavedAt=1&cursorId=b9`, { user: "bob" });
    assert.deepEqual(await kept(), [`${ORIGIN}${LIST}&cursorSavedAt=1&cursorId=b9`]);
    await get(LIST, { user: "bob" });
    assert.deepEqual(await kept(), [ORIGIN + LIST]);
  });

  it("clears on request and on 401, even with a response still on its way", async () => {
    network = () => page("alice", ["a1"]);
    await get(LIST, { user: "alice" });
    await dispatch("message", { data: { type: "kami:clear-user-cache" } });
    assert.deepEqual(await kept(), []);

    let release;
    network = () => new Promise((r) => (release = () => r(page("alice", ["a1"]))));
    const late = get(LIST, { user: "alice" });
    await dispatch("message", { data: { type: "kami:clear-user-cache" } });
    release();
    await late;
    assert.deepEqual(await kept(), []);

    network = () => page("alice", ["a1"]);
    await get(LIST, { user: "alice" });
    network = () => page("", [], 401);
    await get(LIST, { user: "alice" });
    assert.deepEqual(await kept(), []);
  });

  it("leaves every other API call, and bearer clients, alone", async () => {
    network = () => assert.fail("must not be handled");
    for (const path of ["/api/library/export", "/api/library/items/x", "/api/narrations/x/audio"])
      assert.equal(await get(path, { user: "alice" }), undefined);
    assert.equal(await get("/api/library", { headers: { authorization: "Bearer x" } }), undefined);
    assert.equal(await get("/api/library/export", { mode: "navigate" }), undefined);
  });

  it("is what the offline screen reads, for that user only", async () => {
    network = () => page("alice", ["a1", "a2"]);
    await get(LIST, { user: "alice" });
    const mine = await readOfflineLibrary("alice", caches);
    assert.deepEqual(
      mine.items.map((i) => i.id),
      ["a1", "a2"],
    );
    assert.ok(mine.savedAt > 0);
    assert.equal(mine.upNext, null);
    assert.equal(await readOfflineLibrary("bob", caches), null);
  });

  it("carries Up Next to the offline screen, in the reader's order", async () => {
    network = () => {
      const row = (id, archived = false) => ({ id, title: id, savedAt: 1, archived });
      const body = {
        library: [row("a1"), row("a2", true)],
        queued: [row("old")],
        collections: [
          { id: "x", name: "Other", isUpNext: false, articleIds: ["a1"] },
          { id: "c", name: "Plan", isUpNext: true, articleIds: ["old", "a2", "gone", "a1"] },
        ],
      };
      return new Response(JSON.stringify(body), { headers: { [OWNER_HEADER]: "alice" } });
    };
    await get(LIST, { user: "alice" });
    const { upNext } = await readOfflineLibrary("alice", caches);
    assert.equal(upNext.name, "Plan");
    assert.deepEqual(
      upNext.items.map((i) => i.id),
      ["old", "a1"],
    );
  });
});

describe("service worker: offline page", () => {
  const html = (build) =>
    new Response(
      `<link href="/assets/${build}.css"><script type="module" async="" src="/assets/${build}.js"></script>`,
      { headers: { "content-type": "text/html", date: new Date().toUTCString() } },
    );
  let build;
  const site = (req) => {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith("/assets/"))
      return new Response("x", { headers: { date: new Date().toUTCString() } });
    return html(build);
  };
  const cachedPage = async () =>
    (await caches.match("/__shell", { cacheName: "kami-shell-v2" }))?.text();

  beforeEach(async () => {
    build = "one";
    network = site;
    await dispatch("install", {});
  });

  it("is fetched without cookies, so it holds nobody's session", async () => {
    const shell = requests.find((r) => r.url === `${ORIGIN}/app`);
    assert.equal(shell.credentials, "omit");
    assert.match(await cachedPage(), /one\.js/);
  });

  it("answers a navigation only when the network can't", async () => {
    const online = await get("/library", { mode: "navigate" });
    assert.notEqual(online, undefined);
    network = down;
    assert.match(await (await get("/library", { mode: "navigate" })).text(), /one\.js/);
    assert.equal(await (await get("/assets/one.js")).text(), "x");
  });

  it("moves to a new build once all its files are stored, and not before", async () => {
    build = "two";
    network = (req) =>
      req.url.endsWith("two.css") ? new Response("", { status: 404 }) : site(req);
    await get("/app", { mode: "navigate" });
    assert.match(await cachedPage(), /one\.js/);
    network = site;
    await get("/app", { mode: "navigate" });
    assert.match(await cachedPage(), /two\.js/);
    network = down;
    assert.equal(await (await get("/assets/two.css")).text(), "x");
  });

  it("never stores a missing asset", async () => {
    network = () => new Response("gone", { status: 404 });
    await get("/assets/gone.js");
    network = down;
    assert.ok((await get("/assets/gone.js")) instanceof TypeError);
  });
});
