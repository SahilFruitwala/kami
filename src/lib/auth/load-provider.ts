import { lazy, type ComponentType, type ReactNode } from "react";

type Provider = ComponentType<{ children: ReactNode }>;

/**
 * Pages that never read the session. They render without Clerk, so the landing
 * page paints before Clerk's provider (~90 kB gzipped) and scripts are fetched.
 */
export const PUBLIC_PATHS: ReadonlySet<string> = new Set(["/", "/privacy", "/support"]);

let loaded: Provider | null = null;

export const loadAuthProvider = () =>
  import("./provider").then((m) => {
    loaded = m.AuthProvider;
    return { default: m.AuthProvider };
  });

const LazyAuthProvider = lazy(loadAuthProvider);

/**
 * The provider itself once it is here: a lazy one always shows its fallback
 * first, and React then keeps that up for 300 ms. Hold on to the answer, since
 * swapping one for the other would remount the page.
 */
export const currentAuthProvider = (): Provider => loaded ?? LazyAuthProvider;
