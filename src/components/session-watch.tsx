import { useEffect, useRef } from "react";
import { useRouter } from "@tanstack/react-router";
import { useClerk, useSession } from "@clerk/tanstack-react-start";
import { libraryApi } from "@/lib/api/library";
import { authEnabled } from "@/lib/auth/client";
import { close as closePlayer, writeLastArticleId } from "@/lib/narration-player.ts";
import {
  forgetOfflineUser,
  lastOfflineUser,
  readOfflineLibrary,
  rememberOfflineUser,
} from "@/lib/pwa/offline-library.ts";
import { cacheLoadedAssets, clearServiceWorkerUserCache } from "@/lib/pwa/service-worker.ts";

/**
 * Mounted once beside every page that uses Clerk. Keeps what this device holds
 * for offline use tied to the session: remembered while Clerk confirms a user,
 * dropped as soon as it says nobody (or somebody else) is signed in, on
 * whichever page that comes to light.
 */
export function SessionWatch() {
  return authEnabled ? <Watch /> : null;
}

/** Page code worth having offline: where the app opens, and the share confirm. */
const OFFLINE_ROUTES = ["/app", "/library", "/read", "/share"] as const;

function Watch() {
  // Only a "ready" Clerk has heard from its servers; offline it may guess from a cookie.
  const confirmed = useClerk().status === "ready";
  const { isLoaded, session } = useSession();
  const router = useRouter();
  const userId = session?.user?.id ?? null;
  const until = session ? Math.min(session.expireAt.getTime(), session.abandonAt.getTime()) : 0;

  const seen = useRef<string | null>(null);
  useEffect(() => {
    // A user who was here on this page and no longer is has signed out, whatever Clerk's status.
    const left = seen.current !== null && seen.current !== userId;
    if (!isLoaded) return;
    seen.current = userId;
    if (!confirmed && !left) return;
    const last = lastOfflineUser();
    if (left || !userId || (last !== null && last !== userId)) {
      closePlayer();
      clearServiceWorkerUserCache();
      forgetOfflineUser();
      writeLastArticleId(null);
    }
    if (userId && confirmed) rememberOfflineUser(userId, until);
  }, [confirmed, isLoaded, userId, until]);

  useEffect(() => {
    if (!confirmed || !userId) return;
    // Once the page has settled, so it never competes with what the reader is doing.
    const timer = setTimeout(() => {
      void Promise.all(OFFLINE_ROUTES.map((to) => router.preloadRoute({ to })))
        .then(cacheLoadedAssets)
        .then(async () => {
          // On a first visit the list was read before the worker was in charge.
          if (!(await readOfflineLibrary(userId))) await libraryApi.page({ userId });
        })
        .catch(() => {});
    }, 2_000);
    return () => clearTimeout(timer);
  }, [confirmed, userId, router]);

  return null;
}
