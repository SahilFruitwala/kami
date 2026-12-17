import { useEffect, useState } from "react";
import {
  AlertCircle,
  AudioLines,
  Headphones,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { ACTIVE_NARRATION, type NarrationHandle } from "@/hooks/use-narration.ts";
import { NarrationVoiceChoices } from "@/components/narration-voice-choices.tsx";
import type { NarrationView } from "@/lib/api/narration";
import { NARRATION_VOICES, readVoice, type NarrationVoiceId } from "@/lib/narration-voices";
import type { Refusal } from "@/lib/narration-engine";
import type { LibraryItem } from "@/lib/library-item";
import {
  forgetArticle,
  formatClock,
  load as loadAudio,
  nextSpeed,
  seek,
  setSpeed,
  skip as skipBy,
  SKIP_SECONDS,
  toggle as togglePlayback,
  trackOf,
  useNarrationPlayer,
} from "@/lib/narration-player.ts";
import { cn } from "@/lib/utils.ts";

/**
 * Narration in the reader: a toolbar control to create audio (and follow
 * its progress), and a player bar that appears only once the audio exists.
 * Audio is never made without the reader asking, and plays straight from
 * private storage through a short-lived URL that is renewed when it expires.
 */

function progressLabel(view: NarrationView): string {
  if (view.state === "tidying") return "Cleaning up…";
  if (view.state === "joining") return "Finishing…";
  if (view.state === "queued" || view.partsDone === 0) return "Narrating…";
  return `Narrating part ${Math.min(view.partsDone + 1, view.partsTotal)} of ${view.partsTotal}…`;
}

/** The reader-toolbar control: Create audio → progress → Resume, or show/hide the player. */
export function NarrationButton({ narration }: { narration: NarrationHandle }) {
  const { enabled, view, start, playerOpen, setPlayerOpen } = narration;
  if (!enabled) return null;

  if (view && ACTIVE_NARRATION.has(view.state)) {
    return (
      <span
        role="status"
        className="flex min-h-11 items-center gap-2 px-3 font-sans text-xs text-ink-muted"
      >
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        <span className="hidden sm:inline">{progressLabel(view)}</span>
      </span>
    );
  }

  if (view?.state === "paused") {
    return (
      <Button
        variant="ghost"
        className="gap-2 px-3"
        disabled={start.isPending}
        onClick={() => start.mutate()}
        title={view.pausedReason ?? "Audio paused"}
      >
        <AlertCircle className="size-4 text-hanko" aria-hidden="true" />
        <span className="hidden sm:inline">Resume audio</span>
        <span className="sr-only sm:hidden">Resume audio</span>
      </Button>
    );
  }

  if (view?.state === "ready") {
    return (
      <Button
        variant="ghost"
        size="icon"
        aria-label={playerOpen ? "Hide audio player" : "Show audio player"}
        aria-pressed={playerOpen}
        onClick={() => setPlayerOpen(!playerOpen)}
      >
        <Headphones className={cn("size-4", playerOpen && "text-hanko")} aria-hidden="true" />
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      className="gap-2 px-3"
      disabled={start.isPending}
      onClick={() => narration.openVoicePicker("create")}
      title="Narrate this article aloud"
    >
      {start.isPending ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <Headphones className="size-4" aria-hidden="true" />
      )}
      <span className="hidden sm:inline">Create audio</span>
      <span className="sr-only sm:hidden">Create audio</span>
    </Button>
  );
}

const words = (chars: number) => Math.round(chars / 6 / 100) * 100;

function refusalCopy(refusal: Refusal): { title: string; body: string } {
  switch (refusal.code) {
    case "unsupported_language":
      return {
        title: "Not available for this language yet",
        body: "Audio is only available for articles in English for now.",
      };
    case "too_long":
      return {
        title: "Too long to narrate",
        body: `This piece is about ${words(refusal.chars).toLocaleString()} words; audio is limited to about ${words(refusal.limit).toLocaleString()}.`,
      };
    case "no_allowance":
      return {
        title: "Not enough narration allowance",
        body:
          refusal.available > 0
            ? `This article needs ${refusal.needed.toLocaleString()} characters and you have ${refusal.available.toLocaleString()} left.`
            : "You don't have narration allowance yet. Ask whoever runs this Kami to add some.",
      };
    case "stub":
      return {
        title: "No text to narrate yet",
        body: "This was saved as a link. Open it so Kami can fetch a clean copy, then try again.",
      };
  }
}

/** Why Create audio didn't start. Nothing was spent. */
export function NarrationRefusalDialog({ narration }: { narration: NarrationHandle }) {
  const { refusal, clearRefusal } = narration;
  const copy = refusal ? refusalCopy(refusal) : null;
  return (
    <Dialog open={Boolean(refusal)} onOpenChange={(open) => !open && clearRefusal()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy?.title}</DialogTitle>
          <DialogDescription>{copy?.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={clearRefusal}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const voiceName = (id: NarrationVoiceId) =>
  NARRATION_VOICES.find((v) => v.id === id)?.name ?? "Voice";

/**
 * Pick the voice for this article's audio: before creating it (starting
 * from the voice chosen in Settings), or to re-create finished audio in
 * another voice. Nothing is spent until the reader confirms.
 */
export function NarrationVoiceDialog({ narration }: { narration: NarrationHandle }) {
  const { voicePicker, closeVoicePicker, view, start } = narration;
  return (
    <Dialog
      open={voicePicker !== null}
      onOpenChange={(open) => !open && !start.isPending && closeVoicePicker()}
    >
      <DialogContent className="sm:max-w-md">
        {voicePicker ? (
          <VoicePickerBody
            key={voicePicker}
            mode={voicePicker}
            current={voicePicker === "change" && view ? view.voice : null}
            scriptChars={view?.scriptChars ?? 0}
            pending={start.isPending}
            onCancel={closeVoicePicker}
            onConfirm={(voice) => start.mutate(voice)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function VoicePickerBody({
  mode,
  current,
  scriptChars,
  pending,
  onCancel,
  onConfirm,
}: {
  mode: "create" | "change";
  current: NarrationVoiceId | null;
  scriptChars: number;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (voice: NarrationVoiceId) => void;
}) {
  const [voice, setVoice] = useState<NarrationVoiceId>(() => current ?? readVoice());
  const changing = mode === "change";
  const unchanged = changing && voice === current;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{changing ? "Change the voice" : "Create audio"}</DialogTitle>
        <DialogDescription>
          {changing
            ? `This audio is read by ${current ? voiceName(current) : "another voice"}. Re-creating it in a new voice spends about ${scriptChars.toLocaleString()} characters of allowance again and starts your listening place over.`
            : "Choose who reads this article. Your default voice is set in Settings."}
        </DialogDescription>
      </DialogHeader>
      <NarrationVoiceChoices value={voice} onChange={setVoice} />
      <DialogFooter>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button onClick={() => onConfirm(voice)} disabled={pending || unchanged}>
          {pending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
          {changing ? `Re-create with ${voiceName(voice)}` : `Create with ${voiceName(voice)}`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** The player bar, shown only for finished audio. */
export function NarrationPlayer({
  item,
  narration,
}: {
  item: LibraryItem;
  narration: NarrationHandle;
}) {
  const { view, playerOpen, setPlayerOpen } = narration;
  if (!view || view.state !== "ready" || !playerOpen) return null;
  return (
    <PlayerBar
      key={`${item.id}:${view.createdAt}`}
      item={item}
      view={view}
      narration={narration}
      onClose={() => setPlayerOpen(false)}
    />
  );
}

function PlayerBar({
  item,
  view,
  narration,
  onClose,
}: {
  item: LibraryItem;
  view: NarrationView;
  narration: NarrationHandle;
  onClose: () => void;
}) {
  const articleId = item.id;
  const store = useNarrationPlayer();
  // Another article may be loaded (and playing); this bar then shows this
  // article's saved place and only takes over when the listener presses play.
  const mine = store.articleId === articleId && store.version === view.createdAt;
  const src = mine ? store.src : null;
  const playing = mine && store.playing;
  const time = mine ? store.time : view.positionSeconds;
  const duration = mine ? store.duration : (view.durationSeconds ?? 0);
  const speed = store.speed;
  const [starting, setStarting] = useState(false);

  // Make this article's audio ready (without playing) unless something else holds the player.
  useEffect(() => {
    const cur = useNarrationPlayer.getState();
    if (cur.articleId === null) void loadAudio(trackOf(item), view);
    // Re-run for a new article or re-created audio only, not on every item edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articleId, view.createdAt]);

  const toggle = () => {
    if (mine) return togglePlayback();
    setStarting(true);
    void loadAudio(trackOf(item), view, { autoplay: true }).finally(() => setStarting(false));
  };

  const confirmDelete = () => {
    if (window.confirm("Delete this audio? You'd need to create it again to listen.")) {
      narration.remove.mutate(undefined, { onSuccess: () => forgetArticle(articleId) });
    }
  };

  return (
    <div
      className="g-bar-in fixed bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.5rem)] left-1/2 z-40 w-[calc(100%-1rem)] max-w-2xl -translate-x-1/2 rounded-2xl bg-surface/95 px-3 py-2 shadow-[var(--shadow-raised)] backdrop-blur-xl sm:bottom-[calc(max(1.5rem,env(safe-area-inset-bottom))+4.5rem)] sm:w-[90%] sm:px-5"
      role="region"
      aria-label="Audio player"
    >
      {view.stale ? (
        <p className="mb-1 font-sans text-[11px] text-hanko">
          The text changed since this audio was made.{" "}
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => narration.start.mutate()}
            disabled={narration.start.isPending}
          >
            Re-create audio
          </button>
        </p>
      ) : null}
      <div className="flex items-center gap-1 sm:gap-2">
        <button
          type="button"
          onClick={() => skipBy(-SKIP_SECONDS)}
          disabled={!mine || !src}
          aria-label={`Back ${SKIP_SECONDS} seconds`}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-paper-warm hover:text-ink"
        >
          <RotateCcw className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={toggle}
          disabled={starting || (mine && !src)}
          aria-label={playing ? "Pause" : "Play"}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-hanko text-paper transition-colors hover:bg-shu disabled:opacity-50"
        >
          {playing ? (
            <Pause className="size-5" aria-hidden="true" />
          ) : (
            <Play className="size-5 translate-x-px" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => skipBy(SKIP_SECONDS)}
          disabled={!mine || !src}
          aria-label={`Forward ${SKIP_SECONDS} seconds`}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-paper-warm hover:text-ink"
        >
          <RotateCw className="size-4" aria-hidden="true" />
        </button>
        <span className="hidden w-12 shrink-0 text-right font-sans text-[11px] text-ink-muted tabular-nums sm:inline">
          {formatClock(time)}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 1)}
          step={1}
          value={Math.min(time, duration || time)}
          disabled={!mine || !src}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label="Seek"
          aria-valuetext={`${formatClock(time)} of ${formatClock(duration)}`}
          className="min-w-0 flex-1 accent-[#a6331b]"
        />
        <span className="w-12 shrink-0 font-sans text-[11px] text-ink-muted tabular-nums">
          {formatClock(duration)}
        </span>
        <button
          type="button"
          onClick={() => narration.openVoicePicker("change")}
          disabled={narration.start.isPending}
          aria-label={`Voice: ${voiceName(view.voice)}. Change voice`}
          title="Change voice"
          className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2 font-sans text-xs font-medium text-ink-soft hover:bg-paper-warm hover:text-ink"
        >
          <AudioLines className="size-4" aria-hidden="true" />
          <span className="hidden sm:inline">{voiceName(view.voice)}</span>
        </button>
        <button
          type="button"
          onClick={() => setSpeed(nextSpeed(speed))}
          aria-label={`Playback speed ${speed}×`}
          className="min-h-10 shrink-0 rounded-full px-2 font-sans text-xs font-medium text-ink-soft tabular-nums hover:bg-paper-warm hover:text-ink"
        >
          {speed}×
        </button>
        <button
          type="button"
          onClick={confirmDelete}
          disabled={narration.remove.isPending}
          aria-label="Delete audio"
          title="Delete audio"
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-paper-warm hover:text-danger"
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Hide audio player"
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-paper-warm hover:text-ink"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
