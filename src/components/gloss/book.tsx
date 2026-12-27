import { useState, type CSSProperties, type ReactNode } from "react";
import { Star } from "lucide-react";
import { SessionImage } from "@/components/session-image.tsx";
import { previewImageSrc } from "@/lib/image-url.ts";
import {
  bookSpineLook,
  familyVars,
  seeded,
  topicFamily,
  topicLabel,
  type TopicId,
} from "@/lib/gloss/palette.ts";
import { minutesLabel, domainOf } from "@/lib/gloss/format.ts";
import { topicIcon } from "@/lib/gloss/topic-icons.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { cn } from "@/lib/utils.ts";
import { GlossCta, Ornament, type PullOutApi } from "@/components/gloss/index.ts";

export function TopicIcon({ topic, className }: { topic: TopicId; className?: string }) {
  const Icon = topicIcon(topic);
  return <Icon className={cn("size-3.5", className)} strokeWidth={1.8} aria-hidden="true" />;
}

/** Spine face for the 3D book (fills its parent). */
export function BookSpineFace({ item, topic }: { item: LibraryItem; topic: TopicId }) {
  const look = bookSpineLook(item, topic);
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

/* ——— Cover ——— */

function CoverArt({ item, topic }: { item: LibraryItem; topic: TopicId }) {
  const src = item.heroImage ? previewImageSrc(item.heroImage) : null;
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return (
      <div className="g-cover-art">
        <SessionImage
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
        />
      </div>
    );
  }
  return (
    <div className="g-cover-art g-cover-art--plain">
      <TopicEngraving topic={topic} seed={item.id} />
    </div>
  );
}

export function BookCover({ item, topic }: { item: LibraryItem; topic: TopicId }) {
  const fam = topicFamily(topic);
  const year = new Date(item.published ?? item.savedAt).getFullYear();
  return (
    <div className="g-cover" style={familyVars(fam) as CSSProperties}>
      <div className="g-cover-frame" />
      <CoverArt item={item} topic={topic} />
      <p className="g-cover-meta">
        {topicLabel(topic, item.tags)} {Number.isFinite(year) ? year : ""}
      </p>
      <p className="g-cover-title">{item.title}</p>
      {item.author ? <p className="g-cover-author">{item.author}</p> : null}
    </div>
  );
}

/* ——— Engraving-style illustration (no bespoke art needed) ——— */

function TopicEngraving({
  topic,
  seed,
  className,
  iconScale = 1,
}: {
  topic: TopicId;
  seed: string;
  className?: string;
  iconScale?: number;
}) {
  const fam = topicFamily(topic);
  const rand = seeded(`${topic}:${seed}`);
  const pid = `h-${topic}-${seed.replace(/[^a-z0-9]/gi, "").slice(0, 10)}`;
  const sunX = 70 + rand() * 260;
  const sunY = 40 + rand() * 40;
  const hill = (base: number, amp: number) => {
    const a = rand() * 40;
    const b = rand() * 40;
    return `M0 ${base} C ${100 + a} ${base - amp}, ${180 + b} ${base + amp / 3}, 260 ${base - amp / 2} S 360 ${base - amp}, 400 ${base - amp / 3} L400 220 L0 220Z`;
  };
  const Icon = topicIcon(topic);
  return (
    <div
      className={cn("g-art relative size-full overflow-hidden", className)}
      style={{ color: fam.dark }}
    >
      <svg
        viewBox="0 0 400 220"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id={`${pid}-a`}
            width="5"
            height="5"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-30)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="5"
              stroke="currentColor"
              strokeWidth="1.1"
              opacity="0.55"
            />
          </pattern>
          <pattern
            id={`${pid}-b`}
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(40)"
          >
            <line x1="0" y1="0" x2="0" y2="4" stroke="currentColor" strokeWidth="1" opacity="0.8" />
          </pattern>
        </defs>
        {Array.from({ length: 7 }).map((_, i) => (
          <circle
            key={i}
            cx={sunX}
            cy={sunY}
            r={10 + i * 9}
            fill="none"
            stroke="currentColor"
            strokeWidth="0.8"
            opacity={0.5 - i * 0.06}
          />
        ))}
        <circle cx={sunX} cy={sunY} r="10" fill="currentColor" opacity="0.85" />
        <path d={hill(150, 40)} fill={`url(#${pid}-a)`} stroke="currentColor" strokeWidth="1" />
        <path d={hill(185, 30)} fill={`url(#${pid}-b)`} stroke="currentColor" strokeWidth="1" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center">
        <span
          className="flex items-center justify-center rounded-full"
          style={{
            width: `${34 * iconScale}%`,
            aspectRatio: "1",
            background: "var(--g-cream)",
            boxShadow: `0 0 0 1.5px ${fam.dark}, 0 0 0 6px var(--g-cream), 0 0 0 7px ${fam.dark}`,
          }}
        >
          <Icon className="size-[48%]" strokeWidth={1.3} aria-hidden="true" />
        </span>
      </span>
    </div>
  );
}

