/**
 * Shown while a client-only route (or the Clerk provider) is still loading,
 * so signed-in visitors see the Kami mark and a skeleton instead of a blank page.
 */
export function PageLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-6 text-ink">
      <div
        className="flex w-full max-w-sm flex-col items-center gap-4 text-center"
        role="status"
        aria-live="polite"
      >
        <p className="font-display text-2xl tracking-tight" translate="no">
          Kami
        </p>
        <div className="flex w-full flex-col gap-2.5" aria-hidden="true">
          <div className="h-11 animate-pulse rounded-md bg-paper-warm" />
          <div className="h-4 w-2/3 animate-pulse self-center rounded-full bg-paper-warm" />
          <div className="h-16 animate-pulse rounded-xl bg-paper-warm" />
        </div>
        <p className="text-sm text-ink-muted">{label}</p>
      </div>
    </main>
  );
}
