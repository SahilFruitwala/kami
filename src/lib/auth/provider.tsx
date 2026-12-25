import type { ReactNode } from "react";
import { ClerkProvider } from "@clerk/tanstack-react-start";
import { SessionWatch } from "@/components/session-watch.tsx";
import { authEnabled } from "./client";
import { holdRequests } from "./session-gate";

// Before anything can render: `SessionWatch` lets requests through once Clerk has answered.
if (typeof window !== "undefined" && authEnabled) holdRequests();

/**
 * App-wide Clerk provider mounted once in `src/routes/__root.tsx` inside `<body>`.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <ClerkProvider>
      <SessionWatch />
      {children}
    </ClerkProvider>
  );
}
