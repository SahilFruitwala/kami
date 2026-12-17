import { useCallback, useSyncExternalStore } from "react";
import { isDismissed } from "@/lib/pwa/dismissal.ts";
import { readLocal, writeLocal } from "@/lib/local-pref.ts";

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "kami:install-dismissed-at";

let deferred: InstallEvent | null = null;
let installedFlag = false;
let sessionDismissed = false;
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version += 1;
  for (const l of listeners) l();
}

function readSession(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return sessionDismissed;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installedFlag = true;
    emit();
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function detectInstalled(): boolean {
  if (installedFlag) return true;
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true || nav.standalone === true
  );
}

function detectIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

export function useInstallPrompt() {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  const installed = detectInstalled();
  const dismissed =
    typeof window !== "undefined" &&
    (sessionDismissed || readSession() || isDismissed(Date.now(), readLocal(DISMISS_KEY)));

  const promptInstall = useCallback(async () => {
    const evt = deferred;
    if (!evt) return;
    deferred = null;
    emit();
    await evt.prompt();
    const choice = await evt.userChoice;
    if (choice.outcome === "accepted") {
      installedFlag = true;
      emit();
    }
  }, []);

  const dismiss = useCallback(() => {
    sessionDismissed = true;
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
    writeLocal(DISMISS_KEY, String(Date.now()));
    emit();
  }, []);

  return {
    canPrompt: deferred !== null && !installed,
    installed,
    isIos: detectIos(),
    promptInstall,
    dismiss,
    dismissed,
  };
}
