import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Hanko, KAMI_GLYPH } from "@/components/kami.tsx";
import { SUPPORT_EMAIL, SUPPORT_ISSUES_URL } from "@/lib/support-contact.ts";

const LINK = "text-persimmon underline underline-offset-4 hover:no-underline";

/** Frame for the plain public pages (privacy, support): readable without signing in. */
export function InfoPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-paper text-ink">
      <header className="mx-auto w-full max-w-[720px] px-5 pt-8 sm:px-7">
        <Link to="/" className="inline-flex items-center gap-2 font-display text-lg">
          <Hanko glyph={KAMI_GLYPH} className="size-6 text-[12px]" />
          <span translate="no">Kami</span>
        </Link>
      </header>
      <main className="mx-auto w-full max-w-[720px] px-5 pt-12 pb-24 sm:px-7">
        <h1 className="font-display text-4xl tracking-tight text-balance">{title}</h1>
        <div className="mt-4 font-sans text-base leading-relaxed text-ink-soft">{intro}</div>
        {children}
      </main>
      <footer className="border-t border-line">
        <nav
          aria-label="Footer"
          className="mx-auto flex w-full max-w-[720px] gap-5 px-5 py-7 font-sans text-sm text-ink-muted sm:px-7"
        >
          <Link to="/" className="hover:text-persimmon">
            Home
          </Link>
          <Link to="/privacy" className="hover:text-persimmon">
            Privacy
          </Link>
          <Link to="/support" className="hover:text-persimmon">
            Support
          </Link>
        </nav>
      </footer>
    </div>
  );
}

export function InfoSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-display text-xl tracking-tight">{title}</h2>
      <div className="mt-3 space-y-3 font-sans text-base leading-relaxed text-ink-soft [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={LINK} rel="noreferrer">
      {children}
    </a>
  );
}

/** How to reach whoever runs this KAMI. */
export function ContactLine() {
  return (
    <p>
      {SUPPORT_EMAIL ? (
        <>
          Write to <ExternalLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</ExternalLink>, or
          open{" "}
        </>
      ) : (
        "Open "
      )}
      <ExternalLink href={SUPPORT_ISSUES_URL}>an issue on GitHub</ExternalLink>. Issues are public,
      so leave out anything private.
    </p>
  );
}
