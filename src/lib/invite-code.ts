import { codeFromInput } from "@/lib/shelf-sharing.ts";

/**
 * The invite being answered, kept for this tab only. It has to survive signing
 * in or up, and must not travel in an address, where servers would log it.
 */
const KEY = "kami-shelf-invite";

export function keepInvite(code: string): void {
  try {
    sessionStorage.setItem(KEY, code);
  } catch {
    // Private mode: the link still works, but not across a sign-in.
  }
}

export function keptInvite(): string | null {
  try {
    return codeFromInput(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function dropInvite(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

/**
 * Take the code out of the page's `#fragment` (clearing it from the address
 * bar), or the one kept if the address has none. A fragment that isn't a code
 * is `bad`, and forgets the one kept: a broken link must not open some other
 * shelf's invite.
 */
export function takeInvite(): { code: string | null; bad: boolean } {
  const { hash, pathname } = window.location;
  if (hash.length <= 1) return { code: keptInvite(), bad: false };
  window.history.replaceState(window.history.state, "", pathname);
  const code = codeFromInput(hash);
  if (code) keepInvite(code);
  else dropInvite();
  return { code, bad: code === null };
}