/* ——— Right page ——— */

export function BookPage({
  api,
  item,
  topic,
  onRead,
  onToggleFavorite,
  onToggleArchive,
}: {
  api: PullOutApi;
  item: LibraryItem;
  topic: TopicId;
  onRead: () => void;
  onToggleFavorite: () => void;
  onToggleArchive: () => void;
}) {
  const fam = topicFamily(topic);
  const [loading, setLoading] = useState(false);
  const year = new Date(item.published ?? item.savedAt).getFullYear();
  const domain = domainOf(item.canonicalUrl || item.url);
  const extraTags = (item.tags ?? []).filter((t) => t.toLowerCase() !== topic).slice(0, 3);
  const hl = item.highlights?.length ?? 0;
  const progress = item.archived
    ? "Finished"
    : hl > 0
      ? `In progress, ${hl} highlight${hl === 1 ? "" : "s"}`
      : "Not started";

  const children: ReactNode[] = [
    <div
      key="chips"
      className="flex flex-wrap items-center gap-2 font-sans text-[13px] text-ink-muted"
    >
      <span
        className="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 font-medium"
        style={{ background: fam.tint, color: fam.dark }}
      >
        <TopicIcon topic={topic} className="size-3" />
        {topicLabel(topic, item.tags)}
      </span>
      {Number.isFinite(year) ? <span>{year}</span> : null}

      <span>{minutesLabel(item.readingMinutes)}</span>
    </div>,
    <h2
      key="title"
      className="mt-4 font-display text-[clamp(22px,6.4cqw,30px)] leading-[1.15] text-ink"
    >
      {item.title}
    </h2>,
    item.author || item.siteName ? (
      <p key="author" className="mt-2 font-display text-[17px] italic text-ink-soft">
        {item.author || item.siteName}
      </p>
    ) : null,
    <div key="orn" className="mt-4">
      <Ornament color={fam.mid} />
    </div>,
    item.excerpt ? (
      <p
        key="sum"
        className="mt-4 line-clamp-4 font-display text-[16px] leading-[1.5] text-ink-soft"
      >
        {item.excerpt}
      </p>
    ) : null,
    extraTags.length ? (
      <div key="tags" className="mt-4 flex flex-wrap gap-1.5">
        {extraTags.map((t) => (
          <span
            key={t}
            className="inline-flex h-6 items-center rounded-full border border-line px-2.5 font-sans text-xs text-ink-soft"
          >
            {t}
          </span>
        ))}
      </div>
    ) : null,
    <div key="div" className="pt-5">
      <div className="h-px bg-line" />
      <p className="mt-3 font-sans text-[13px] text-ink-muted">{progress}</p>
    </div>,
    <div key="cta" className="mt-3">
      <GlossCta
        loading={loading}
        loadingLabel="Bringing it in"
        onClick={() => {
          setLoading(true);
          window.setTimeout(() => api.dissolve(onRead), 320);
        }}
      >
        Read in Kami
      </GlossCta>
    </div>,
    <div
      key="foot"
      className="mt-4 flex flex-wrap items-center justify-between gap-2 font-sans text-[13px] text-ink-muted"
    >
      <span className="flex items-center gap-3">
        {domain ? (
          <a
            href={item.canonicalUrl || item.url}
            target="_blank"
            rel="noreferrer"
            className="truncate hover:text-ink"
          >
            {domain} ↗
          </a>
        ) : null}
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-pressed={item.favorited}
          aria-label={item.favorited ? "Remove from favorites" : "Add to favorites"}
          className="flex size-7 items-center justify-center rounded-full hover:bg-paper-warm hover:text-ink"
        >
          <Star
            className={cn("size-4", item.favorited && "fill-current text-[#c99a2e]")}
            aria-hidden="true"
          />
        </button>
        <button type="button" onClick={onToggleArchive} className="hover:text-ink">
          {item.archived ? "Unarchive" : "Archive"}
        </button>
      </span>
      <button type="button" onClick={api.close} className="flex items-center gap-2 hover:text-ink">
        Put it back <kbd className="g-kbd">Esc</kbd>
      </button>
    </div>,
  ].filter(Boolean);

  return (
    <div className="g-page-scroll" style={{ containerType: "inline-size" }}>
      <div
        className="g-reveal flex min-h-full flex-col p-[clamp(18px,7cqw,36px)]"
        data-on={api.revealed === true ? "true" : api.revealed === "out" ? "out" : "false"}
      >
        {children.map((c, n) => (
          <div
            key={n}
            style={{ "--n": n } as CSSProperties}
            className={(c as { key?: string }).key === "div" ? "mt-auto" : undefined}
          >
            {c}
          </div>
        ))}
      </div>
    </div>
  );
}
