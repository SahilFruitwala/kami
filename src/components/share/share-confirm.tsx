import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { CardPage } from "@/components/card-page.tsx";
import { Button } from "@/components/ui/button.tsx";
import { useLibraryBoot } from "@/hooks/use-library-boot";
import { useLapsedSession, useOfflineAccess, useOnReconnect } from "@/hooks/use-offline-user";
import { ApiError } from "@/lib/api/client";
import { libraryApi } from "@/lib/api/library";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { readOfflineUser } from "@/lib/pwa/offline-library.ts";
import { buildSharePath, parseSharedUrl } from "@/lib/share-target.ts";
import { parkSharedSave, queueSharedSave } from "@/lib/share-save-queue.ts";
import { useLibraryStore } from "@/lib/store.ts";

type Props = { url?: string; text?: string; title?: string };

type Phase =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; id: string; existed: boolean }
  | { kind: "queued" };

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Confirm screen for a shared link. Nothing is saved on load: the library
 * only changes when the reader taps Save, because any site can link here.
 */
export function ShareConfirm({ url, text, title }: Props) {
  const { user, isPending } = useCurrentUserState();
  const { cutOff, userId: offlineUser } = useOfflineAccess();
  const lapsed = useLapsedSession(user?.id);
  // No session, and too long since the last one to keep anything for them.
  const ended = lapsed || (cutOff && !offlineUser);
  // Boots the library for this user, which also starts the offline save queue.
  useLibraryBoot(isPending || lapsed ? undefined : user?.id);
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [error, setError] = useState("");

  const shared = parseSharedUrl({ url, text });
  // Parked for a user Clerk hasn't confirmed: start the app when it can be sent.
  const parked = phase.kind === "queued" && !user;
  useOnReconnect(() => window.location.assign("/app"), parked);
  // The link is in the address, so it is still here after a reload.
  useOnReconnect(() => window.location.reload(), ended && phase.kind === "idle");

  const goHome = () => void navigate({ to: "/app", replace: true });

  if (!shared) {
    return (
      <CardPage>
        <h1 className="text-lg font-medium">Nothing to save</h1>
        <p className="mt-2 text-sm text-ink-muted">
          We couldn&apos;t find a web link in what was shared.
        </p>
        {text ? (
          <p className="mt-3 line-clamp-3 rounded-lg bg-paper-warm px-3 py-2 text-sm break-words text-ink-soft">
            {text}
          </p>
        ) : null}
        <Button size="lg" className="mt-5 w-full" onClick={goHome}>
          Go to KAMI
        </Button>
      </CardPage>
    );
  }

  if (phase.kind === "saved" || phase.kind === "queued") {
    return (
      <CardPage>
        <h1 className="text-lg font-medium">
          {phase.kind === "queued"
            ? "Saved offline"
            : phase.existed
              ? "Already in your list"
              : "Saved to your list"}
        </h1>
        <p className="mt-2 text-sm text-ink-muted">
          {phase.kind === "queued" ? "It will sync when you're back online." : hostOf(shared)}
        </p>
        <div className="mt-5 flex flex-col gap-2">
          {phase.kind === "saved" ? (
            <Button
              size="lg"
              className="w-full"
              onClick={() => void navigate({ to: "/read", search: { id: phase.id } })}
            >
              Open
            </Button>
          ) : null}
          <Button
            size="lg"
            variant={phase.kind === "saved" ? "outline" : "default"}
            className="w-full"
            onClick={goHome}
          >
            Done
          </Button>
        </div>
      </CardPage>
    );
  }

  if (ended) {
    return (
      <CardPage>
        <h1 className="text-lg font-medium">Connect to save this link</h1>
        <p className="mt-2 text-sm break-all text-ink-muted">{hostOf(shared)}</p>
        <p role="status" className="mt-2 text-sm text-ink-muted">
          It isn&apos;t saved yet. KAMI needs a connection to check your session first.
        </p>
        <Button size="lg" className="mt-5 w-full" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </CardPage>
    );
  }

  if (isPending && !offlineUser) {
    return (
      <CardPage>
        <p role="status" aria-live="polite" className="text-sm text-ink-muted">
          Checking your session…
        </p>
      </CardPage>
    );
  }

  if (!user && !offlineUser) {
    // Clerk's SignIn honors `redirect_url`, returning to the same share params.
    const signIn = `/login?redirect_url=${encodeURIComponent(buildSharePath({ url, text, title }))}`;
    return (
      <CardPage>
        <h1 className="text-lg font-medium">Sign in to save</h1>
        <p className="mt-2 text-sm break-all text-ink-muted">{hostOf(shared)}</p>
        <Button size="lg" className="mt-5 w-full" render={<a href={signIn} />} nativeButton={false}>
          Sign in
        </Button>
      </CardPage>
    );
  }

  async function save() {
    if (!shared) return;
    setError("");
    if (!user) {
      // Asked again at the tap: their time may have run out since this was drawn.
      const keeper = readOfflineUser();
      if (keeper && parkSharedSave(keeper, shared)) savedOffline();
      else setError("This link couldn't be kept on this device. Try again when you're online.");
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      keepForLater(user.id, shared);
      return;
    }
    setPhase({ kind: "saving" });
    try {
      const result = await libraryApi.saveUrl(shared);
      if (!result.ok) {
        setError(result.error);
        setPhase({ kind: "idle" });
        return;
      }
      useLibraryStore.getState().upsertItem(result.item, { sync: false });
      toast.success(result.existed ? "Already in your list" : "Saved to your list");
      setPhase({ kind: "saved", id: result.item.id, existed: result.existed });
    } catch (err) {
      console.error("[share] save failed:", err);
      // The server answered and said no: say so, rather than promise a save that may never come.
      if (err instanceof ApiError) {
        setError(err.message);
        setPhase({ kind: "idle" });
        return;
      }
      keepForLater(user.id, shared);
    }
  }

  /** Without a connection, a link is only kept within the user's offline window. */
  function keepForLater(userId: string, link: string) {
    if (readOfflineUser() !== userId) {
      setError("This link isn't saved. Connect to the internet and try again.");
      setPhase({ kind: "idle" });
      return;
    }
    queueSharedSave(userId, link);
    savedOffline();
  }

  function savedOffline() {
    toast.success("Saved offline — will sync when you're back online");
    setPhase({ kind: "queued" });
  }

  const busy = phase.kind === "saving";
  return (
    <CardPage>
      <h1 className="text-lg font-medium">Save to KAMI?</h1>
      <div className="mt-3 rounded-lg bg-paper-warm px-3 py-2">
        <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">
          {hostOf(shared)}
        </p>
        {title ? (
          <p className="mt-1 line-clamp-2 text-sm font-medium break-words">{title}</p>
        ) : null}
        <p className="mt-1 line-clamp-2 text-xs break-all text-ink-muted">{shared}</p>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-hanko">
          {error}
        </p>
      ) : null}
      <div className="mt-5 flex flex-col gap-2">
        <Button size="lg" className="w-full" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : error ? "Try again" : "Save to KAMI"}
        </Button>
        <Button size="lg" variant="outline" className="w-full" disabled={busy} onClick={goHome}>
          Cancel
        </Button>
      </div>
    </CardPage>
  );
}
