import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { SignIn } from "@clerk/tanstack-react-start";
import { KAMI_GLYPH } from "@/components/kami.tsx";
import { ThemeToggle } from "@/components/theme-toggle.tsx";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { safeReturnPath } from "@/lib/auth/return-path";

/**
 * Catch-all under `/login` so Clerk path steps (`/login/factor-one`, etc.) stay on
 * this page. A plain `/login` route misses those URLs; the root notFound
 * handler then sends the visitor home mid sign-in.
 */
export const Route = createFileRoute("/login/$")({
  component: LoginPage,
});

/** Where to land after sign-in: `?redirect_url=` (e.g. the share confirm), else `/app`. */
function returnPath(): string {
  if (typeof window === "undefined") return "/app";
  return safeReturnPath(new URLSearchParams(window.location.search).get("redirect_url"));
}

function LoginPage() {
  const { user, isPending } = useCurrentUserState();
  const router = useRouter();
  const next = returnPath();

  // Raw history replace: `next` is a checked same-origin path whose search the typed router can't know.
  useEffect(() => {
    if (user) router.history.replace(next);
  }, [user, next, router]);

  if (isPending) {
    return (
      <main className="grid min-h-dvh place-items-center bg-paper px-4 text-sm text-ink-muted">
        <p role="status" aria-live="polite">
          Checking your session…
        </p>
      </main>
    );
  }

  if (user) return null;

  return (
    <main className="relative min-h-dvh overflow-x-hidden bg-paper text-ink">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-72" />
      <div className="relative mx-auto flex w-full max-w-md flex-col px-4 py-10 sm:px-6">
        <div className="mb-10 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-full pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
          >
            <span
              className="kami-hanko flex size-7 items-center justify-center rounded-full font-display text-sm leading-none"
              lang="ja"
            >
              {KAMI_GLYPH}
            </span>
            <span className="font-display text-[22px] leading-none tracking-tight" translate="no">
              Kami
            </span>
          </Link>
          <ThemeToggle />
        </div>

        <h1 className="font-display text-5xl leading-none font-normal tracking-tight">
          Sign in to <span translate="no">Kami</span>
        </h1>
        <p className="mt-4 font-display text-lg leading-snug text-ink-soft">
          Your reading list stays with your account — save from any device, keep tags and highlights
          in sync.
        </p>
        <div className="mt-8 flex justify-center">
          <SignIn path="/login" signUpUrl="/sign-up" fallbackRedirectUrl={next} />
        </div>
        <p className="mt-6 text-xs text-ink-muted">
          Sign in or create an account with Clerk. Your library stays private to this app.
        </p>
      </div>
    </main>
  );
}
