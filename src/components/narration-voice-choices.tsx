import { NARRATION_VOICES, type NarrationVoiceId } from "@/lib/narration-voices";
import { cn } from "@/lib/utils.ts";

/** The narration voices as a row of pressable cards (settings and the reader's voice picker). */
export function NarrationVoiceChoices({
  value,
  onChange,
  className,
}: {
  value: NarrationVoiceId;
  onChange: (voice: NarrationVoiceId) => void;
  className?: string;
}) {
  return (
    <div
      className={cn("grid gap-2 min-[420px]:grid-cols-2", className)}
      role="group"
      aria-label="Narration voice"
    >
      {NARRATION_VOICES.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={value === v.id}
          onClick={() => onChange(v.id)}
          className={cn(
            "rounded-lg px-3 py-2.5 text-left transition-colors",
            value === v.id
              ? "bg-paper-warm shadow-xs ring-1 ring-hanko/40"
              : "bg-bg/60 hover:bg-paper-warm/70",
          )}
        >
          <span className="block font-sans text-sm font-medium text-ink">
            {v.name} <span className="text-ink-muted">· {v.accent}</span>
          </span>
          <span className="block font-sans text-[11px] text-ink-muted">{v.note}</span>
        </button>
      ))}
    </div>
  );
}
