import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createActions, deliver } from "../extension/actions.js";
import { MAX_TABS, PROBLEMS, isCapturePage, isSamePage, pickTabs } from "../extension/lib.js";
import { CAPTURE_MESSAGE, MAX_CAPTURE_HTML } from "../src/lib/bookmarklet.ts";
import * as lib from "../extension/lib.js";
import { LINKS_MESSAGE, MAX_HANDOFF_LINKS, parseLinksPayload } from "../src/lib/capture-handoff.ts";

const KAMI = "https://kami.simplystupidapps.com";
const read = (name) => readFileSync(new URL(`../extension/${name}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("manifest.json"));

describe("the manifest", () => {
  it("asks for `tabs` only when it is needed, and for no wider access to sites", () => {
    assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage", "contextMenus"]);
    assert.deepEqual(manifest.optional_permissions, ["tabs"]);
    assert.deepEqual(manifest.host_permissions, [`${KAMI}/*`]);
    assert.equal(manifest.content_scripts, undefined);
    assert.equal(manifest.web_accessible_resources, undefined);
  });

  it("agrees with the app about names and limits", () => {
    assert.equal(lib.CAPTURE_MESSAGE, CAPTURE_MESSAGE);
    assert.equal(lib.LINKS_MESSAGE, LINKS_MESSAGE);
    assert.equal(lib.MAX_CAPTURE_HTML, MAX_CAPTURE_HTML);
    assert.equal(MAX_TABS, MAX_HANDOFF_LINKS);
  });

  it("never writes a captured page to disk, or page text as HTML", () => {
    const code = ["actions.js", "background.js", "problem.js", "tabs.js"].map(read).join("\n");
    assert.doesNotMatch(code, /storage\.local|localStorage|indexedDB|innerHTML|insertAdjacentHTML/);
  });
});

describe("picking tabs", () => {
  const tab = (url, extra = {}) => ({
    url,
    title: "T",
    index: 0,
    windowId: 1,
    incognito: false,
    ...extra,
  });
  const pick = (tabs) => pickTabs(tabs, { kamiOrigin: KAMI, windowId: 1 });

  it("takes this window's web pages, once each, in order", () => {
    const { links } = pick([
      tab("https://b.example/", { index: 2 }),
      tab("https://a.example/", { index: 1 }),
      tab("https://a.example/", { index: 3 }),
      tab("chrome://settings"),
      tab("chrome-extension://abc/tabs.html"),
      tab("file:///x"),
      tab(undefined),
      tab(`${KAMI}/library`),
      tab("https://me:pw@c.example/"),
      tab("https://other-window.example/", { windowId: 2 }),
      tab("https://hidden.example/", { hidden: true }),
    ]);
    assert.deepEqual(
      links.map((l) => l.url),
      ["https://a.example/", "https://b.example/"],
    );
  });

  it("never includes a private tab", () => {
    assert.deepEqual(pick([tab("https://secret.example/", { incognito: true })]).links, []);
  });

  it("caps the list, says how many were left out, and KAMI accepts it as sent", () => {
    const picked = pick(
      Array.from({ length: 63 }, (_, i) => tab(`https://a.example/${i}`, { index: i })),
    );
    assert.equal(picked.links.length, 50);
    assert.equal(picked.leftOut, 13);
    assert.deepEqual(parseLinksPayload(picked, KAMI), picked);
  });

  it("counts tabs it can't list by the real reason, not as over the limit", () => {
    const long = `https://a.example/${"x".repeat(2100)}`;
    const picked = pick([
      tab("https://a.example/"),
      tab(long),
      tab(long),
      tab("https://me:pw@c.example/"),
    ]);
    assert.equal(picked.links.length, 1);
    assert.deepEqual([picked.leftOut, picked.tooLong, picked.withLogin], [0, 1, 1]);
    assert.deepEqual(parseLinksPayload(picked, KAMI), picked);
  });
});

describe("addresses", () => {
  it("knows KAMI's capture page from anything else", () => {
    assert.ok(isCapturePage(`${KAMI}/capture?via=extension`, KAMI));
    for (const url of [
      `${KAMI}/login`,
      `${KAMI}/capture/x`,
      "https://kami.simplystupidapps.com.evil.test/capture",
      "https://evil.test/capture",
      "http://kami.simplystupidapps.com/capture",
      "",
      undefined,
    ]) {
      assert.ok(!isCapturePage(url, KAMI), String(url));
    }
  });

  it("compares pages without their fragment", () => {
    assert.ok(isSamePage("https://a.example/x#1", "https://a.example/x#2"));
    assert.ok(!isSamePage("https://a.example/x", "https://a.example/y"));
    assert.ok(!isSamePage("", "https://a.example/y"));
  });
});

/** A small browser: tabs that load at once, and scripts that answer as told. */
function browser(options = {}) {
  const state = {
    tabs: new Map([
      [1, { id: 1, index: 0, windowId: 1, url: "https://a.example/post", title: "Post" }],
    ]),
    session: {},
    opened: [],
    delivered: [],
    badges: {},
    optionsOpened: 0,
    granted: new Set(["origin", ...(options.granted ?? [])]),
    page: () => ({ title: "Post", url: "https://a.example/post", html: "<p>Private</p>" }),
    /** Where opening KAMI ends up, and what its page answers. */
    lands: (url) => url,
    answer: () => true,
    ...options.state,
  };
  let next = 100;
  const listeners = new Set();
  const changed = (tab, change) => [...listeners].forEach((fn) => fn(tab.id, change, { ...tab }));
  // As Firefox does: the tab is "complete" at once, without an address, and
  // starts to load only after a while. Chrome is the case of no delay.
  const load = (tab, url) => {
    const arrive = () => {
      tab.url = url.startsWith(KAMI) ? state.lands(url) : url;
      tab.status = "complete";
      changed(tab, { status: "complete" });
    };
    const begin = () => {
      tab.status = "loading";
      changed(tab, { status: "loading" });
      if (state.loadTakes) setTimeout(arrive, state.loadTakes);
      else arrive();
    };
    if (tab.status === undefined) Object.assign(tab, { status: "complete", url: undefined });
    if (state.startsAfter == null) begin();
    else setTimeout(begin, state.startsAfter);
  };
  const api = {
    storage: {
      sync: { get: async () => ({}) },
      session: {
        get: async (key) => (key === null ? { ...state.session } : { [key]: state.session[key] }),
        set: async (entry) => void Object.assign(state.session, structuredClone(entry)),
        remove: async (keys) => {
          for (const key of [keys].flat()) delete state.session[key];
        },
      },
    },
    permissions: {
      contains: async ({ permissions }) =>
        permissions ? permissions.every((p) => state.granted.has(p)) : state.granted.has("origin"),
    },
    runtime: {
      openOptionsPage: async () => void (state.optionsOpened += 1),
      getURL: (path) => `chrome-extension://kami/${path}`,
    },
    action: {
      setBadgeBackgroundColor: async () => {},
      setBadgeText: async ({ text, tabId }) => void (state.badges[tabId] = text),
      setTitle: async () => {},
    },
    windows: { getLastFocused: async () => ({ id: 1 }) },
    tabs: {
      onUpdated: {
        addListener: (fn) => listeners.add(fn),
        removeListener: (fn) => listeners.delete(fn),
      },
      get: async (id) => {
        if (!state.tabs.has(id)) throw new Error("No tab");
        return { ...state.tabs.get(id) };
      },
      create: async ({ url, index = 9, windowId = 1 }) => {
        const tab = { id: (next += 1), index, windowId };
        load(tab, url);
        state.tabs.set(tab.id, tab);
        state.opened.push(url);
        return { ...tab };
      },
      update: async (id, { url }) => {
        if (!state.tabs.has(id)) throw new Error("No tab");
        load(state.tabs.get(id), url);
      },
      query: async ({ windowId }) =>
        [...state.tabs.values()].filter((t) => t.windowId === windowId),
    },
    scripting: {
      executeScript: async ({ target, args }) => {
        if (args.length === 1) return [{ result: state.page(target.tabId) }];
        const result = state.answer(args[0]);
        state.delivered.push({ to: state.tabs.get(target.tabId).url, message: args[0] });
        return [{ result }];
      },
    },
  };
  const kami = createActions(api, { pollMs: 1, loadMs: 900, graceMs: 700, ...options.timing });
  const problem = () => {
    const entry = Object.entries(state.session).at(-1);
    return entry && { id: entry[0].replace("problem:", ""), ...entry[1] };
  };
  const shown = () =>
    [...state.tabs.values()].filter((t) => t.url.startsWith("chrome-extension://kami/problem"));
  return { api, kami, state, problem, shown, listeners, tab: () => ({ ...state.tabs.get(1) }) };
}
const refuse = () => {
  throw new Error("Cannot access contents of the page");
};

describe("saving one page", () => {
  it("hands the page to KAMI in one click, without asking anything", async () => {
    const b = browser();
    await b.kami.savePage(b.tab());
    assert.equal(b.state.delivered.length, 1);
    const { to, message } = b.state.delivered[0];
    assert.equal(to, `${KAMI}/capture?via=extension`);
    assert.equal(message.type, "kami:capture");
    assert.ok(!("ask" in message.payload));
    assert.equal(b.problem(), undefined);
    assert.equal(b.state.opened.length, 1);
  });

  it("sets `ask` for the folder-and-tags menu", async () => {
    const b = browser();
    await b.kami.savePage(b.tab(), { ask: true });
    assert.equal(b.state.delivered[0].message.payload.ask, true);
  });

  it("opens the options when KAMI's address isn't allowed yet", async () => {
    const b = browser();
    b.state.granted.clear();
    await b.kami.savePage(b.tab());
    assert.equal(b.state.optionsOpened, 1);
    assert.equal(b.state.opened.length, 0);
  });

  const failures = {
    unreadable: { page: refuse },
    unreachable: { answer: refuse },
    elsewhere: { lands: () => `${KAMI}/login` },
    unanswered: { answer: () => false },
  };
  for (const [kind, state] of Object.entries(failures)) {
    it(`explains "${kind}", keeps no page, and can retry`, async () => {
      const b = browser({ state });
      await b.kami.savePage(b.tab());
      assert.equal(b.problem().kind, kind);
      assert.equal(b.shown().length, 1);
      assert.equal(b.state.badges[1], "!");
      assert.ok(PROBLEMS[kind].retry);
      assert.doesNotMatch(JSON.stringify(b.state.session), /Private/);

      // Whatever it was is fixed: the same tab goes on to KAMI.
      const { id } = b.problem();
      const [{ id: problemTab }] = b.shown();
      const good = browser().state;
      Object.assign(b.state, { page: good.page, answer: good.answer, lands: good.lands });
      const before = b.state.delivered.length;
      await b.kami.retry(id, problemTab);
      assert.equal(b.state.delivered.length, before + 1);
      assert.equal(b.shown().length, 0);
      assert.equal(b.problem(), undefined);
      assert.equal(b.state.badges[1], "");
      assert.equal(b.state.opened.length, 1);
    });
  }

  it("sends nothing when KAMI's tab ended up anywhere but /capture", async () => {
    for (const url of ["https://evil.test/capture", `${KAMI}/login`, ""]) {
      const b = browser({ state: { lands: () => url } });
      await b.kami.savePage(b.tab());
      assert.equal(b.state.delivered.length, 0, url);
      assert.equal(b.problem().kind, "elsewhere");
    }
  });

  for (const startsAfter of [0, 20, 100, 500]) {
    it(`waits for a tab that starts to load after ${startsAfter} ms, as in Firefox`, async () => {
      const b = browser({ state: { startsAfter, loadTakes: 30 } });
      await b.kami.savePage(b.tab());
      assert.equal(b.problem(), undefined);
      assert.equal(b.state.delivered[0].to, `${KAMI}/capture?via=extension`);
      assert.equal(b.listeners.size, 0);
    });

    it(`still sees a hidden address as elsewhere after ${startsAfter} ms`, async () => {
      const b = browser({ state: { startsAfter, loadTakes: 30, lands: () => undefined } });
      await b.kami.savePage(b.tab());
      assert.equal(b.state.delivered.length, 0);
      assert.equal(b.problem().kind, "elsewhere");
    });
  }

  it("retries in a tab that is slow to leave the problem page", async () => {
    const b = browser({ state: { answer: () => false } });
    await b.kami.savePage(b.tab());
    Object.assign(b.state, { answer: () => true, startsAfter: 40, loadTakes: 10 });
    await b.kami.retry(b.problem().id, b.shown()[0].id);
    assert.equal(b.state.delivered.at(-1).to, `${KAMI}/capture?via=extension`);
    assert.equal(b.problem(), undefined);
  });

  it("says KAMI didn't open when the tab never gets anywhere", async () => {
    const b = browser({ state: { loadTakes: 5000 }, timing: { loadMs: 30 } });
    await b.kami.savePage(b.tab());
    assert.equal(b.problem().kind, "unreachable");
  });

  it("stays quiet when KAMI's tab is closed during the handover", async () => {
    for (const how of ["throws", "false"]) {
      const b = browser();
      b.state.answer = () => {
        for (const id of b.state.tabs.keys()) if (id > 1) b.state.tabs.delete(id);
        return how === "throws" ? refuse() : false;
      };
      // The stand-in notes where it delivered; that tab is gone now.
      b.api.scripting.executeScript = async ({ args }) =>
        args.length === 1 ? [{ result: b.state.page() }] : [{ result: b.state.answer() }];
      await b.kami.savePage(b.tab());
      assert.deepEqual(b.shown(), []);
      assert.equal(b.problem(), undefined, how);
      assert.equal(b.state.opened.length, 1, how);
      assert.notEqual(b.state.badges[1], "!", how);
    }
  });

  it("keeps the job when the address must be allowed first, and retries it later", async () => {
    const b = browser({ state: { answer: () => false } });
    await b.kami.savePage(b.tab());
    const { id } = b.problem();
    const problemTab = b.shown()[0].id;
    b.state.answer = () => true;
    b.state.granted.delete("origin");
    assert.equal(await b.kami.retry(id, problemTab), "blocked");
    assert.equal(b.state.optionsOpened, 1);
    assert.equal(b.problem().id, id);
    b.state.granted.add("origin");
    assert.equal(await b.kami.retry(id, problemTab), "started");
    assert.equal(b.problem(), undefined);
    assert.equal(await b.kami.retry(id, problemTab), "gone");
  });

  it("keeps the job until the retry is over, even when it breaks", async () => {
    const b = browser({ state: { answer: () => false } });
    await b.kami.savePage(b.tab());
    const { id } = b.problem();
    const problemTab = b.shown()[0].id;
    const { get } = b.api.storage.sync;
    b.api.storage.sync.get = async () => {
      throw new Error("storage");
    };
    await assert.rejects(b.kami.retry(id, problemTab));
    assert.equal(b.problem().id, id);
    b.api.storage.sync.get = get;
    b.state.answer = () => true;
    assert.equal(await b.kami.retry(id, problemTab), "started");
  });

  it("won't save a different page on a retry", async () => {
    const b = browser({ state: { answer: () => false } });
    await b.kami.savePage(b.tab());
    b.state.page = () => ({ title: "Bank", url: "https://a.example/bank", html: "<p>x</p>" });
    b.state.answer = () => true;
    const before = b.state.delivered.length;
    await b.kami.retry(b.problem().id, b.shown()[0].id);
    assert.equal(b.state.delivered.length, before);
    assert.equal(b.problem().kind, "moved");
    assert.ok(!PROBLEMS.moved.retry);
  });

  it("says so when the tab is gone by the time of a retry", async () => {
    const b = browser({ state: { answer: () => false } });
    await b.kami.savePage(b.tab());
    b.state.tabs.delete(1);
    await b.kami.retry(b.problem().id, b.shown()[0].id);
    assert.equal(b.problem().kind, "closed");
  });

  it("opens nothing when the problem's own tab was closed too", async () => {
    const b = browser({ state: { answer: () => false } });
    await b.kami.savePage(b.tab());
    const { id } = b.problem();
    const problemTab = b.shown()[0].id;
    b.state.tabs.clear();
    await b.kami.retry(id, problemTab);
    assert.equal(b.state.opened.length, 1);
    assert.equal(b.problem(), undefined);
  });

  it("retries once for a double tap", async () => {
    const b = browser({ state: { answer: () => false } });
    await b.kami.savePage(b.tab());
    const { id } = b.problem();
    b.state.answer = () => true;
    const before = b.state.delivered.length;
    await Promise.all([b.kami.retry(id, 101), b.kami.retry(id, 101)]);
    assert.equal(b.state.delivered.length, before + 1);
  });

  it("keeps a limited number of past problems", async () => {
    const b = browser({ state: { page: refuse } });
    for (let i = 0; i < 25; i += 1) await b.kami.savePage(b.tab());
    assert.equal(Object.keys(b.state.session).length, 20);
  });
});

describe("saving open tabs", () => {
  it("explains the permission on a page of its own before asking for it", async () => {
    const b = browser();
    await b.kami.askForTabs(b.tab());
    assert.deepEqual(b.state.opened, ["chrome-extension://kami/tabs.html"]);
    assert.equal(b.state.delivered.length, 0);
    const text = read("tabs.html").replace(/\s+/g, " ");
    assert.match(text, /needs permission to see their addresses and titles/);
    // The request comes from the click itself, or the browser refuses it.
    assert.match(
      read("tabs.js"),
      /"click", async \(\) => \{\s*(\/\/[^\n]*\s*)*const granted = await api\.permissions\.request/,
    );
  });

  it("sends addresses and titles once allowed, and nothing of the pages", async () => {
    const b = browser({ granted: ["tabs"] });
    await b.kami.askForTabs(b.tab());
    const { message } = b.state.delivered[0];
    assert.equal(message.type, "kami:links");
    assert.deepEqual(message.payload, {
      links: [{ url: "https://a.example/post", title: "Post" }],
      leftOut: 0,
      tooLong: 0,
      withLogin: 0,
    });
  });

  it("refuses a private window, whatever was allowed", async () => {
    const b = browser({ granted: ["tabs"] });
    await b.kami.askForTabs({ ...b.tab(), incognito: true });
    assert.equal(b.state.delivered.length, 0);
    assert.equal(b.problem().kind, "privateWindow");
  });

  it("opens the options, not a list, when KAMI's address isn't allowed yet", async () => {
    const b = browser({ granted: ["tabs"] });
    b.state.granted.delete("origin");
    await b.kami.askForTabs(b.tab());
    assert.equal(b.state.optionsOpened, 1);
    assert.deepEqual(b.state.opened, []);
  });

  it("explains the permission again if it was taken back before a retry", async () => {
    const b = browser({ granted: ["tabs"], state: { answer: () => false } });
    await b.kami.askForTabs(b.tab());
    b.state.granted.delete("tabs");
    const problemTab = b.shown()[0].id;
    await b.kami.retry(b.problem().id, problemTab);
    assert.equal(b.state.tabs.get(problemTab).url, "chrome-extension://kami/tabs.html");
    assert.equal(b.state.delivered.length, 1);
  });

  it("says when there is nothing to save, and retries", async () => {
    const b = browser({ granted: ["tabs"] });
    b.state.tabs.get(1).url = "chrome://settings";
    await b.kami.askForTabs(b.tab());
    assert.equal(b.problem().kind, "noTabs");
    b.state.tabs.get(1).url = "https://a.example/post";
    await b.kami.retry(b.problem().id, b.shown()[0].id);
    assert.equal(b.state.delivered.length, 1);
  });
});

describe("handing over inside KAMI's tab", () => {
  /** Just enough of a window for `deliver`, which the browser runs in the page. */
  async function run(onPost, { pathname = "/capture", timeout = 60 } = {}) {
    const listeners = new Set();
    const posted = [];
    const page = {
      location: { pathname, origin: KAMI },
      window: {
        addEventListener: (_, fn) => listeners.add(fn),
        removeEventListener: (_, fn) => listeners.delete(fn),
        postMessage: (data, origin) => {
          posted.push({ data, origin });
          onPost(page, say);
        },
      },
    };
    const say = (data, source = page.window) =>
      queueMicrotask(() => [...listeners].forEach((fn) => fn({ source, data })));
    const saved = { window: globalThis.window, location: globalThis.location };
    Object.assign(globalThis, page);
    try {
      const taken = await deliver({ type: "kami:links" }, timeout);
      return { taken, posted, left: listeners.size };
    } finally {
      Object.assign(globalThis, saved);
    }
  }

  it("knows when KAMI has it, and sends only to KAMI's origin", async () => {
    const { taken, posted, left } = await run((_, say) => say({ type: "kami:received" }));
    assert.equal(taken, true);
    assert.equal(left, 0);
    assert.ok(posted.every((p) => p.origin === KAMI));
  });

  it("answers KAMI's ping when the page was slow to listen", async () => {
    let sends = 0;
    const { taken } = await run((_, say) => {
      sends += 1;
      say({ type: sends < 3 ? "kami:ready" : "kami:received" });
    });
    assert.equal(taken, true);
    assert.equal(sends, 3);
  });

  it("works with an older KAMI, which says nothing and goes to the library", async () => {
    const { taken } = await run((page) => void (page.location.pathname = "/app"), { timeout: 900 });
    assert.equal(taken, true);
  });

  it("gives up when nobody answers, and ignores other windows", async () => {
    const { taken } = await run((_, say) => say({ type: "kami:received" }, { name: "frame" }));
    assert.equal(taken, false);
  });

  it("sends nothing once the tab has left /capture", async () => {
    const { taken, posted } = await run(() => {}, { pathname: "/login" });
    assert.equal(taken, false);
    assert.equal(posted.length, 0);
  });
});

describe("the background script", async () => {
  const { api, state } = browser({ granted: ["tabs"], state: { page: refuse } });
  const events = {};
  const event = (name) => ({ addListener: (fn) => (events[name] = fn) });
  const menus = [];
  api.action.onClicked = event("clicked");
  Object.assign(api.runtime, {
    id: "kami",
    onInstalled: event("installed"),
    onStartup: event("startup"),
    onMessage: event("message"),
  });
  api.contextMenus = {
    onClicked: event("menu"),
    removeAll: async () => void menus.splice(0),
    create: ({ id }) => {
      if (menus.includes(id)) throw new Error(`duplicate id ${id}`);
      menus.push(id);
    },
  };
  globalThis.chrome = api;
  await import("../extension/background.js");
  delete globalThis.chrome;

  const ours = {
    id: "kami",
    url: "chrome-extension://kami/tabs.html",
    tab: { id: 1, windowId: 1 },
  };
  const send = (sender) => {
    let answer;
    const answered = new Promise((resolve) => (answer = resolve));
    return { pending: events.message({ type: "tabs" }, sender, answer), answered };
  };

  it("makes each menu entry once, however often it is asked", async () => {
    await Promise.all([events.installed(), events.startup(), events.installed()]);
    assert.deepEqual(menus, ["kami-save-ask", "kami-save-tabs", "kami-save-link"]);
  });

  it("takes no orders from web pages, or from other extensions", async () => {
    for (const sender of [
      { ...ours, url: "https://evil.example/" },
      { ...ours, url: `${KAMI}/capture` },
      { ...ours, url: undefined },
      { ...ours, id: "another-extension" },
      { ...ours, tab: undefined },
    ]) {
      assert.equal(send(sender).pending, undefined, JSON.stringify(sender));
    }
    assert.equal(state.delivered.length, 0);
  });

  it("does what its own pages ask, and tells them when nothing happened", async () => {
    state.tabs.set(2, { id: 2, index: 1, windowId: 1, url: "https://b.example/", title: "B" });
    const good = send(ours);
    assert.equal(good.pending, true);
    assert.equal(await good.answered, "started");
    assert.equal(state.delivered.length, 1);
    state.granted.delete("origin");
    assert.equal(await send(ours).answered, "blocked");
  });
});
