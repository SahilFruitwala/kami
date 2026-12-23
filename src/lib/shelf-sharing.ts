import type { ActivityAction } from "@/lib/schema.ts";
import type { ShelfTab } from "@/lib/shelves.ts";

/** Shared shelves: limits, codes, names and response types. Client-safe. */

export const MAX_MEMBERS = 20;
export const MAX_SHARED_SHELVES = 20;
export const MAX_SHELF_NAME = 60;

export type ShelfRole = "owner" | "editor";

/** How one member appears to another. Never an email, account id or picture. */
export type ShelfPerson = { name: string; isYou: boolean };

export type SharedShelfSummary = {
  id: string;
  name: string;
  type: ShelfTab;
  role: ShelfRole;
  ownerName: string;
  memberCount: number;
};

export type SharedShelfList = {
  /** Whether this person may make shared shelves. Being invited doesn't need it. */
  canCreate: boolean;
  shelves: SharedShelfSummary[];
};

export type SharedShelfDetail = SharedShelfSummary & {
  itemCount: number;
  members: (ShelfPerson & { id: string; role: ShelfRole; joinedAt: string })[];
  /** The join code. Only the owner is sent it; null for editors and when there is none. */
  code: string | null;
  /** False when the owner's sharing is switched off: only they can see the shelf. */
  sharingOn: boolean;
};

export type ShelfInvite = {
  name: string;
  type: ShelfTab;
  ownerName: string;
  memberCount: number;
  youAppearAs: string;
  /** The shelf's id if you already belong to it. */
  joinedId: string | null;
};

export type ShelfActivity = {
  id: string;
  action: ActivityAction;
  actor: ShelfPerson;
  itemId: string | null;
  itemTitle: string | null;
  detail: string | null;
  at: string;
};

/** On an item's detail: the shared shelf it is on, or null on a personal one. */
export type ItemShelf = {
  id: string;
  name: string;
  role: ShelfRole;
  /** Null when that person's account is gone. */
  addedBy: ShelfPerson | null;
};

const NO_NAME = "A member";

/**
 * The name other members see. Accounts without a real name are stored as
 * "User", or as a username that can be an email address: neither is shown.
 */
export function publicName(name: string | null | undefined): string {
  // Control, zero-width and direction-changing characters: they can make a name
  // look blank, or like someone else's.
  const shown = (name ?? "").replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, "").trim();
  // Compared in a plain form, so a full-width ＠ counts as one.
  const plain = shown.normalize("NFKC").trim().toLowerCase();
  if (!plain || plain === "user" || plain.includes("@")) return NO_NAME;
  return shown.slice(0, 60);
}

/** Crockford's base 32: no I, L, O or U, so a code survives being read aloud. */
export const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 16;
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** The join code in what someone typed or pasted (a code or an invite link), or null. */
export function codeFromInput(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input
    .slice(input.lastIndexOf("#") + 1)
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return CODE.test(code) ? code : null;
}

export function formatJoinCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** The code goes after the `#`: browsers don't send that part to servers or in referrers. */
export function inviteUrl(origin: string, code: string): string {
  return `${origin}/shelves/join#${code}`;
}

/** Who a shelf is shared with, from your side: "You and Bea", "You, Bea and 3 others". */
export function sharedWithText(members: ShelfPerson[]): string {
  const others = members
    .filter((m) => !m.isYou)
    .map((m) => (m.name === NO_NAME ? NO_NAME.toLowerCase() : m.name));
  if (others.length === 0) return "Only you so far";
  if (others.length === 1) return `You and ${others[0]}`;
  if (others.length === 2) return `You, ${others[0]} and ${others[1]}`;
  return `You, ${others[0]} and ${others.length - 1} others`;
}

/** Said before clearing progress that isn't only yours. */
export const sharedProgressNote = (shelfName: string) =>
  `Everyone on “${shelfName}” shares the same progress.`;

/** "just now", "5 minutes ago", "yesterday", then a date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const then = new Date(iso);
  const minutes = Math.floor((now - then.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  const say = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (minutes < 60) return say.format(-minutes, "minute");
  if (minutes < 24 * 60) return say.format(-Math.floor(minutes / 60), "hour");
  if (minutes < 7 * 24 * 60) return say.format(-Math.floor(minutes / (24 * 60)), "day");
  return then.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** "joined Mar 10, 2026", with the time when two people could be mixed up without it. */
export function joinedOn(iso: string, withTime = false): string {
  const at = new Date(iso);
  const date = { year: "numeric", month: "short", day: "numeric" } as const;
  return `joined ${
    withTime
      ? at.toLocaleString(undefined, {
          ...date,
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
        })
      : at.toLocaleDateString(undefined, date)
  }`;
}

/** What a shelf of each type holds, in plain words. */
export const SHELF_THINGS: Record<ShelfTab, string> = {
  movie: "movies",
  tv: "series",
  book: "books",
  wishlist: "wishes",
  place: "places",
  restaurant: "restaurants",
};
