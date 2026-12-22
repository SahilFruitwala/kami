import { create } from "zustand";
import { toast } from "sonner";
import { narrationApi, type NarrationView } from "@/lib/api/narration";
import { readLocal, writeLocal } from "@/lib/local-pref.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import type { NarrationVoiceId } from "@/lib/narration-voices";
import { useReaderPrefs } from "@/lib/reader-prefs.ts";

/**
 * The app-wide narration player: one store and one `<audio>` (rendered once
 * by `NarrationHost`, registered here) so listening continues while the
 * reader moves around KAMI. The reader's player bar and the mini bar are both
 * views over this store.
 */

export const SPEEDS = [0.8, 1, 1.25, 1.5, 2] as const;
export const SPEED_KEY = "kami.narration.speed";
export const LAST_ARTICLE_KEY = "kami.narration.lastArticleId";
export const SKIP_SECONDS = 15;
export const SAVE_EVERY_MS = 10_000;

// ---- Pure helpers (unit-tested) ----

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** The next speed in the cycle; an unknown speed restarts at the first. */
export function nextSpeed(current: number): number {
  const i = (SPEEDS as readonly number[]).indexOf(current);
  return SPEEDS[(i + 1) % SPEEDS.length]!;
}

/** A saved speed if it is one we offer, else 1. */
export function parseSpeed(raw: string | null): number {
  const saved = Number(raw);
  return (SPEEDS as readonly number[]).includes(saved) ? saved : 1;
}

/** Resume at the saved place unless it is the start or within the last 5 seconds. */
export function shouldRestore(at: number, duration: number): boolean {
  return at > 0 && at < (duration || Infinity) - 5;
}

/** Where a skip of `delta` lands, kept inside the audio. */
export function clampSeek(current: number, delta: number, duration: number): number {
  const end = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return Math.max(0, Math.min(end, current + delta));
}

/** Routes where the mini bar never shows (public pages and the share confirm). */
export function hidesMiniBar(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/share" ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/sign-up")
  );
}

export function readLastArticleId(): string | null {
  return readLocal(LAST_ARTICLE_KEY) || null;
}
export function writeLastArticleId(id: string | null): void {
  writeLocal(LAST_ARTICLE_KEY, id);
}

// ---- Store ----

/** What the player needs to know about an article, so it can outlive the reader. */
export type NarrationTrack = {
  articleId: string;
  title: string;
  byline: string;
  siteName: string;
  heroImage: string | null;
};

export function trackOf(item: LibraryItem): NarrationTrack {
  return {
    articleId: item.id,
    title: item.title,
    byline: item.author || item.siteName,
    siteName: item.siteName,
    heroImage: item.heroImage,
  };
}

type PlayerState = {
  articleId: string | null;
  /** `view.createdAt` of the loaded audio; a re-created narration reloads. */
  version: number | null;
  title: string;
  byline: string;
  siteName: string;
  heroImage: string | null;
  voice: NarrationVoiceId | null;
  src: string | null;
  playing: boolean;
  time: number;
  duration: number;
  speed: number;
  /** The listener asked for this audio; until then it is only made ready in the reader. */
  started: boolean;
  /** Autoplay was refused by the browser after a user-initiated load. */
  autoplayBlocked: boolean;
};

const IDLE = {
  articleId: null,
  version: null,
  title: "",
  byline: "",
  siteName: "",
  heroImage: null,
  voice: null,
  src: null,
  playing: false,
  time: 0,
  duration: 0,
  started: false,
  autoplayBlocked: false,
} satisfies Partial<PlayerState>;

export const useNarrationPlayer = create<PlayerState>(() => ({
  ...IDLE,
  speed: parseSpeed(readLocal(SPEED_KEY)),
}));

const set = useNarrationPlayer.setState;
const get = useNarrationPlayer.getState;

