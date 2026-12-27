import { createContext, useContext } from "react";
import { useUser } from "@clerk/tanstack-react-start";
import { authEnabled } from "./client";

/** Normalized user shape used across the app, auth on or off. */
export type AppUser = {
  id: string;
  displayName: string | null;
  primaryEmail: string | null;
  profileImageUrl: string | null;
  /** True when this is the sandbox/dev fallback (auth not configured). */
  isDevFallback: boolean;
};

/**
 * Stable fallback user, used ONLY when auth is disabled
 * (`VITE_AUTH_ENABLED=false`).
 */
const DEV_USER: AppUser = {
  id: "dev-user",
  displayName: "Dev User",
  primaryEmail: "dev@example.com",
  profileImageUrl: null,
  isDevFallback: true,
};

/** The name to show for a Clerk user: their full name, else their username. */
export function displayNameOf(user: {
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
}): string | null {
  return (
    user.fullName?.trim() ||
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.username?.trim() ||
    null
  );
}

/**
 * Who a page is shown to while Clerk is still loading: the last user it
 * confirmed on this device. Provided by `AppGate` alone, so nothing outside it
 * (sign-in, joining a shelf, saving a share) takes this for a session.
 */
export const ExpectedUser = createContext<AppUser | null>(null);

/** `useCurrentUserState()` result: the user plus the session-loading flag. */
type CurrentUserState = {
  /** The user — `null` BOTH while the session loads and when signed out. */
  user: AppUser | null;
  /** True while the session is still resolving — don't treat `user: null` as signed out yet. */
  isPending: boolean;
};

/**
 * Current user + loading state from Clerk.
 * Protect a route by waiting out `isPending` before acting on `user`.
 */
export function useCurrentUserState(): CurrentUserState {
  if (!authEnabled) return { user: DEV_USER, isPending: false };
  // eslint-disable-next-line react-hooks/rules-of-hooks -- authEnabled is constant for the app's lifetime
  const { isLoaded, user } = useUser();
  // eslint-disable-next-line react-hooks/rules-of-hooks -- as above
  const expected = useContext(ExpectedUser);
  if (!isLoaded && expected) return { user: expected, isPending: false };
  return {
    user: user
      ? {
          id: user.id,
          displayName: displayNameOf(user),
          primaryEmail: user.primaryEmailAddress?.emailAddress ?? null,
          profileImageUrl: user.imageUrl ?? null,
          isDevFallback: false,
        }
      : null,
    isPending: !isLoaded,
  };
}

/**
 * Convenience view of `useCurrentUserState().user` for display.
 * NOTE: `null` means *loading OR signed out* — for redirects/guards use
 * `useCurrentUserState()` and check `isPending`.
 */
export function useCurrentUser(): AppUser | null {
  return useCurrentUserState().user;
}
