import { clerkMiddleware } from "@clerk/tanstack-react-start/server";
import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { contentSecurityPolicy, newCspNonce } from "@/lib/csp";

/**
 * Per-request CSP nonce. The nonce rides the start context to `getRouter`
 * (`ssr.nonce`), which stamps it on every inline script the page emits; the
 * matching policy is attached to HTML responses here. Production only — Vite's
 * dev server injects its own un-nonced inline scripts.
 */
const cspMiddleware = createMiddleware().server(async ({ next }) => {
  // Rendered once at build time: scripts/prerender.mjs writes this page's policy.
  const cspNonce = process.env.KAMI_PRERENDER === "1" ? undefined : newCspNonce();
  const result = await next({ context: { cspNonce } });
  const type = result.response.headers.get("content-type") ?? "";
  if (cspNonce && import.meta.env.PROD && type.includes("text/html")) {
    result.response.headers.set("content-security-policy", contentSecurityPolicy(cspNonce));
  }
  return result;
});

/**
 * Origin/Fetch-Metadata CSRF check for the JSON API (`/api/*`). Defense in
 * depth on top of `assertSameSiteRequest` + the JSON content-type check in
 * `src/server/http.ts`. Page navigations are not filtered.
 */
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => {
    if (ctx.handlerType === "serverFn") return true;
    // Bearer-token clients (the mobile app) aren't CSRF-able: a cross-site
    // browser request can't set `Authorization` without a CORS preflight, and
    // the token itself is verified by Clerk. Cookie-auth requests stay checked.
    if (/^Bearer\s+\S/i.test(ctx.request.headers.get("authorization") ?? "")) return false;
    const path = new URL(ctx.request.url).pathname;
    return path.startsWith("/api/");
  },
});

/**
 * Clerk checks the session for the API only. Pages are the same for everyone
 * (nothing on them is rendered for a user), and running it on a page load would
 * send a returning visitor through a redirect to Clerk and back before the
 * first byte; the browser refreshes its own session once Clerk has loaded.
 */
const authMiddleware = createMiddleware().server((ctx) => {
  const { pathname } = new URL(ctx.request.url);
  const needsSession = ctx.handlerType === "serverFn" || pathname.startsWith("/api/");
  if (!needsSession || pathname === "/api/warm") return ctx.next();
  return clerkMiddleware().options.server!(ctx as never) as never;
});

export const startInstance = createStart(() => {
  return {
    defaultSsr: false,
    requestMiddleware: [cspMiddleware, csrfMiddleware, authMiddleware],
  };
});
