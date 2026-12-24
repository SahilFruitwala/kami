import type { ReactNode } from "react";

/** One small card in the middle of an otherwise empty page: a shared link, an invite. */
export function CardPage({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-ink">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 font-sans shadow-sm">
        <p className="mb-4 font-display text-2xl tracking-tight" translate="no">
          Kami
        </p>
        {children}
      </div>
    </main>
  );
}
