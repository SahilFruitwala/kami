import { createRouter } from "@tanstack/react-router";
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
  return createRouter({
    routeTree,
    defaultErrorComponent: AppErrorComponent,
    // Client-only routes render nothing on the server; show a skeleton instead of a blank page.
    defaultPendingComponent: PageLoading,
    defaultPendingMs: 0,
    // Load a route's code when a <Link> to it is hovered or focused, so the
    // click doesn't wait on a chunk download.
    defaultPreload: "intent",
    ssr: { nonce: cspNonce() },
  });
}
