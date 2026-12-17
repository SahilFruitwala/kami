import { useInstallPrompt } from "@/hooks/use-install-prompt.ts";
import { MiniButton } from "@/components/settings/settings-ui.tsx";

export function InstallAppNudge({ variant }: { variant: "settings" | "compact" }) {
  const { canPrompt, installed, isIos, promptInstall, dismiss, dismissed } = useInstallPrompt();

  if (installed) {
    return variant === "settings" ? (
      <p className="font-sans text-sm text-ink-muted">KAMI is installed on this device.</p>
    ) : null;
  }
  if (variant === "compact" && dismissed) return null;

  const manual = isIos
    ? "To install KAMI, tap Share, then Add to Home Screen."
    : "To install KAMI, use your browser menu → Install app / Add to Home screen.";

  return (
    <div className="flex flex-col gap-2 rounded-md border border-line bg-paper-warm p-3">
      <p className="font-sans text-xs text-ink-muted">
        {canPrompt
          ? "Install KAMI for a full-screen app, offline library and Share → KAMI on Android."
          : manual}
      </p>
      {canPrompt ? (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void promptInstall()}
            className="rounded-full bg-hanko px-4 py-1.5 font-sans text-xs font-medium text-paper hover:bg-shu"
          >
            Install KAMI
          </button>
          <MiniButton onClick={dismiss}>Not now</MiniButton>
        </div>
      ) : variant === "compact" ? (
        <div>
          <MiniButton onClick={dismiss}>Not now</MiniButton>
        </div>
      ) : null}
    </div>
  );
}
