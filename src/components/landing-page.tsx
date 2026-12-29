import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  Compass,
  Headphones,
  Highlighter,
  LibraryBig,
  Link2,
  Play,
  RotateCcw,
  RotateCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle.tsx";
import { Hanko, KAMI_GLYPH } from "@/components/kami.tsx";

// Hoisted static content — no per-render allocation.
// Every claim below maps to a real capability in src/:
// capture (paste / link-only / bookmarklet + extension → /capture), tidy (auto clean-up, restore original),
// reader (5 fonts, 3 paper tones), narration (on request, English only, allowance, saved position),
// highlights (3 inks, vault), shelves (movies/TV/books/wishlist/places/restaurants, episode tracker), library (tags, folders, ⌘K search), settings (JSON/OPML/CSV export).
const PILLARS = [
  {
    icon: Link2,
    title: "Save",
    copy: "Paste a link or use the bookmarklet or extension. Ads and footers are tidied away for you.",
  },
  {
    icon: Headphones,
    title: "Read or listen",
    copy: "A calm reader in your choice of type and paper, or have the article narrated, right where you left off.",
  },
  {
    icon: Highlighter,
    title: "Keep",
    copy: "Highlight in three inks, tag and file, find anything with ⌘K. Export your data anytime.",
  },
  {
    icon: LibraryBig,
    title: "Track",
    copy: "Shelves for movies, shows, books, a wishlist, places, and restaurants, with episode tracking and where to watch.",
  },
] as const;

// Statuses use the real shelf wording from src/lib/shelf-labels.ts.
const SHELF_ROWS = [
  { title: "Severance", kind: "Show", status: "Watching", episode: "S2 E6", progress: 60 },
  { title: "Piranesi", kind: "Book", status: "Reading" },
  { title: "Perfect Days", kind: "Movie", status: "To watch" },
  { title: "A fountain pen", kind: "Wishlist", status: "Wanted" },
] as const;

// Hand-drawn stand-ins for cover art: no third-party images on the landing page.
const SHELF_POSTERS: Record<(typeof SHELF_ROWS)[number]["title"], React.ReactNode> = {
  Severance: (
    <svg viewBox="0 0 40 60" className="size-full">
      <rect width="40" height="60" fill="#e8ece9" />
      <path d="M0 18h40M0 42h40M14 18v24M26 18v24" stroke="#9fb3ad" strokeWidth="0.75" />
      <rect x="17" y="24" width="6" height="14" fill="#2f4a46" />
      <circle cx="20" cy="21" r="1.6" fill="#2f4a46" />
      <rect x="0" y="52" width="40" height="8" fill="#2f4a46" />
    </svg>
  ),
  Piranesi: (
    <svg viewBox="0 0 40 60" className="size-full">
      <rect width="40" height="60" fill="#1f3550" />
      <path
        d="M4 60V30a6 6 0 0 1 12 0v30M24 60V30a6 6 0 0 1 12 0v30"
        fill="none"
        stroke="#c9d6e3"
        strokeWidth="1"
      />
      <path d="M0 50c6-3 10 3 20 0s14 3 20 0v10H0Z" fill="#4f7aa3" />
      <circle cx="30" cy="12" r="3" fill="#e9dcb8" />
    </svg>
  ),
  "Perfect Days": (
    <svg viewBox="0 0 40 60" className="size-full">
      <defs>
        <linearGradient id="landing-dawn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f2c48d" />
          <stop offset="1" stopColor="#d9725a" />
        </linearGradient>
      </defs>
      <rect width="40" height="60" fill="url(#landing-dawn)" />
      <circle cx="20" cy="30" r="7" fill="#fbe8c8" />
      <path d="M0 40h40v20H0Z" fill="#3c4a3f" />
      <path d="M6 40l4-10 4 10M26 40l4-12 4 12" fill="#3c4a3f" />
    </svg>
  ),
  "A fountain pen": (
    <svg viewBox="0 0 40 60" className="size-full">
      <rect width="40" height="60" fill="#2a2724" />
      <path d="M20 12l5 18-5 18-5-18Z" fill="#c9a75e" />
      <path d="M20 30v16" stroke="#2a2724" strokeWidth="0.8" />
      <circle cx="20" cy="30" r="1.2" fill="#2a2724" />
      <circle cx="20" cy="52" r="1.5" fill="#c84b31" />
    </svg>
  ),
};