let audio: HTMLAudioElement | null = null;
/** Where to jump on the next `loadedmetadata`. */
let restoreAt = 0;
/** Play as soon as the next source is ready. */
let resumeOnReady = false;
/** The source is being swapped: pause/error events then are not the listener's doing. */
let switching = false;
let renewing = false;
let loadToken = 0;
let saveTimer: ReturnType<typeof setInterval> | null = null;

function savePosition(): void {
  const { articleId } = get();
  if (!audio || !articleId || switching) return;
  // An element that failed has forgotten its place; the store hasn't.
  const at = audio.error ? get().time : audio.currentTime;
  void narrationApi.savePosition(articleId, at).catch(() => {});
}

function stopSaveTimer() {
  if (saveTimer) clearInterval(saveTimer);
  saveTimer = null;
}

/** Called by `NarrationHost` with its single `<audio>`; null on unmount. */
export function registerAudio(el: HTMLAudioElement | null): void {
  audio = el;
  if (el) el.playbackRate = get().speed;
}

/** Position must survive the tab going away, not just in-app navigation. */
export function saveOnLeave(): void {
  if (audio && !audio.paused) savePosition();
}

function applyMediaSession(): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  const s = get();
  try {
    if (!s.articleId) {
      session.metadata = null;
      for (const a of ["play", "pause", "seekbackward", "seekforward", "seekto"] as const) {
        session.setActionHandler(a, null);
      }
      return;
    }
    session.metadata = new MediaMetadata({
      title: s.title,
      artist: s.byline,
      album: s.siteName || "Kami",
      artwork: s.heroImage ? [{ src: s.heroImage }] : [],
    });
    session.setActionHandler("play", () => play());
    session.setActionHandler("pause", () => pause());
    session.setActionHandler("seekbackward", () => skip(-SKIP_SECONDS));
    session.setActionHandler("seekforward", () => skip(SKIP_SECONDS));
    session.setActionHandler("seekto", (d) => {
      if (d.seekTime != null) seek(d.seekTime);
    });
  } catch {
    /* not every browser supports every action */
  }
}

/**
 * Load an article's audio. Nothing happens when that audio is already loaded
 * (it keeps playing). Without `autoplay` it waits for the listener's tap.
 */
export async function load(
  track: NarrationTrack,
  view: Pick<NarrationView, "createdAt" | "positionSeconds" | "durationSeconds" | "voice">,
  { autoplay = false }: { autoplay?: boolean } = {},
): Promise<void> {
  const cur = get();
  if (cur.articleId === track.articleId && cur.version === view.createdAt && cur.src) {
    if (autoplay) play();
    return;
  }
  // Moving to another article: keep the place in the one being left.
  if (cur.articleId && audio) {
    if (!audio.paused) audio.pause();
    savePosition();
  }
  const token = ++loadToken;
  switching = true;
  renewing = false;
  restoreAt = view.positionSeconds;
  resumeOnReady = autoplay;
  stopSaveTimer();
  set({
    ...IDLE,
    articleId: track.articleId,
    version: view.createdAt,
    title: track.title,
    byline: track.byline,
    siteName: track.siteName,
    heroImage: track.heroImage,
    voice: view.voice,
    time: view.positionSeconds,
    duration: view.durationSeconds ?? 0,
    started: autoplay,
  });
  applyMediaSession();
  try {
    const { url } = await narrationApi.audio(track.articleId);
    if (token !== loadToken) return;
    setSource(url);
  } catch {
    if (token !== loadToken) return;
    switching = false;
    toast.error("Could not load the audio.");
    set({ ...IDLE });
    applyMediaSession();
  }
}

export function play(): void {
  if (!audio || !get().src) return;
  // The audio stopped loading earlier: this tap is the listener trying again.
  if (audio.error) {
    if (!renewing) void renew(audio, true);
    return;
  }
  void audio.play().catch(() => {});
}

export function pause(): void {
  audio?.pause();
}

export function toggle(): void {
  if (!audio) return;
  if (audio.paused) play();
  else pause();
}

