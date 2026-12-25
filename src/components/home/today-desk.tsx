import { Link, useNavigate } from "@tanstack/react-router";
import { Headphones } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { narrationApi } from "@/lib/api/narration";
import {
  consumeAutoplayBlocked,
  load as loadAudio,
  readLastArticleId,
  trackOf,
  useNarrationPlayer,
  writeLastArticleId,
} from "@/lib/narration-player.ts";
import { SessionImage } from "@/components/session-image.tsx";
import { useLibraryBoot } from "@/hooks/use-library-boot.ts";
import { useCurrentUser } from "@/lib/auth/use-current-user.ts";
import { useUpNext } from "@/hooks/use-collections.ts";
import { useDeskStats } from "@/hooks/use-desk-stats.ts";
import { hashString, topicOf } from "@/lib/gloss/palette.ts";
import { previewImageSrc } from "@/lib/image-url.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { useLibraryStore } from "@/lib/store.ts";

const COVER_HUES = [
  ["#3b4aa0", "#1f275c"],
  ["#b5532c", "#6a2812"],
  ["#4f7d58", "#22402a"],
  ["#874166", "#3e1930"],
  ["#c08a45", "#6e4a1e"],
  ["#3a3631", "#141210"],
  ["#2f7a83", "#123b41"],
  ["#6b4fa3", "#2e1f52"],
];

