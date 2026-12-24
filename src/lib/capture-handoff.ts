import { CAPTURE_MESSAGE, parseCapturePayload, type BookmarkletPayload } from "./bookmarklet.ts";
import { isHttpUrl } from "./safe-url.ts";

/**
 * What `/capture` accepts, and from whom. Two messages:
 *
 * - `kami:capture`: one page with its HTML, from the bookmarklet (our opener)
 *   or the extension (our own window). Saved on arrival, unless `ask` is set.
 * - `kami:links`: addresses and titles of open tabs, from the extension only.
 *   They are shown for review, and nothing is saved without a tap.
 */
export const LINKS_MESSAGE = "kami:links";

/** Same as the bulk save's limit; the extension sends no more than this. */
export const MAX_HANDOFF_LINKS = 50;
/** A list longer than this didn't come from our extension. */
const MAX_LIST = 1000;
const MAX_URL = 2000;
const MAX_TITLE = 300;

export type LinksPayload = {
  links: { url: string; title: string }[];
  /** Tabs beyond the limit, which were not sent or not kept. */
  leftOut: number;
  /** Tabs left out because the address is too long to save. */
  tooLong: number;
  /** Tabs left out because the address carries a user name or password. */
  withLogin: number;
};

/** A count from outside: a sensible number, or none. */
const counted = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? Math.min(value, 10_000)
    : 0;

/** Titles are other sites' text: one line, no control characters, never HTML. */
function plainTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .slice(0, MAX_TITLE * 4)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, MAX_TITLE);
}

/**
 * Keep only web addresses, once each. Anything that isn't a plain list of
 * them makes the whole message invalid; a single odd entry is just dropped.
 */
export function parseLinksPayload(raw: unknown, ownOrigin: string): LinksPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const { links, ...said } = raw as Record<string, unknown>;
  if (!Array.isArray(links) || links.length === 0 || links.length > MAX_LIST) return null;

  const kept = new Map<string, { url: string; title: string }>();
  let tooLong = 0;
  let withLogin = 0;
  for (const entry of links) {
    if (!entry || typeof entry !== "object") continue;
    const { url, title } = entry as { url?: unknown; title?: unknown };
    if (typeof url !== "string" || !isHttpUrl(url)) continue;
    const parsed = new URL(url);
    if (parsed.origin === ownOrigin) continue;
    // Never pass a password on to the server, or into the library.
    if (parsed.username || parsed.password) {
      withLogin += 1;
      continue;
    }
    if (parsed.href.length > MAX_URL) {
      tooLong += 1;
      continue;
    }
    if (kept.has(parsed.href)) continue;
    kept.set(parsed.href, { url: parsed.href, title: plainTitle(title) });
  }
  if (kept.size === 0) return null;
  return {
    links: [...kept.values()].slice(0, MAX_HANDOFF_LINKS),
    leftOut: counted(said.leftOut) + Math.max(0, kept.size - MAX_HANDOFF_LINKS),
    tooLong: counted(said.tooLong) + tooLong,
    withLogin: counted(said.withLogin) + withLogin,
  };
}

export type Handoff =
  { kind: "page"; payload: BookmarkletPayload } | { kind: "links"; payload: LinksPayload };

/**
 * Accept a handoff only from a sender allowed to vouch for it:
 * - our own window (extension content script / same-origin code);
 * - for a page, also whoever opened us (bookmarklet), and only for its own
 *   origin — so a random site can't push content claiming to be another site.
 *   A list of links names other sites by nature, so an opener can't send one.
 */
export function acceptHandoff(
  event: Pick<MessageEvent, "data" | "origin" | "source">,
  own: { window: unknown; origin: string; opener: unknown },
): Handoff | null {
  const data = event.data as { type?: unknown; payload?: unknown } | null;
  if (!data || typeof data !== "object") return null;
  const fromSelf = event.source === own.window && event.origin === own.origin;

  if (data.type === LINKS_MESSAGE) {
    if (!fromSelf) return null;
    const payload = parseLinksPayload(data.payload, own.origin);
    return payload && { kind: "links", payload };
  }
  if (data.type !== CAPTURE_MESSAGE) return null;
  const payload = parseCapturePayload(data.payload);
  if (!payload) return null;
  if (fromSelf) return { kind: "page", payload };
  if (!own.opener || event.source !== own.opener) return null;
  try {
    return new URL(payload.url).origin === event.origin ? { kind: "page", payload } : null;
  } catch {
    return null;
  }
}
