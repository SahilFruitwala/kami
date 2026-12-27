/**
 * Fetching ahead, so the next step doesn't start from nothing. All of it is
 * optional: every failure is ignored, and the real request happens regardless.
 */

/** Set by vite.config.ts: Clerk's two scripts, or none when they can't be known at build time. */
declare const __CLERK_SCRIPTS__: string[];

export const clerkScripts: readonly string[] =
  typeof __CLERK_SCRIPTS__ === "undefined" ? [] : __CLERK_SCRIPTS__;

/** Start downloading Clerk; its own <script> tags then find it in the cache. */
export function preloadClerkScripts(): void {
  for (const href of clerkScripts) {
    if (document.querySelector(`link[href="${href}"]`)) continue;
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "script";
    link.crossOrigin = "anonymous";
    link.href = href;
    document.head.append(link);
  }
}

/** Wakes the server: pages come from the CDN and never touch it. App pages ask in their HTML. */
export const WARM_URL = "/api/warm";

/** The same from the landing page, for a reader about to open the app. */
export function warmServer(): void {
  void fetch(WARM_URL, { credentials: "same-origin" }).catch(() => {});
}

/** Run `work` when the page has nothing better to do; returns a cancel function. */
export function whenIdle(work: () => void): () => void {
  // Safari has no requestIdleCallback.
  if (typeof window.requestIdleCallback !== "function") {
    const timer = setTimeout(work, 1_000);
    return () => clearTimeout(timer);
  }
  const id = window.requestIdleCallback(work, { timeout: 3_000 });
  return () => window.cancelIdleCallback(id);
}
