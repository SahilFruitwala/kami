import { useState, type CSSProperties, type ReactNode } from "react";
import { Check, Trash2 } from "lucide-react";
import {
  dvdLook,
  familyVars,
  giftLook,
  shelfBookLook,
  STATUS_DOT,
  vhsLook,
  type MediaShelfKind,
} from "@/lib/gloss/palette.ts";
import { statusLabels, statusText } from "@/lib/shelf-labels.ts";
import type { ShelfCard } from "@/lib/shelves.ts";
import { cn } from "@/lib/utils.ts";
import { GlossCta, Ornament, type PullOutApi } from "@/components/gloss/index.ts";

/**
 * The video shelf: Movies are VHS tapes in cardboard rental sleeves, Series
 * are DVD keepcases (fatter box sets for long-running shows). Same Gloss
 * pull-out as books — the sleeve turns to its front and opens like a
 * clamshell to show the tape or the disc.
 */

export type MediaKind = MediaShelfKind;

function Poster({ src, className }: { src: string | null; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return null;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
      className={className}
    />
  );
}

function WatchedSticker({ size = 18 }: { size?: number }) {
  return (
    <span
      className="g-sticker"
      style={{ width: size, height: size, background: "#D4491A", color: "#fff" }}
      aria-hidden="true"
    >
      <Check style={{ width: size * 0.6, height: size * 0.6 }} strokeWidth={3} />
    </span>
  );
}

function VhsSpineFace({ item }: { item: ShelfCard }) {
  const look = vhsLook(item.id, item.title);
  return (
    <span
      className="g-vhs-spine size-full"
      style={
        { "--sleeve": look.sleeve, "--sleeve-ink": look.ink, "--band": look.band } as CSSProperties
      }
    >
      <span className="g-vhs-band !h-[7%]" />
      <span className="g-vhs-title min-h-0 flex-1 py-[6%] text-[clamp(14px,3.6cqh,30px)]">
        {item.title}
      </span>
      <span className="g-vhs-logo mb-[4%] scale-[2]">VHS</span>
    </span>
  );
}

function VhsSleeve({ item }: { item: ShelfCard }) {
  const look = vhsLook(item.id, item.title);
  return (
    <div
      className="g-sleeve"
      style={{ "--sleeve": look.sleeve, "--sleeve-ink": look.ink } as CSSProperties}
    >
      <div className="g-sleeve-fallback">
        <p className="font-sans text-[max(12px,8cqw)] leading-[0.95] font-extrabold uppercase">
          {item.title}
        </p>
        {item.year ? (
          <p className="mt-2 font-sans text-[max(10px,3.5cqw)] font-semibold opacity-70">
            {item.year}
          </p>
        ) : null}
      </div>
      <Poster src={item.imageUrl} className="top-[11cqw]! h-[calc(100%-11cqw)]!" />
      <div className="g-sleeve-band">
        <span className="g-vhs-logo !text-[max(8px,3.6cqw)]">VHS</span>
        <span className="font-sans text-[max(7px,2.6cqw)] font-bold tracking-[0.2em] uppercase opacity-80">
          Home video
        </span>
      </div>
      {item.status === "done" ? (
        <span className="absolute right-[5cqw] bottom-[5cqw] z-[2]">
          <WatchedSticker size={28} />
        </span>
      ) : null}
    </div>
  );
}

function DvdSpineFace({ item }: { item: ShelfCard }) {
  const look = dvdLook(item.id, item.title, item.totalEpisodes);
  return (
    <span
      className="g-dvd-spine size-full justify-center"
      style={{ "--case": look.case, "--case-ink": look.ink } as CSSProperties}
    >
      <span className="g-dvd-logo scale-[2.4] pb-3">DVD</span>
      <span className="g-dvd-title min-h-0 max-h-[78%] text-[clamp(13px,3.2cqh,26px)]">
        {item.title}
      </span>
    </span>
  );
}

