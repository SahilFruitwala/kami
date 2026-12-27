import { createRouter, rootRouteId } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { AppErrorComponent } from "@/lib/error-component";
import { PageLoading } from "@/components/page-loading.tsx";
import { routeTree } from "./routeTree.gen";

/** The request's CSP nonce (set by `cspMiddleware` in `src/start.ts`); SSR only. */
function cspNonce(): string | undefined {
  if (typeof window !== "undefined") return undefined;
  try {
    return (getGlobalStartContext() as { cspNonce?: string } | undefined)?.cspNonce;
  } catch {
    return undefined;
  }
}

export function getRouter() {
  const router = createRouter({
    routeTree,
    defaultErrorComponent: AppErrorComponent,
    // Client-only routes render nothing on the server; show a skeleton instead of a blank page.
    defaultPendingComponent: PageLoading,
    defaultPendingMs: 0,
    // And drop it the moment the page is ready; the default holds it for half a second.
    defaultPendingMinMs: 0,
    // Load a route's code when a <Link> to it is hovered or focused, so the
    // click doesn't wait on a chunk download.
    defaultPreload: "intent",
    ssr: { nonce: cspNonce() },
  });
  if (typeof window !== "undefined") markClientOnly(Object.values(router.routesById));
  return router;
}

/**
 * Tell the browser which routes the server left as a loading screen: all but
 * the root and the landing page. Start strips `ssr` from the browser's bundle
 * and hydration only restores it for the path the HTML was rendered for. A
 * static page serves every id of a route like `/collections/$id`
 * (scripts/prerender.mjs), and without this such a route could render before
 * its loading screen was hydrated.
 */
function markClientOnly(routes: { id: string; options: { ssr?: unknown } }[]) {
  for (const route of routes) {
    if (route.id !== rootRouteId && route.id !== "/") route.options.ssr = false;
  }
}
