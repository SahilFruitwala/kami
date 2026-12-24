// What the extension decides, without the browser in the way, so it can be
// tested in Node (tests/extension.test.mjs). No imports from the app: this
// folder is loaded as it is.

export const DEFAULT_ORIGIN = "https://kami.simplystupidapps.com";

/** Message names shared with KAMI: src/lib/bookmarklet.ts and capture-handoff.ts. */
export const CAPTURE_MESSAGE = "kami:capture";
export const LINKS_MESSAGE = "kami:links";

export const MAX_CAPTURE_HTML = 1_400_000;
/** The most links KAMI saves at once. */
export const MAX_TABS = 50;
/** The longest address KAMI saves. */
export const MAX_URL = 2000;

/**
 * The tabs worth offering: web pages in one ordinary window, once each, and not
 * KAMI itself. Private tabs are never included, whatever window was asked for.
 * Counts what it leaves out, by reason, so KAMI can say so.
 */
export function pickTabs(tabs, { kamiOrigin, windowId }) {
  const seen = new Map();
  const tooLong = new Set();
  const withLogin = new Set();
  for (const tab of [...tabs].sort((a, b) => a.index - b.index)) {
    if (tab.windowId !== windowId || tab.incognito || tab.hidden) continue;
    let url;
    try {
      url = new URL(tab.url);
    } catch {
      continue; // no address, or none we may read
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (url.origin === kamiOrigin || seen.has(url.href)) continue;
    if (url.username || url.password) {
      withLogin.add(url.href);
      continue;
    }
    if (url.href.length > MAX_URL) {
      tooLong.add(url.href);
      continue;
    }
    seen.set(url.href, { url: url.href, title: String(tab.title || "") });
  }
  const all = [...seen.values()];
  return {
    links: all.slice(0, MAX_TABS),
    leftOut: Math.max(0, all.length - MAX_TABS),
    tooLong: tooLong.size,
    withLogin: withLogin.size,
  };
}

/** True only for KAMI's own `/capture`; anywhere else gets nothing. */
export function isCapturePage(address, kamiOrigin) {
  try {
    const url = new URL(address);
    return url.origin === kamiOrigin && url.pathname === "/capture";
  } catch {
    return false;
  }
}

/** The same page, ignoring where on it the reader is. */
export function isSamePage(a, b) {
  try {
    const [left, right] = [new URL(a), new URL(b)];
    left.hash = right.hash = "";
    return left.href === right.href;
  } catch {
    return false;
  }
}

/** What went wrong, in words, and what can be done about it. */
export const PROBLEMS = {
  unreadable: {
    title: "KAMI can't read this page",
    text: "Browsers keep extensions out of their own pages, extension stores and some PDFs. You can still copy the page's link and paste it into KAMI.",
    retry: true,
  },
  unreachable: {
    title: "KAMI didn't open",
    text: "Nothing was saved. Check your internet connection and the KAMI address in the options, then retry.",
    retry: true,
    options: true,
  },
  elsewhere: {
    title: "KAMI opened a different page",
    text: "This usually means you're signed out. Nothing was sent. Sign in to KAMI, then retry.",
    retry: true,
    signIn: true,
  },
  unanswered: {
    title: "KAMI didn't take it",
    text: "KAMI opened, but didn't answer in time. Retry; if it keeps happening, this KAMI may be older than the extension.",
    retry: true,
  },
  moved: {
    title: "That page has changed",
    text: "The tab now shows something else, so there is nothing to retry. Open the page again and click the KAMI button there.",
  },
  closed: {
    title: "That tab is closed",
    text: "Open the page again and click the KAMI button there.",
  },
  noTabs: {
    title: "No tabs to save",
    text: "Besides KAMI itself, this window has no web pages with an address KAMI can save.",
    retry: true,
  },
  privateWindow: {
    title: "Private windows stay private",
    text: "KAMI doesn't list the tabs of a private window. To save one page from it, click the KAMI button on that page.",
  },
  expired: {
    title: "This message is out of date",
    text: "Go back to the page you wanted to save and click the KAMI button there.",
  },
};