export function seek(seconds: number): void {
  if (!audio || !get().src) return;
  audio.currentTime = seconds;
  set({ time: seconds });
}

export function skip(delta: number): void {
  if (!audio) return;
  seek(clampSeek(audio.currentTime, delta, audio.duration));
}

export function setSpeed(speed: number): void {
  writeLocal(SPEED_KEY, String(speed));
  if (audio) audio.playbackRate = speed;
  set({ speed });
}

/** Stop, keep the place, and forget the article (the audio itself is untouched). */
export function close(): void {
  loadToken++;
  if (audio && get().articleId) {
    if (!audio.paused) audio.pause();
    savePosition();
  }
  switching = false;
  renewing = false;
  stopSaveTimer();
  set({ ...IDLE });
  applyMediaSession();
}

/** The article's audio was deleted: stop if it is the one loaded, and forget it. */
export function forgetArticle(articleId: string): void {
  if (get().articleId === articleId) close();
  if (readLastArticleId() === articleId) writeLastArticleId(null);
}

/** Take the "autoplay refused" flag (once). */
export function consumeAutoplayBlocked(): void {
  set({ autoplayBlocked: false });
}

// ---- `<audio>` event handlers, wired by NarrationHost ----

export const audioEvents = {
  onLoadedMetadata(el: HTMLAudioElement) {
    switching = false;
    renewing = false;
    el.playbackRate = get().speed;
    if (Number.isFinite(el.duration)) set({ duration: el.duration });
    if (shouldRestore(restoreAt, el.duration)) el.currentTime = restoreAt;
    if (resumeOnReady) {
      resumeOnReady = false;
      el.play().catch(() => set({ autoplayBlocked: true }));
    }
  },
  onTimeUpdate(el: HTMLAudioElement) {
    if (!switching && !el.error) set({ time: el.currentTime });
  },
  onSeeked(el: HTMLAudioElement) {
    // While playing, the interval saves; a seek while paused saves here.
    if (el.paused) savePosition();
  },
  onPlay() {
    set({ playing: true, started: true });
    const { articleId } = get();
    if (articleId) writeLastArticleId(articleId);
    stopSaveTimer();
    saveTimer = setInterval(savePosition, SAVE_EVERY_MS);
  },
  onPause() {
    if (switching) return;
    set({ playing: false });
    stopSaveTimer();
    savePosition();
  },
  onEnded() {
    const { articleId } = get();
    set({ playing: false });
    stopSaveTimer();
    if (articleId) useReaderPrefs.getState().setProgress(articleId, 1);
    savePosition();
  },
  /** The presigned URL expired (or the network blipped): get a fresh one and carry on. */
  onError(el: HTMLAudioElement) {
    const { articleId, src, playing } = get();
    if (!articleId || !src) return;
    // The fresh link failed too: asking for another would go round forever.
    if (renewing) loadFailed();
    else void renew(el, playing || !el.paused);
  },
};

/** Point the `<audio>` at `url`. */
function setSource(url: string): void {
  // The same link again changes nothing in the DOM, so the element is told to retry.
  if (url === get().src) audio?.load();
  else set({ src: url });
}

/** Give up on the loaded audio, keeping its place; play() tries once more. */
function loadFailed(): void {
  switching = false;
  renewing = false;
  resumeOnReady = false;
  stopSaveTimer();
  set({ playing: false });
  toast.error("The audio stopped loading. Try again in a moment.");
}

async function renew(el: HTMLAudioElement, resume: boolean): Promise<void> {
  const { articleId } = get();
  if (!articleId) return;
  const token = loadToken;
  // A failed element may have reset its clock to 0; the store still has the place.
  restoreAt = el.currentTime || get().time || restoreAt;
  resumeOnReady = resume;
  renewing = true;
  switching = true;
  set({ time: restoreAt });
  try {
    const { url } = await narrationApi.audio(articleId);
    if (token === loadToken) setSource(url);
  } catch {
    if (token === loadToken) loadFailed();
  }
}
