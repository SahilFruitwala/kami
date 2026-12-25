import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";
import { StartClient } from "@tanstack/react-start/client";
import { loadAuthProvider, PUBLIC_PATHS } from "@/lib/auth/load-provider.ts";

function start() {
  startTransition(() => {
    hydrateRoot(
      document,
      <StrictMode>
        <StartClient />
      </StrictMode>,
    );
  });
}

// An app page's HTML is a loading screen until Clerk's provider can render, so
// have it in hand first rather than hydrate that screen and then replace it.
if (PUBLIC_PATHS.has(window.location.pathname)) start();
else void loadAuthProvider().then(start, start);
