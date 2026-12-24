import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CAPTURE_READY, CAPTURE_RECEIVED } from "@/lib/bookmarklet.ts";
import { acceptHandoff, type Handoff } from "@/lib/capture-handoff.ts";
import { stashCapturePayload, stashLinksPayload } from "@/lib/session-article.ts";

export const Route = createFileRoute("/capture")({
  ssr: false,
  component: CapturePage,
});

const WAIT_MS = 15_000;
const PING_MS = 300;

type Status = "waiting" | "received" | "failed" | "timeout";

function CapturePage() {
  const navigate = Route.useNavigate();
  const [status, setStatus] = useState<Status>("waiting");

  useEffect(() => {
    function finish(handoff: Handoff) {
      const stashed =
        handoff.kind === "links"
          ? stashLinksPayload(handoff.payload)
          : stashCapturePayload(handoff.payload);
      if (!stashed) {
        setStatus("failed");
        return;
      }
      setStatus("received");
      void navigate({ to: "/app", replace: true });
    }

    let done = false;
    const opener = window.opener as Window | null;

    function onMessage(event: MessageEvent) {
      if (done) return;
      const handoff = acceptHandoff(event, {
        window,
        origin: window.location.origin,
        opener: window.opener,
      });
      if (!handoff) return;
      done = true;
      cleanup();
      // Tell the bookmarklet or the extension to stop, then sever the opener link.
      try {
        if (opener && event.source === opener) {
          opener.postMessage({ type: CAPTURE_RECEIVED }, event.origin);
        } else {
          window.postMessage({ type: CAPTURE_RECEIVED }, window.location.origin);
        }
      } catch {
        // opener navigated away / closed
      }
      try {
        window.opener = null;
      } catch {
        // read-only in some browsers
      }
      finish(handoff);
    }

    function ping() {
      // `kami:ready` carries no data, so "*" is safe for the opener ping —
      // the payload itself is only accepted per `acceptHandoff`.
      try {
        opener?.postMessage({ type: CAPTURE_READY }, "*");
      } catch {
        // cross-origin opener gone
      }
      window.postMessage({ type: CAPTURE_READY }, window.location.origin);
    }

    window.addEventListener("message", onMessage);
    ping();
    const interval = window.setInterval(ping, PING_MS);
    const timeout = window.setTimeout(() => {
      if (done) return;
      cleanup();
      setStatus("timeout");
    }, WAIT_MS);

    function cleanup() {
      window.removeEventListener("message", onMessage);
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    }
    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-paper px-6 text-ink">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
        <p className="font-display text-2xl tracking-tight">Kami</p>
        {status === "waiting" || status === "received" ? (
          <p className="text-sm text-ink-muted" role="status" aria-live="polite">
            {status === "waiting" ? "Receiving from your browser…" : "Got it — opening KAMI…"}
          </p>
        ) : (
          <>
            <p className="text-sm text-ink-muted" role="alert">
              {status === "timeout"
                ? "Nothing arrived. Some sites block the pop-up handoff — try the KAMI browser extension, or copy the article and use Paste article."
                : "Could not read the captured page. Try again, or copy the article and use Paste article."}
            </p>
            <Link
              to="/app"
              className="rounded-full bg-hanko px-5 py-2.5 text-sm font-medium text-paper hover:bg-shu"
            >
              Go to KAMI
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