const FAQS = [
  {
    q: "What if a site blocks saving?",
    a: "Save it link-only, paste the text yourself, or use the bookmarklet or extension. Your browser already has the page.",
  },
  {
    q: "How does listening work?",
    a: "Tap Listen in the reader and KAMI narrates the article in the background. The audio is private to you. English only for now, and it uses a narration allowance set by whoever runs your KAMI.",
  },
  {
    q: "What is Compass?",
    a: "A planner for goals, quarters, and habits. Link a book or article to a habit or milestone and see your progress week by week.",
  },
  {
    q: "Can I get my data out?",
    a: "Anytime from Settings: library JSON, OPML for RSS readers, and highlights as CSV.",
  },
  {
    q: "Is KAMI open source?",
    a: "Yes, under the MIT license. Read the code, contribute, or run your own.",
  },
] as const;

export function LandingPage() {
  return (
    <div className="kami-desk relative min-h-dvh overflow-x-clip text-ink [touch-action:manipulation]">
      <a
        href="#main"
        className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-2 focus-visible:left-2 focus-visible:z-[60] focus-visible:rounded-full focus-visible:bg-hanko focus-visible:px-4 focus-visible:py-2 focus-visible:text-sm focus-visible:text-paper"
      >
        Skip to content
      </a>

      <header className="fixed inset-x-0 top-0 z-50 bg-paper/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-[68px] w-full max-w-[1080px] items-center justify-between gap-2 px-[max(1.25rem,env(safe-area-inset-left))] sm:gap-3 sm:px-7">
          <Link
            to="/"
            className="group inline-flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
          >
            <Hanko
              glyph={KAMI_GLYPH}
              className="size-7 text-sm transition-transform duration-500 ease-[var(--ease-spring)] group-hover:rotate-12"
              title="Kami"
            />
            <span
              className="hidden font-display text-[24px] leading-none tracking-tight min-[360px]:block"
              translate="no"
            >
              Kami
            </span>
          </Link>
          <div className="flex items-center gap-1 sm:gap-2">
            <ThemeToggle />
            <Button type="button" variant="ghost" className="hidden h-10 sm:inline-flex" asChild>
              <Link to="/login/$">Sign in</Link>
            </Button>
            <Button type="button" className="h-10 rounded-full px-5" asChild>
              <Link to="/sign-up/$">Begin</Link>
            </Button>
          </div>
        </div>
      </header>

      <main id="main" className="pt-[calc(68px+env(safe-area-inset-top))]">
        {/* Hero */}
        <section
          aria-labelledby="hero-heading"
          className="mx-auto w-full max-w-[1080px] px-5 pt-16 pb-6 text-center sm:px-7 sm:pt-24"
        >
          <h1
            id="hero-heading"
            className="g-rise mx-auto max-w-[14ch] font-display text-[clamp(2.8rem,7vw,5.6rem)] leading-[1.02] font-normal tracking-[-0.025em] text-balance"
          >
            Save it now. Read or listen later.
          </h1>
          <p
            className="g-rise kami-body mx-auto mt-6 max-w-[40ch] font-display text-xl leading-snug text-pretty text-ink-soft sm:text-[22px]"
            style={{ animationDelay: "90ms" }}
          >
            A quiet place for the articles you mean to get to.
          </p>
          <div
            className="g-rise mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row"
            style={{ animationDelay: "180ms" }}
          >
            <Button
              type="button"
              size="lg"
              className="h-12 w-full rounded-full px-7 sm:w-auto"
              asChild
            >
              <Link to="/sign-up/$">Start your library</Link>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="h-12 w-full rounded-full px-7 sm:w-auto"
              asChild
            >
              <Link to="/login/$">Sign in</Link>
            </Button>
          </div>
        </section>

        {/* Preview: the reader sheet with the audio player beneath it */}
        <section
          aria-label="Preview of the Kami reader"
          className="g-rise mx-auto mt-14 w-full max-w-[780px] px-5 sm:px-7"
          style={{ animationDelay: "260ms" }}
        >
          <div className="kami-sheet-raised relative overflow-hidden" aria-hidden="true">
            <div className="px-7 pt-9 pb-7 sm:px-12 sm:pt-12">
              <p className="kami-label text-ink-muted">Essay, 9 min</p>
              <p className="mt-2 font-display text-3xl tracking-tight">A Field Guide to Focus</p>
              <p className="kami-body mt-4 font-display text-[19px] leading-[1.7] text-ink-soft">
                Attention is not something you find; it is something you make room for. Close the
                extra tabs, set the phone face down, and{" "}
                <mark className="rounded-sm bg-persimmon/25 px-0.5 text-ink">
                  give one page your whole mind
                </mark>
                . The rest will keep until tomorrow.
              </p>
            </div>
            <div className="flex items-center gap-3.5 border-t border-line px-7 py-4 sm:px-12">
              <RotateCcw className="size-4 text-ink-soft" />
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-persimmon text-white">
                <Play className="size-4 translate-x-px" />
              </span>
              <RotateCw className="size-4 text-ink-soft" />
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-line">
                <div className="landing-grow h-full w-[38%] rounded-full bg-persimmon" />
              </div>
              <span className="font-sans text-[13px] text-ink-muted tabular-nums">12:04</span>
              <span className="hidden rounded-full border border-line px-2.5 py-0.5 font-sans text-[12.5px] text-ink-soft tabular-nums sm:inline">
                1.25×
              </span>
            </div>
          </div>
        </section>

        {/* Tracker: a shelf in the same quiet style */}
        <section
          aria-labelledby="track-heading"
          className="mx-auto w-full max-w-[720px] px-5 pt-28 text-center sm:px-7"
        >
          <h2
            id="track-heading"
            className="font-display text-[clamp(1.8rem,3.4vw,2.6rem)] leading-[1.1] font-normal tracking-tight text-balance"
          >
            And everything you’re watching or reading next.
          </h2>
          <p className="mt-2.5 font-sans text-base text-ink-soft">
            Movies, shows, books, a wishlist, places, and restaurants on their own shelves.
          </p>
          <ul
            className="kami-sheet-raised mt-8 px-6 py-2 text-left sm:px-8"
            aria-label="Example shelf"
          >
            {SHELF_ROWS.map((row) => (
              <li
                key={row.title}
                className="group flex items-center gap-[18px] border-b border-line py-4 transition-transform duration-200 ease-[var(--ease-out)] last:border-b-0 hover:translate-x-1"
              >
                <span
                  aria-hidden="true"
                  className="h-[68px] w-[46px] shrink-0 overflow-hidden rounded-[7px] shadow-[0_1px_2px_rgb(28_26_23/0.2),0_6px_12px_-6px_rgb(28_26_23/0.35)] transition-transform duration-500 ease-[var(--ease-spring)] group-hover:scale-105 group-hover:-rotate-3"
                >
                  {SHELF_POSTERS[row.title]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-display text-lg tracking-tight">
                    {row.title}
                  </span>
                  <span className="mt-0.5 block font-sans text-sm text-ink-muted">
                    {row.kind}
                    {"episode" in row ? `, ${row.episode}` : ""}
                  </span>
                  {"episode" in row ? (
                    <span className="mt-2 block h-1 w-28 overflow-hidden rounded-full bg-line">
                      <span
                        className="landing-grow block h-full rounded-full bg-persimmon"
                        style={{ width: `${row.progress}%` }}
                      />
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 rounded-full border border-line px-3 py-0.5 font-sans text-[13.5px] text-ink-soft">
                  {row.status}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* Compass */}
        <section
          aria-labelledby="compass-heading"
          className="mx-auto w-full max-w-[720px] px-5 pt-28 text-center sm:px-7"
        >
          <Compass className="mx-auto size-5 text-persimmon" aria-hidden="true" />
          <h2
            id="compass-heading"
            className="mt-3 font-display text-[clamp(1.8rem,3.4vw,2.6rem)] leading-[1.1] font-normal tracking-tight text-balance"
          >
            Turn reading into a practice.
          </h2>
          <p className="mx-auto mt-2.5 max-w-[52ch] font-sans text-base text-ink-soft">
            Compass keeps your yearly goals, quarterly plans, and daily habits in one place, and
            links them to the books and articles that feed them.
          </p>
        </section>

        {/* Pillars */}
        <section
          aria-label="What Kami does"
          className="mx-auto w-full max-w-[1080px] px-5 py-28 sm:px-7"
        >
          <ul className="grid gap-10 sm:grid-cols-2 sm:gap-8 lg:grid-cols-4">
            {PILLARS.map((p) => (
              <li key={p.title}>
                <p.icon className="size-5 text-persimmon" aria-hidden="true" />
                <h2 className="mt-3 font-display text-2xl tracking-tight">{p.title}</h2>
                <p className="mt-2 font-sans text-[15px] leading-relaxed text-ink-soft">{p.copy}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* FAQ */}
        <section
          aria-labelledby="faq-heading"
          id="faq"
          className="mx-auto w-full max-w-[720px] scroll-mt-20 px-5 pb-8 sm:px-7"
        >
          <h2 id="faq-heading" className="font-display text-[28px] font-normal tracking-tight">
            Questions
          </h2>
          <div className="mt-3">
            {FAQS.map((f) => (
              <details key={f.q} className="group border-t border-line py-5 last:border-b">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm text-left font-display text-lg font-medium tracking-tight transition-colors hover:text-persimmon focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40 [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span
                    aria-hidden="true"
                    className="font-sans text-[22px] leading-none text-persimmon transition-transform duration-200 ease-[var(--ease-out)] group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 max-w-[60ch] font-sans text-[15px] leading-relaxed text-ink-soft">
                  {f.a}
                </p>
              </details>
            ))}
          </div>
        </section>

        {/* Final CTA */}
        <section
          aria-labelledby="cta-heading"
          className="mx-auto w-full max-w-[720px] px-5 pt-24 pb-28 text-center sm:px-7"
        >
          <h2
            id="cta-heading"
            className="font-display text-[clamp(2rem,4.4vw,3.2rem)] leading-[1.08] font-normal tracking-tight text-balance"
          >
            Leave the noise behind.
          </h2>
          <Button type="button" size="lg" className="mt-7 h-12 rounded-full px-7" asChild>
            <Link to="/sign-up/$">
              <BookOpen className="size-4" aria-hidden="true" />
              Start your library
            </Link>
          </Button>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-[1080px] flex-col items-center justify-between gap-3 px-5 py-7 font-sans text-sm text-ink-muted sm:flex-row sm:px-7">
          <span className="inline-flex items-center gap-2">
            <Hanko glyph={KAMI_GLYPH} className="size-5 text-[10px]" />
            <span className="font-display text-ink" translate="no">
              Kami
            </span>
            <span>MIT licensed</span>
          </span>
          <nav aria-label="Footer" className="flex gap-5">
            <a href="#faq" className="transition-colors hover:text-persimmon">
              FAQ
            </a>
            <Link to="/privacy" className="transition-colors hover:text-persimmon">
              Privacy
            </Link>
            <Link to="/support" className="transition-colors hover:text-persimmon">
              Support
            </Link>
            <Link to="/login/$" className="transition-colors hover:text-persimmon">
              Sign in
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
