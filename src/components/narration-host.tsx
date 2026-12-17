import { useEffect, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Pause, Play, RotateCcw, RotateCw, X } from "lucide-react";
import { useCurrentUserState } from "@/lib/auth/use-current-user.ts";
import {
  audioEvents,
  close,
  hidesMiniBar,
  registerAudio,
  saveOnLeave,
  SKIP_SECONDS,
  skip,
  toggle,
  useNarrationPlayer,
} from "@/lib/narration-player.ts";
import { pendingSyncCount, subscribeSyncQueues } from "@/lib/sync-queue.ts";

/**
 * Mounted once at the root: owns the app's single `<audio>` and, when an
 * article is loaded and its reader isn't on screen, a mini bar. On the reader
 * page the full player bar (a view over the same store) shows instead.
 */
export function NarrationHost() {
  const src = useNarrationPlayer((s) => s.src);
  const articleId = useNarrationPlayer((s) => s.articleId);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    window.addEventListener("pagehide", saveOnLeave);
    const onHidden = () => document.visibilityState === "hidden" && saveOnLeave();
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", saveOnLeave);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);

  return (
    <>
      <audio
        ref={registerAudio}
        src={src ?? undefined}
        preload="metadata"
        onLoadedMetadata={(e) => audioEvents.onLoadedMetadata(e.currentTarget)}
        onTimeUpdate={(e) => audioEvents.onTimeUpdate(e.currentTarget)}
        onSeeked={(e) => audioEvents.onSeeked(e.currentTarget)}
        onPlay={audioEvents.onPlay}
        onPause={audioEvents.onPause}
        onEnded={audioEvents.onEnded}
        onError={(e) => void audioEvents.onError(e.currentTarget)}
      />
      {/* Clerk only exists past the landing page; a player can't be loaded before that. */}
      {articleId && pathname !== "/" ? <SignedOutStop /> : null}
      {articleId && !hidesMiniBar(pathname) ? <MiniBar /> : null}
    </>
  );
}

/** Stops the audio if the session ends. */
function SignedOutStop() {
  const { user, isPending } = useCurrentUserState();
  const signedOut = !isPending && !user;
  useEffect(() => {
    if (signedOut) close();
  }, [signedOut]);
  return null;
}

/** True while the app-shell offline/sync pill is showing, so the bar can sit above it. */
function useSyncPillVisible(): boolean {
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const [pending, setPending] = useState(pendingSyncCount);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const unsub = subscribeSyncQueues(setPending);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      unsub();
    };
  }, []);
  return !online || pending > 0;
}

function MiniBar() {
  const articleId = useNarrationPlayer((s) => s.articleId);
  const title = useNarrationPlayer((s) => s.title);
  const src = useNarrationPlayer((s) => s.src);
  const playing = useNarrationPlayer((s) => s.playing);
  const time = useNarrationPlayer((s) => s.time);
  const duration = useNarrationPlayer((s) => s.duration);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const readingId = useRouterState({
    select: (s): string => String((s.location.search as Record<string, unknown>).id ?? ""),
  });
  const navigate = useNavigate();
  const pillVisible = useSyncPillVisible();

  // The reader page shows the full player for its own article.
  if (!articleId || (pathname === "/read" && readingId === articleId)) return null;

  const pct = duration > 0 ? Math.min(100, (time / duration) * 100) : 0;
  return (
    <div
      role="region"
      aria-label="Now playing"
      className={`g-bar-in fixed inset-x-2 z-40 overflow-hidden rounded-2xl bg-surface/95 shadow-[var(--shadow-raised)] backdrop-blur-xl lg:inset-x-auto lg:left-1/2 lg:w-[28rem] lg:-translate-x-1/2 ${
        pillVisible
          ? "bottom-[calc(7rem+env(safe-area-inset-bottom))]"
          : "bottom-[calc(3.5rem+env(safe-area-inset-bottom))]"
      } lg:bottom-4`}
    >
      <div className="flex items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          onClick={() => void navigate({ to: "/read", search: { id: articleId } })}
          aria-label={`Open article: ${title}`}
          className="min-h-10 min-w-0 flex-1 truncate rounded-lg px-2 text-left font-sans text-sm font-medium text-ink hover:bg-paper-warm"
        >
          {title}
        </button>
        <button
          type="button"
          onClick={() => skip(-SKIP_SECONDS)}
          disabled={!src}
          aria-label={`Back ${SKIP_SECONDS} seconds`}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-paper-warm hover:text-ink disabled:opacity-50"
        >
          <RotateCcw className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={toggle}
          disabled={!src}
          aria-label={playing ? "Pause" : "Play"}
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-hanko text-paper transition-colors hover:bg-shu disabled:opacity-50"
        >
          {playing ? (
            <Pause className="size-5" aria-hidden="true" />
          ) : (
            <Play className="size-5 translate-x-px" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => skip(SKIP_SECONDS)}
          disabled={!src}
          aria-label={`Forward ${SKIP_SECONDS} seconds`}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-paper-warm hover:text-ink disabled:opacity-50"
        >
          <RotateCw className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={close}
          aria-label="Close player"
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-paper-warm hover:text-ink"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="h-0.5 bg-line" aria-hidden="true">
        <div className="h-full bg-hanko" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