function DvdCase({ item }: { item: ShelfCard }) {
  const look = dvdLook(item.id, item.title, item.totalEpisodes);
  return (
    // Container on a wrapper: the case's own padding is in cqw, which can't
    // resolve against the element it sits on.
    <div className="size-full" style={{ containerType: "inline-size" }}>
      <div className="g-case" style={{ "--case": look.case } as CSSProperties}>
        <div className="g-case-insert">
          <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-br from-[#2b2f3a] to-[#0c0d10] p-[8cqw] text-white">
            <p className="font-sans text-[max(13px,8cqw)] leading-tight font-bold">{item.title}</p>
            {item.subtitle ? (
              <p className="mt-1 font-sans text-[max(10px,3.6cqw)] opacity-70">{item.subtitle}</p>
            ) : null}
          </div>
          <Poster src={item.imageUrl} />
          <div className="g-case-band">
            <span className="text-[max(8px,4cqw)] font-black italic tracking-tight">DVD</span>
            <span className="text-[max(6px,2.4cqw)] font-semibold tracking-[0.2em] uppercase opacity-75">
              {look.discs > 1 ? `${look.discs}-disc set` : "Video"}
            </span>
          </div>
          {item.status === "done" ? (
            <span className="absolute right-[5cqw] bottom-[5cqw] z-[2]">
              <WatchedSticker size={28} />
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ShelfBookSpineFace({ item }: { item: ShelfCard }) {
  const look = shelfBookLook(item);
  return (
    <span
      className="g-book-spine size-full justify-center"
      style={{ "--spine": look.color, "--spine-ink": look.ink } as CSSProperties}
    >
      <span className="g-spine-title max-h-[80%] font-display text-[clamp(12px,4.5cqh,22px)]">
        {item.title}
      </span>
    </span>
  );
}

function ShelfBookCover({ item }: { item: ShelfCard }) {
  const look = shelfBookLook(item);
  return (
    <div className="g-cover" style={familyVars(look.fam) as CSSProperties}>
      {item.imageUrl ? (
        <div className="absolute inset-0 bg-[var(--cover)]">
          <Poster src={item.imageUrl} className="size-full object-cover" />
        </div>
      ) : null}
      <div className="g-cover-frame" />
      {!item.imageUrl ? (
        <>
          <p className="g-cover-meta" style={{ marginTop: "14cqw" }}>
            {item.year ?? "Book"}
          </p>
          <p className="g-cover-title">{item.title}</p>
          {item.subtitle ? <p className="g-cover-author">{item.subtitle}</p> : null}
        </>
      ) : null}
      {item.status === "done" ? (
        <span className="absolute right-[5cqw] bottom-[5cqw] z-[2]">
          <WatchedSticker size={28} />
        </span>
      ) : null}
    </div>
  );
}

function GiftSpineFace({ item }: { item: ShelfCard }) {
  const look = giftLook(item.id, item.title);
  return (
    <span
      className="g-book-spine size-full justify-center"
      style={{ "--spine": look.paper, "--spine-ink": look.ink } as CSSProperties}
    >
      <span className="absolute inset-x-0 top-[8%] h-[4%]" style={{ background: look.ribbon }} />
      <span className="absolute inset-x-0 bottom-[8%] h-[4%]" style={{ background: look.ribbon }} />
      <span className="g-spine-title max-h-[70%] font-display text-[clamp(12px,4.5cqh,22px)]">
        {item.title}
      </span>
    </span>
  );
}

function GiftBox({ item }: { item: ShelfCard }) {
  const look = giftLook(item.id, item.title);
  return (
    <div className="size-full" style={{ containerType: "inline-size" }}>
      <div
        className="relative size-full overflow-hidden rounded-[3px]"
        style={{ background: look.paper, color: look.ink }}
      >
        {/* Ribbon crossing the box, with a bow at the crossing. */}
        <span
          className="absolute inset-y-0 left-1/2 w-[13cqw] -translate-x-1/2"
          style={{ background: look.ribbon }}
        />
        <span
          className="absolute inset-x-0 top-[62%] h-[13cqw]"
          style={{ background: look.ribbon }}
        />
        <div className="absolute inset-x-[9cqw] top-[8cqw] flex h-[56%] items-center justify-center overflow-hidden rounded-md bg-white shadow-md">
          <Poster src={item.imageUrl} className="size-full object-contain" />
          {!item.imageUrl ? (
            <span className="px-3 text-center font-display text-[max(14px,8cqw)] text-[#1b1712]">
              {item.title}
            </span>
          ) : null}
        </div>
        <div className="absolute inset-x-[9cqw] bottom-[7cqw] rounded-md bg-[#F6F1DE] px-[4cqw] py-[3cqw] text-[#1b1712] shadow-md">
          <p className="line-clamp-2 font-display text-[max(12px,5.4cqw)] leading-tight">
            {item.title}
          </p>
          {item.subtitle ? (
            <p className="mt-0.5 font-sans text-[max(10px,3.6cqw)] opacity-70">{item.subtitle}</p>
          ) : null}
        </div>
        {item.status === "done" ? (
          <span className="absolute top-[4cqw] right-[4cqw] z-[2]">
            <WatchedSticker size={28} />
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function MediaSpineFace({ kind, item }: { kind: MediaKind; item: ShelfCard }) {
  if (kind === "vhs") return <VhsSpineFace item={item} />;
  if (kind === "dvd") return <DvdSpineFace item={item} />;
  if (kind === "book") return <ShelfBookSpineFace item={item} />;
  return <GiftSpineFace item={item} />;
}

export function MediaCover({ kind, item }: { kind: MediaKind; item: ShelfCard }) {
  if (kind === "vhs") return <VhsSleeve item={item} />;
  if (kind === "dvd") return <DvdCase item={item} />;
  if (kind === "book") return <ShelfBookCover item={item} />;
  return <GiftBox item={item} />;
}

/* ——— Right page ——— */

export function MediaPage({
  api,
  item,
  kind,
  loading,
  busy,
  onOpenDetails,
  onToggleDone,
  onRemove,
}: {
  api: PullOutApi;
  item: ShelfCard;
  kind: MediaKind;
  loading: boolean;
  busy: boolean;
  onOpenDetails: () => void;
  onToggleDone: () => void;
  onRemove: () => void;
}) {
  const labels = statusLabels(
    kind === "vhs" ? "movie" : kind === "dvd" ? "tv" : kind === "book" ? "book" : "wishlist",
  );
  const isDone = item.status === "done";
  const eps = item.totalEpisodes ?? 0;
  const watched = item.episodesWatched ?? 0;
  const isBook = kind === "book";
  const isGift = kind === "gift";
  const pct = Math.min(100, Math.max(0, item.progressPercent ?? 0));
  const statusLine =
    item.status === "done"
      ? item.completedAt
        ? `${isBook ? "Finished" : isGift ? "Got it" : "Watched"} ${new Date(item.completedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
        : isBook
          ? "Finished"
          : isGift
            ? "Got it"
            : "Watched"
      : item.status === "in_progress"
        ? isBook
          ? `Reading${pct ? `, ${pct}% read` : ""}`
          : `Watching${item.lastEpisode ? `, last ${item.lastEpisode}` : ""}`
        : item.status === "abandoned"
          ? isBook
            ? "Set aside"
            : "Dropped"
          : isBook
            ? "Not read yet"
            : isGift
              ? "Still on the wish list"
              : "Not watched yet";

  const rows: { key: string; node: ReactNode; className?: string }[] = [
    {
      key: "chips",
      node: (
        <div className="flex flex-wrap items-center gap-2 font-sans text-[13px] text-ink-muted">
          <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line px-2.5 font-medium text-ink">
            <span
              className="size-1.5 rounded-full"
              style={{ background: STATUS_DOT[item.status] }}
              aria-hidden="true"
            />
            {statusText(labels, item.status)}
          </span>
          {item.year ? <span>{item.year}</span> : null}

          <span>
            {kind === "book"
              ? "Book"
              : kind === "vhs"
                ? "VHS"
                : eps
                  ? `DVD, ${eps} episodes`
                  : "DVD"}
          </span>
        </div>
      ),
    },
    {
      key: "title",
      node: (
        <h2 className="mt-4 font-display text-[clamp(22px,6.4cqw,30px)] leading-[1.15] text-ink">
          {item.title}
        </h2>
      ),
    },
    ...(item.subtitle && item.subtitle !== String(item.year ?? "")
      ? [
          {
            key: "sub",
            node: (
              <p className="mt-2 font-display text-[17px] italic text-ink-soft">{item.subtitle}</p>
            ),
          },
        ]
      : []),
    {
      key: "orn",
      node: (
        <div className="mt-4">
          <Ornament />
        </div>
      ),
    },
    ...(item.overview
      ? [
          {
            key: "over",
            node: (
              <p className="mt-4 line-clamp-5 font-display text-[16px] leading-[1.5] text-ink-soft">
                {item.overview}
              </p>
            ),
          },
        ]
      : []),
    ...(isBook && item.status !== "done" && pct > 0
      ? [
          {
            key: "pages",
            node: (
              <div className="mt-5">
                <div className="flex justify-between font-sans text-[12px] text-ink-muted tabular-nums">
                  <span>Progress</span>
                  <span>{pct}%</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper-warm">
                  <div
                    className="h-full w-full origin-left rounded-full bg-ink transition-transform duration-300 ease-[var(--ease-out)]"
                    style={{ transform: `scaleX(${pct / 100})` }}
                  />
                </div>
              </div>
            ),
          },
        ]
      : []),
    ...(kind === "dvd" && eps > 0
      ? [
          {
            key: "eps",
            node: (
              <div className="mt-5">
                <div className="flex justify-between font-sans text-[12px] text-ink-muted tabular-nums">
                  <span>Episodes</span>
                  <span>
                    {watched} / {eps}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper-warm">
                  <div
                    className="h-full w-full origin-left rounded-full bg-ink transition-transform duration-300 ease-[var(--ease-out)]"
                    style={{ transform: `scaleX(${Math.min(1, watched / eps)})` }}
                  />
                </div>
              </div>
            ),
          },
        ]
      : []),
    {
      key: "div",
      className: "mt-auto",
      node: (
        <div className="pt-5">
          <div className="h-px bg-line" />
          <p className="mt-3 font-sans text-[13px] text-ink-muted">{statusLine}</p>
        </div>
      ),
    },
    {
      key: "cta",
      node: (
        <div className="mt-3">
          <GlossCta
            loading={loading}
            loadingLabel={
              kind === "vhs"
                ? "Rewinding…"
                : kind === "dvd"
                  ? "Loading disc…"
                  : kind === "gift"
                    ? "Unwrapping…"
                    : "Turning pages…"
            }
            onClick={onOpenDetails}
          >
            {kind === "vhs"
              ? "Open the tape"
              : kind === "dvd"
                ? "Open the box set"
                : isGift
                  ? "Open Wish"
                  : "Open the book"}
          </GlossCta>
        </div>
      ),
    },
    {
      key: "foot",
      node: (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 font-sans text-[13px] text-ink-muted">
          <button
            type="button"
            disabled={busy}
            onClick={onToggleDone}
            aria-pressed={isDone}
            className="inline-flex items-center gap-1.5 hover:text-ink disabled:opacity-50"
          >
            <Check className={cn("size-4", isDone && "text-[#D4491A]")} aria-hidden="true" />
            {isDone ? labels.markTry : labels.markDone}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            className="inline-flex items-center gap-1.5 text-[#D4491A] hover:text-ink disabled:opacity-50"
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Remove
          </button>
          <button
            type="button"
            onClick={api.close}
            className="flex items-center gap-2 hover:text-ink"
          >
            Put it back <kbd className="g-kbd">Esc</kbd>
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="g-page-scroll" style={{ containerType: "inline-size" }}>
      <div
        className="g-reveal flex min-h-full flex-col p-[clamp(18px,7cqw,36px)]"
        data-on={api.revealed === true ? "true" : api.revealed === "out" ? "out" : "false"}
      >
        {rows.map((r, n) => (
          <div key={r.key} className={r.className} style={{ "--n": n } as CSSProperties}>
            {r.node}
          </div>
        ))}
      </div>
    </div>
  );
}
