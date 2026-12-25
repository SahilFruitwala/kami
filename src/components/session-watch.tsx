import { useEffect, useRef } from "react";
import { useRouter } from "@tanstack/react-router";
import { useClerk, useSession } from "@clerk/tanstack-react-start";
import { libraryApi } from "@/lib/api/library";
import { authEnabled } from "@/lib/auth/client";
import { sessionSettled } from "@/lib/auth/session-gate";
import { displayNameOf } from "@/lib/auth/use-current-user";
import { close as closePlayer, writeLastArticleId } from "@/lib/narration-player.ts";
import {
  forgetOfflineUser,
  lastOfflineUser,
  readOfflineLibrary,
  readOfflineUser,
  rememberOfflineUser,
} from "@/lib/pwa/offline-library.ts";
import { cacheLoadedAssets, clearServiceWorkerUserCache } from "@/lib/pwa/service-worker.ts";
import { dropLinksOnSignOut } from "@/lib/session-article.ts";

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

/** How often an open page renews the offline window (see `OFFLINE_WINDOW_MS`). */
const RENEW_EVERY_MS = 15 * 60 * 1000;

/** Fetch the list for the worker to keep, when it holds none for this user. */
async function keepList(userId: string): Promise<void> {
  if (!(await readOfflineLibrary(userId))) await libraryApi.page({ userId });
}

function Watch() {
  const clerk = useClerk();
  // Only a "ready" Clerk has heard from its servers; offline it may guess from a cookie.
  const confirmed = clerk.status === "ready";
  const { isLoaded, session } = useSession();
  const router = useRouter();
  const userId = session?.user?.id ?? null;
  const name = session?.user ? displayNameOf(session.user) : null;
  const until = session ? Math.min(session.expireAt.getTime(), session.abandonAt.getTime()) : 0;

  // First of the effects here, and before any page's: requests they make go straight out.
  useEffect(() => {
    if (isLoaded) sessionSettled(userId);
  }, [isLoaded, userId]);

  const seen = useRef<string | null>(null);
  useEffect(() => {
    // A user who was here on this page and no longer is has signed out, whatever Clerk's status.
    const left = seen.current !== null && seen.current !== userId;
    if (!isLoaded) return;
    dropLinksOnSignOut(seen.current, userId);
    seen.current = userId;
    if (!confirmed && !left) return;
    const last = lastOfflineUser();
    if (left || !userId || (last !== null && last !== userId)) {
      closePlayer();
      clearServiceWorkerUserCache();
      forgetOfflineUser();
      writeLastArticleId(null);
    }
  }, [confirmed, isLoaded, userId]);

  useEffect(() => {
    if (!confirmed || !userId) return;
    const renew = () => {
      const ended = lastOfflineUser() === userId && readOfflineUser() === null;
      const renewed = rememberOfflineUser(
        userId,
        until,
        clerk.status,
        navigator.onLine,
        Date.now(),
        name,
      );
      // Another tab may have deleted the list when the window ended.
      if (renewed && ended) void keepList(userId).catch(() => {});
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") renew();
    };
    renew();
    const timer = setInterval(renew, RENEW_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", renew);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", renew);
    };
  }, [clerk, confirmed, userId, until, name]);

  useEffect(() => {
    if (!confirmed || !userId) return;
    // Once the page has settled, so it never competes with what the reader is doing.
    const timer = setTimeout(() => {
      void Promise.all(OFFLINE_ROUTES.map((to) => router.preloadRoute({ to })))
        .then(cacheLoadedAssets)
        // On a first visit the list was read before the worker was in charge.
        .then(() => keepList(userId))
        .catch(() => {});
    }, 2_000);
    return () => clearTimeout(timer);
  }, [confirmed, userId, router]);

  return null;
}
