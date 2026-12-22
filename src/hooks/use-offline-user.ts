import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useClerk, useUser } from "@clerk/tanstack-react-start";
import { authEnabled } from "@/lib/auth/client";
import { confirmedOnThisPage, endOfflineUser, readOfflineUser } from "@/lib/pwa/offline-library.ts";
import { clearServiceWorkerUserCache } from "@/lib/pwa/service-worker.ts";

/** How long to wait on a session check before offering the offline list instead. */
const SLOW_CHECK_MS = 8_000;

export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/**
 * Run `action` once the connection has come back and held for a moment.
 * A connection can flicker, or return just as the reader moves on.
 */
export function useOnReconnect(action: () => void, enabled = true): void {
  const latest = useRef(action);
  useEffect(() => {
    latest.current = action;
  });
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const back = () => {
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 1_000);
    };
    const gone = () => clearTimeout(timer);
    window.addEventListener("online", back);
    window.addEventListener("offline", gone);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", back);
      window.removeEventListener("offline", gone);
    };
  }, [enabled]);
}

/** Re-read the kept user this often, so an open screen notices its window ending. */
const RECHECK_MS = 10_000;

function onKeptUserChange(recheck: () => void): () => void {
  const timer = setInterval(recheck, RECHECK_MS);
  // Timers stop while a device sleeps.
  document.addEventListener("visibilitychange", recheck);
  window.addEventListener("storage", recheck);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", recheck);
    window.removeEventListener("storage", recheck);
  };
}

/** `readOfflineUser`, kept current while the page is open. */
function useKeptUser(): string | null {
  return useSyncExternalStore(
    onKeptUserChange,
    () => readOfflineUser(),
    () => null,
  );
}

/** Once access has ended on this device, make that final and delete the kept list. */
function useEndAccess(ended: boolean): void {
  useEffect(() => {
    if (ended && endOfflineUser()) clearServiceWorkerUserCache();
  }, [ended]);
}

export type OfflineAccess = {
  /** Clerk can't be reached, so nobody can be signed in or out for now. */
  cutOff: boolean;
  /** While cut off, the last user confirmed here; null once their time is up. */
  userId: string | null;
};

const REACHABLE: OfflineAccess = { cutOff: false, userId: null };

/**
 * Whether Clerk is out of reach and, if so, the last user it confirmed on this
 * device (see `offline-library.ts`). This is not a sign-in: use it only to show
 * what the device already holds or to keep something on the device, never to
 * talk to the server.
 */
export function useOfflineAccess(): OfflineAccess {
  if (!authEnabled) return REACHABLE;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- authEnabled is constant for the app's lifetime
  return useUnverifiedAccess();
}

function useUnverifiedAccess(): OfflineAccess {
  const { status } = useClerk();
  const { isLoaded, user } = useUser();
  const online = useOnline();
  const kept = useKeptUser();
  const [slow, setSlow] = useState(false);
  const [wasOffline, setWasOffline] = useState(false);
  const [hadUser, setHadUser] = useState(false);
  if (!online && !wasOffline) setWasOffline(true);
  if (user && !hadUser) setHadUser(true);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_CHECK_MS);
    return () => clearTimeout(timer);
  }, []);
  // When Clerk has answered, its word is final; and someone who was here has signed out.
  const settled = status === "ready" || Boolean(user) || hadUser;
  // Cut off, Clerk may settle on "nobody" without having asked its servers.
  const cutOff = !settled && (!online || (isLoaded ? wasOffline : status === "error" || slow));
  useEndAccess(cutOff && !kept);
  return cutOff ? { cutOff, userId: kept } : REACHABLE;
}

/**
 * True when Clerk, cut off from its servers, vouches for `userId` from an old
 * cookie alone although their time on this device is up. After a minute or so
 * offline it does that for any cookie left behind, so without this check an
 * ended session would show its library again.
 *
 * Clerk can also report `degraded` for a passing token error and stay there, so
 * a page it has already confirmed carries on for as long as it is online.
 */
export function useLapsedSession(userId: string | undefined): boolean {
  if (!authEnabled) return false;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- authEnabled is constant for the app's lifetime
  return useLapsed(userId);
}

function useLapsed(userId: string | undefined): boolean {
  const { status } = useClerk();
  const online = useOnline();
  const kept = useKeptUser();
  const lapsed =
    status === "degraded" &&
    userId !== undefined &&
    kept !== userId &&
    !(online && confirmedOnThisPage(userId));
  useEndAccess(lapsed);
  return lapsed;
}
