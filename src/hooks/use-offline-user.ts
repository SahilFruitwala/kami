import { useEffect, useRef, useState } from "react";
import { useClerk, useUser } from "@clerk/tanstack-react-start";
import { authEnabled } from "@/lib/auth/client";
import { readOfflineUser } from "@/lib/pwa/offline-library.ts";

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

/**
 * When Clerk can't be reached, the id of the last user it confirmed on this
 * device (see `offline-library.ts`); null in every other case. This is not a
 * sign-in: use it only to show what the device already holds or to keep
 * something on the device, never to talk to the server.
 */
export function useOfflineUser(): string | null {
  if (!authEnabled) return null;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- authEnabled is constant for the app's lifetime
  return useUnverifiedUser();
}

function useUnverifiedUser(): string | null {
  const { status } = useClerk();
  const { isLoaded, user } = useUser();
  const online = useOnline();
  const [slow, setSlow] = useState(false);
  const [wasOffline, setWasOffline] = useState(false);
  const [hadUser, setHadUser] = useState(false);
  if (!online && !wasOffline) setWasOffline(true);
  if (user && !hadUser) setHadUser(true);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_CHECK_MS);
    return () => clearTimeout(timer);
  }, []);
  // Clerk answered, and its word is final; or someone was here and has signed out.
  if (status === "ready" || user || hadUser) return null;
  // Cut off, Clerk may settle on "nobody" without having asked its servers.
  const cutOff = !online || (isLoaded ? wasOffline : status === "error" || slow);
  return cutOff ? readOfflineUser() : null;
}

/**
 * True when Clerk, cut off from its servers, vouches for `userId` from an old
 * cookie alone although the session it last confirmed here has ended. After a
 * minute or so offline it does that for any cookie left behind, so without
 * this check an expired session would show its library again.
 */
export function useLapsedSession(userId: string | undefined): boolean {
  if (!authEnabled) return false;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- authEnabled is constant for the app's lifetime
  const { status } = useClerk();
  return status === "degraded" && userId !== undefined && readOfflineUser() !== userId;
}
