// Everything the extension does, given the browser's API. `background.js` wires
// it to the buttons and menus; tests pass a stand-in for `api`.
//
// Saving a page:
// 1. Snapshot the tab's DOM (scripts/styles stripped) via activeTab.
// 2. Open `<KAMI>/capture` in a new tab.
// 3. Inject `deliver` there; it answers the page's `kami:ready` pings with the
//    payload via same-window postMessage. Nothing travels in a URL, so long
//    articles aren't truncated.
//
// The protocol lives in src/lib/bookmarklet.ts and src/lib/capture-handoff.ts —
// keep `snapshot` in step with SNAPSHOT_SRC there.
//
// When something fails, the tab that was opened for KAMI shows `problem.html`
// instead, with a Retry. A captured page can be private, so it is never stored:
// retrying reads the page again. What to retry is kept in `storage.session`,
// which stays in memory and is gone when the browser closes.

import {
  CAPTURE_MESSAGE,
  DEFAULT_ORIGIN,
  LINKS_MESSAGE,
  MAX_CAPTURE_HTML,
  isCapturePage,
  isSamePage,
  pickTabs,
} from "./lib.js";

const LOAD_TIMEOUT_MS = 30_000;
const POLL_MS = 250;
/** How long a tab may sit there with no address before we believe that is all. */
const GRACE_MS = 5_000;
const ANSWER_TIMEOUT_MS = 20_000;
const KEPT_PROBLEMS = 20;
const PROBLEM_KEY = "problem:";

/** Runs in the article tab. */
export function snapshot(max) {
  const d = document.documentElement.cloneNode(true);
  d.querySelectorAll("script,style,noscript,iframe,link,template,object,embed").forEach((e) =>
    e.remove(),
  );
  let html = d.outerHTML;
  if (html.length > max) html = html.slice(0, max);
  return { title: document.title || "Untitled", url: location.href, html };
}

/** Runs in the KAMI `/capture` tab (isolated world). True once KAMI has it. */
export function deliver(message, timeoutMs) {
  // The tab may have moved on since it was checked.
  if (location.pathname !== "/capture") return false;
  return new Promise((resolve) => {
    const send = () => window.postMessage(message, location.origin);
    const finish = (taken) => {
      window.removeEventListener("message", onMessage);
      clearInterval(watch);
      clearTimeout(timer);
      resolve(taken);
    };
    const onMessage = (event) => {
      if (event.source !== window || !event.data) return;
      if (event.data.type === "kami:ready") send();
      if (event.data.type === "kami:received") finish(true);
    };
    // A KAMI from before `kami:received` only shows it by going to the library.
    const watch = setInterval(() => {
      if (location.pathname !== "/capture") finish(true);
    }, 200);
    const timer = setTimeout(() => finish(false), timeoutMs);
    window.addEventListener("message", onMessage);
    send();
  });
}

