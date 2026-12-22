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

/** Take the code out of the page's `#fragment` (clearing it from the address bar), or the one kept. */
export function takeInvite(): string | null {
  const code = window.location.hash.length > 1 ? codeFromInput(window.location.hash) : null;
  if (window.location.hash) {
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }
  if (code) keepInvite(code);
  return code ?? keptInvite();
}
