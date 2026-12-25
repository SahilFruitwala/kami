import { useState, type ComponentProps } from "react";
import { mayRequest, requestsHeld } from "@/lib/auth/session-gate";

/**
 * An image from the signed-in-only `/api/img`. Drawn before Clerk has renewed
 * the session, one that isn't in the browser's cache yet is refused, so it is
 * asked for once more when the session is confirmed.
 */
export function SessionImage({ onError, ...props }: ComponentProps<"img">) {
  const [attempt, setAttempt] = useState(0);
  const [early] = useState(requestsHeld);
  return (
    <img
      key={attempt}
      {...props}
      onError={(event) => {
        if (early && attempt === 0) {
          void Promise.resolve(mayRequest()).then(
            () => setAttempt(1),
            () => {},
          );
        } else onError?.(event);
      }}
    />
  );
}