export function coverStyle(seed: string): CSSProperties {
  const [a, b] = COVER_HUES[hashString(seed) % COVER_HUES.length]!;
  return { background: `linear-gradient(160deg, ${a}, ${b})` };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const mins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`);
const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** A book cover made from the article: hero image under a colour wash, title set in Fraunces. */
export function Cover({ item, size = "md" }: { item: LibraryItem; size?: "md" | "lg" }) {
  const topic = topicOf(item);
  return (
    <div className={`rd-cover rd-cover--${size}`} style={coverStyle(topic + item.id)}>
      {item.heroImage ? (
        <SessionImage
          className="rd-cover-img"
          src={previewImageSrc(item.heroImage)}
          alt=""
          loading="lazy"
        />
      ) : null}
      <small>{topic === "unsorted" ? item.siteName || "Article" : cap(topic)}</small>
      <h4>{item.title}</h4>
      <span>{item.author || item.siteName}</span>
    </div>
  );
}

const read = (item: LibraryItem) => ({ to: "/read" as const, search: { id: item.id } });

/** Entrance order for the page; non-uniform gaps read as one settling motion. */
export const enter = (ms: number) => ({ "--enter-delay": `${ms}ms` }) as CSSProperties;

/** True while the signed-in user's library is still being fetched. */
export function useLibraryLoading() {
  const user = useCurrentUser();
  const boot = useLibraryBoot(user?.id);
  return Boolean(user) && !boot.isSuccess && !boot.isError;
}

function DeskSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading your library…</span>
      <div className="rd-grid-home" aria-hidden="true">
        <div className="rd-card h-56 animate-pulse" />
        <div className="rd-card h-56 animate-pulse" />
      </div>
      <div className="rd-stats mt-4" aria-hidden="true">
        {[0, 1, 2, 3].map((k) => (
          <div key={k} className="rd-card h-20 animate-pulse" />
        ))}
      </div>
    </div>
  );
}

export function TodayDate({ waiting }: { waiting: number }) {
  const now = new Date();
  const loading = useLibraryLoading();
  return (
    <div className="rd-date">
      <b>{now.getDate()}</b>
      {now.toLocaleDateString(undefined, { weekday: "long", month: "long" })}
      <br />
      {loading ? (
        <span className="inline-block h-3 w-24 animate-pulse rounded-full bg-line align-middle" />
      ) : (
        <>
          {waiting} {waiting === 1 ? "piece" : "pieces"} waiting
        </>
      )}
    </div>
  );
}

/**
 * "Continue listening · Title": resumes the article last listened to (from
 * `kami.narration.lastArticleId`) when it still has ready audio. Falls back to
 * opening the reader if the browser refuses to autoplay.
 */
function ContinueListening() {
  const playerId = useNarrationPlayer((s) => s.articleId);
  const blocked = useNarrationPlayer((s) => s.autoplayBlocked);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  // Re-read each render; subscribing to playerId re-renders when the player changes.
  const lastId = readLastArticleId();
  const item = useLibraryStore((s) =>
    lastId ? s.library.find((i) => i.id === lastId) : undefined,
  );

  useEffect(() => {
    if (!blocked || !playerId) return;
    consumeAutoplayBlocked();
    void navigate({ to: "/read", search: { id: playerId } });
  }, [blocked, playerId, navigate]);

  if (!item || playerId === item.id) return null;

  const resume = async () => {
    setBusy(true);
    try {
      const view = await narrationApi.get(item.id);
      if (!view || view.state !== "ready") {
        writeLastArticleId(null);
        void navigate({ to: "/read", search: { id: item.id } });
        return;
      }
      await loadAudio(trackOf(item), view, { autoplay: true });
    } catch {
      void navigate({ to: "/read", search: { id: item.id } });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void resume()}
      disabled={busy}
      className="rd-enter mb-4 flex max-w-full items-center gap-2 rounded-full bg-surface px-4 py-2 font-sans text-sm text-ink shadow-[var(--shadow-raised)] transition-colors hover:bg-paper-warm disabled:opacity-60"
      style={enter(120)}
    >
      <Headphones className="size-4 shrink-0 text-hanko" aria-hidden="true" />
      <span className="min-w-0 truncate">
        Continue listening · <b className="font-medium">{item.title}</b>
      </span>
    </button>
  );
}

/** Everything below the capture bar on Today: lead piece, queue, stats, recent covers. */
export function TodayDesk() {
  const library = useLibraryStore((s) => s.library);
  const stats = useDeskStats();
  const loading = useLibraryLoading();
  const inbox = useMemo(
    () => library.filter((i) => !i.archived).sort((a, b) => b.savedAt - a.savedAt),
    [library],
  );
  // The reader's own plan comes first; without one (or once it is read), the newest saves do.
  const plan = useUpNext();
  const lead = plan ? plan.unread[0] : inbox[0];
  const queue = (plan ? plan.unread : inbox).slice(1, 5);
  const queuedMinutes = useMemo(
    () => inbox.reduce((n, i) => n + (i.readingMinutes || 0), 0),
    [inbox],
  );
  // One pass for the week: how many were saved, and which of the last 7 days had a save.
  const { savedWeek, days } = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const firstDay = start.getTime() - 6 * 864e5;
    const weekAgo = Date.now() - 7 * 864e5;
    const days = Array.from({ length: 7 }, () => false);
    let savedWeek = 0;
    for (const i of library) {
      if (i.savedAt >= weekAgo) savedWeek += 1;
      const k = Math.floor((i.savedAt - firstDay) / 864e5);
      if (k >= 0 && k < 7) days[k] = true;
    }
    return { savedWeek, days };
  }, [library]);

  if ((loading && !lead) || plan?.next === "loading") return <DeskSkeleton />;

  if (!lead) {
    return (
      <p className="rd-empty rd-enter" style={enter(140)}>
        Nothing saved yet. Paste a link above and it lands here.
      </p>
    );
  }

  return (
    <>
      <ContinueListening />
      <div className="rd-grid-home">
        <article className="rd-card rd-continue rd-enter min-w-0" style={enter(140)}>
          <Link {...read(lead)} className="rd-cover-link" tabIndex={-1} aria-hidden="true">
            <Cover item={lead} size="lg" />
          </Link>
          <div className="rd-continue-body">
            <p className="rd-eyebrow break-words">
              {plan ? `Up next from ${plan.collection.name}` : "Newest on your desk"} ·{" "}
              {mins(lead.readingMinutes)}
            </p>
            <h3>{lead.title}</h3>
            {lead.excerpt ? <p className="rd-excerpt">{lead.excerpt}</p> : null}
            <div className="rd-row rd-actions">
              <Link {...read(lead)} className="rd-btn rd-btn-ink">
                Start reading
              </Link>
              <span className="rd-muted">
                {lead.author || lead.siteName} · saved {shortDate(lead.savedAt)}
              </span>
            </div>
          </div>
        </article>

        <aside className="rd-card rd-queue rd-enter min-w-0" style={enter(190)}>
          <div className="rd-row rd-between">
            <h2 className="rd-h2 rd-h2--sm">Up next</h2>
            {plan ? (
              plan.loading === 0 ? (
                <span className="rd-muted">~{mins(plan.minutes)} to go</span>
              ) : null
            ) : (
              <span className="rd-muted">~{mins(queuedMinutes)} on the desk</span>
            )}
          </div>
          {queue.length === 0 ? (
            <p className="rd-muted rd-pad">
              {plan ? "Nothing after this one." : "That's everything."}
            </p>
          ) : null}
          {queue.map((item, i) => (
            <Link key={item.id} {...read(item)} className="rd-queue-item">
              <span className="rd-n">{i + 1}</span>
              <div>
                <b>{item.title}</b>
                <small>
                  {item.author || item.siteName} · {mins(item.readingMinutes)}
                </small>
              </div>
              <span className="rd-pill">{cap(topicOf(item))}</span>
            </Link>
          ))}
          {plan ? (
            <Link
              to="/collections/$id"
              params={{ id: plan.collection.id }}
              className="rd-link flex min-h-11 min-w-0 items-center gap-1 border-t border-line"
            >
              <span className="min-w-0 truncate">Open {plan.collection.name}</span>
              <span aria-hidden="true">→</span>
            </Link>
          ) : null}
        </aside>
      </div>

      <div className="rd-stats rd-enter" style={enter(240)}>
        <div className="rd-card rd-stat">
          <b>{stats.inbox}</b>
          <span>on your desk</span>
        </div>
        <div className="rd-card rd-stat">
          <b>{savedWeek}</b>
          <span>saved in the last 7 days</span>
        </div>
        <div className="rd-card rd-stat">
          <b>{stats.vaultCount}</b>
          <span>highlights kept</span>
        </div>
        <div className="rd-card rd-stat">
          <span>Saving streak · last 7 days</span>
          <div className="rd-streak">
            {days.map((on, k) => (
              <i key={k} className={on ? "on" : ""} />
            ))}
          </div>
        </div>
      </div>

      <section className="rd-enter" style={enter(280)} aria-labelledby="shelf-heading">
        <div className="rd-section-head">
          <h2 id="shelf-heading" className="rd-h2">
            On your shelf
          </h2>
          <Link to="/library" className="rd-link">
            See all {inbox.length} →
          </Link>
        </div>
        <div className="rd-covers-row">
          {inbox.slice(0, 6).map((item, i) => (
            <Link
              key={item.id}
              {...read(item)}
              className="rd-cover-link rd-enter"
              style={enter(300 + [0, 40, 70, 95, 115, 130][i]!)}
            >
              <Cover item={item} />
              <p className="rd-meta">{mins(item.readingMinutes)}</p>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