export function createActions(
  api,
  { pollMs = POLL_MS, loadMs = LOAD_TIMEOUT_MS, graceMs = GRACE_MS } = {},
) {
  async function kamiOrigin() {
    const { origin } = await api.storage.sync.get("origin");
    return String(origin || DEFAULT_ORIGIN).replace(/\/+$/, "");
  }

  /** KAMI's origin, or null after sending the reader to the options to allow it. */
  async function allowedOrigin() {
    const origin = await kamiOrigin();
    if (await api.permissions.contains({ origins: [`${origin}/*`] })) return origin;
    await api.runtime.openOptionsPage();
    return null;
  }

  /** A hint on the button; the problem page has the details. */
  async function badge(tabId, title) {
    try {
      await api.action.setBadgeBackgroundColor({ color: "#b3261e", tabId });
      await api.action.setBadgeText({ text: title ? "!" : "", tabId });
      await api.action.setTitle({ title: title || "Save to KAMI", tabId });
    } catch {
      // tab gone
    }
  }

  const pause = () => new Promise((resolve) => setTimeout(resolve, pollMs));

  async function isOpen(tabId) {
    try {
      return Boolean(await api.tabs.get(tabId));
    } catch {
      return false;
    }
  }

  /**
   * Show what went wrong in `job.kamiTabId`, or in a new tab next to the page.
   * Someone who closed KAMI's tab changed their mind: they hear nothing more.
   */
  async function report(kind, job) {
    if (job.kamiTabId != null && !(await isOpen(job.kamiTabId))) return;
    const id = crypto.randomUUID();
    const { kamiTabId, ...kept } = job;
    await api.storage.session.set({ [PROBLEM_KEY + id]: { ...kept, kind, at: Date.now() } });
    await prune();
    const url = api.runtime.getURL(`problem.html?id=${id}`);
    if (job.action !== "tabs") await badge(job.tabId, "KAMI couldn't save this page.");
    if (kamiTabId != null) {
      await api.tabs.update(kamiTabId, { url }).catch(() => {}); // closed just now
      return;
    }
    await api.tabs.create(job.index == null ? { url } : { url, index: job.index + 1 });
  }

  async function prune() {
    const all = Object.entries(await api.storage.session.get(null))
      .filter(([key]) => key.startsWith(PROBLEM_KEY))
      .sort((a, b) => b[1].at - a[1].at);
    const old = all.slice(KEPT_PROBLEMS).map(([key]) => key);
    if (old.length) await api.storage.session.remove(old);
  }

  /** Notes which tabs begin to load. Start it before the tab is opened or sent on. */
  function watchLoads() {
    const loading = new Set();
    const onUpdated = (tabId, change) => {
      if (change.status === "loading") loading.add(tabId);
    };
    api.tabs.onUpdated.addListener(onUpdated);
    return { loading, stop: () => api.tabs.onUpdated.removeListener(onUpdated) };
  }

  /**
   * Wait until the tab has loaded, and return its address, or "" when it is on a
   * site we may not see. Null when it never got there.
   *
   * A new tab has nothing to show yet: Firefox calls it "complete" and leaves
   * the address out, just like a page hidden from us. So no address counts only
   * once the tab has been loading (or had plenty of time to), and still has none
   * a moment later.
   */
  async function loadedAddress(tabId, from, loading) {
    const start = Date.now();
    let hidden = 0;
    while (Date.now() - start < loadMs) {
      const tab = await api.tabs.get(tabId);
      if (tab.status === "loading") loading.add(tabId);
      const address = tab.url || "";
      const settled = tab.status === "complete" && !tab.pendingUrl;
      if (settled && address && address !== from && address !== "about:blank") return address;
      const begun = loading.has(tabId) || Date.now() - start >= graceMs;
      hidden = settled && !address && begun ? hidden + 1 : 0;
      if (hidden > 1) return "";
      await pause();
    }
    return null;
  }

  /** Open KAMI and hand it `message`. Resolves to what went wrong, or null. */
  async function handOver(message, origin, job) {
    const url = `${origin}/capture?via=extension`;
    const loads = watchLoads();
    let address;
    try {
      let from = "";
      if (job.kamiTabId == null) {
        const tab = await api.tabs.create({
          url,
          ...(job.index == null ? {} : { index: job.index + 1 }),
          ...(job.windowId == null ? {} : { windowId: job.windowId }),
        });
        job.kamiTabId = tab.id;
      } else {
        from = (await api.tabs.get(job.kamiTabId)).url || "";
        await api.tabs.update(job.kamiTabId, { url });
      }
      address = await loadedAddress(job.kamiTabId, from, loads.loading);
    } catch {
      return "cancelled"; // they closed the tab
    } finally {
      loads.stop();
    }
    if (address === null) return "unreachable";
    // What we hold can be private (signed-in pages, paywalls, the open tabs):
    // only hand it over if the tab is still on KAMI's /capture — not a sign-in
    // detour or anywhere else it may have been redirected.
    if (!isCapturePage(address, origin)) return "elsewhere";
    try {
      const [injection] = await api.scripting.executeScript({
        target: { tabId: job.kamiTabId },
        func: deliver,
        args: [message, ANSWER_TIMEOUT_MS],
      });
      return injection?.result ? null : "unanswered";
    } catch {
      // The browser's own error page can't be scripted.
      return "unreachable";
    }
  }

  async function finish(message, origin, job) {
    const problem = await handOver(message, origin, job);
    if (problem === "cancelled") return;
    if (problem) await report(problem, job);
    else if (job.action !== "tabs") await badge(job.tabId, "");
  }

  /**
   * Save the page in `tab`. With `ask`, KAMI lets the reader choose a folder and
   * tags first. `again` is the earlier job when retrying. False when nothing
   * was tried, because KAMI's address has to be allowed first.
   */
  async function savePage(tab, { ask = false, again = null } = {}) {
    if (!tab || tab.id == null) return true;
    const origin = await allowedOrigin();
    if (!origin) return false;
    const job = {
      action: ask ? "ask" : "page",
      tabId: tab.id,
      windowId: tab.windowId,
      index: tab.index,
      title: again?.title ?? tab.title ?? "",
      url: again?.url ?? tab.url ?? "",
      kamiTabId: again?.kamiTabId,
    };
    let payload;
    try {
      const [injection] = await api.scripting.executeScript({
        target: { tabId: tab.id },
        func: snapshot,
        args: [MAX_CAPTURE_HTML],
      });
      payload = injection?.result;
    } catch {
      // Browser-internal pages, the extension store, PDFs, etc. On a retry, also
      // a tab that went to another site: that takes our access away.
    }
    if (!payload?.html) {
      await report(again && again.kind !== "unreadable" ? "moved" : "unreadable", job);
      return true;
    }
    if (again?.url && !isSamePage(again.url, payload.url)) {
      await report("moved", job);
      return true;
    }
    job.title = payload.title;
    job.url = payload.url;
    await finish(
      { type: CAPTURE_MESSAGE, payload: ask ? { ...payload, ask: true } : payload },
      origin,
      job,
    );
    return true;
  }

  /**
   * Offer the window's tabs to KAMI, which shows them for review. Without the
   * `tabs` permission it goes to the page that explains it. False as above.
   */
  async function saveTabs(windowId, kamiTabId) {
    const origin = await allowedOrigin();
    if (!origin) return false;
    if (!(await api.permissions.contains({ permissions: ["tabs"] }))) {
      const url = api.runtime.getURL("tabs.html");
      if (kamiTabId == null) await api.tabs.create({ url, windowId });
      else await api.tabs.update(kamiTabId, { url });
      return true;
    }
    const job = { action: "tabs", windowId, kamiTabId };
    const picked = pickTabs(await api.tabs.query({ windowId }), { kamiOrigin: origin, windowId });
    if (picked.links.length === 0) {
      await report("noTabs", job);
      return true;
    }
    await finish({ type: LINKS_MESSAGE, payload: picked }, origin, job);
    return true;
  }

  /** "Save all open tabs…". */
  async function askForTabs(tab) {
    if (tab?.incognito) {
      await report("privateWindow", { action: "tabs" });
      return;
    }
    await saveTabs(tab?.windowId ?? (await api.windows.getLastFocused()).id);
  }

  async function readProblem(id) {
    const key = PROBLEM_KEY + id;
    return (await api.storage.session.get(key))[key] ?? null;
  }

  const retrying = new Set();

  /**
   * Do the failed thing again, in the tab that showed the problem. Answers
   * "started", "blocked" when KAMI's address has to be allowed first, or "gone"
   * when nothing is known about it any more. The record stays until the retry
   * is over, so neither a missing permission nor a stopped worker loses it.
   */
  async function retry(id, kamiTabId) {
    if (retrying.has(id)) return "started"; // a double tap
    retrying.add(id);
    try {
      const job = await readProblem(id);
      if (!job) return "gone";
      const tried = await redo(job, kamiTabId);
      if (!tried) return "blocked";
      await api.storage.session.remove(PROBLEM_KEY + id);
      return "started";
    } finally {
      retrying.delete(id);
    }
  }

  async function redo(job, kamiTabId) {
    if (job.action === "tabs") return saveTabs(job.windowId, kamiTabId);
    let tab;
    try {
      tab = await api.tabs.get(job.tabId);
    } catch {
      await report("closed", { ...job, kamiTabId });
      return true;
    }
    return savePage(tab, { ask: job.action === "ask", again: { ...job, kamiTabId } });
  }

  /** Right-click a link → save it by URL (server-side fetch, like the share sheet). */
  async function saveLink(linkUrl, tab) {
    const origin = await kamiOrigin();
    await api.tabs.create({
      url: `${origin}/share?url=${encodeURIComponent(linkUrl)}`,
      index: tab ? tab.index + 1 : undefined,
    });
  }

  return { askForTabs, kamiOrigin, readProblem, retry, saveLink, savePage, saveTabs };
}
