import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import { useOnline } from "@/hooks/use-offline-user.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { readOfflineLibrary, type OfflineLibrary } from "@/lib/pwa/offline-library.ts";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Shown in place of the app when Clerk can't be reached: the reading list this
 * device kept for the last confirmed user, to look through but not change.
 * The app starts as normal once the connection is back.
 */
export function OfflineLibraryScreen({ userId }: { userId: string }) {
  const [kept, setKept] = useState<OfflineLibrary | null | undefined>(undefined);
  const [query, setQuery] = useState("");
  const online = useOnline();

  useEffect(() => {
    let live = true;
    readOfflineLibrary(userId)
      .catch(() => null)
      .then((result) => live && setKept(result));
    return () => {
      live = false;
    };
  }, [userId]);

  const needle = query.trim().toLowerCase();
  const items = (kept?.items ?? []).filter(
    (item) =>
      !item.archived &&
      (!needle || `${item.title} ${item.author} ${item.siteName}`.toLowerCase().includes(needle)),
  );

  return (
    <main className="min-h-dvh bg-paper pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-ink">
      <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-8">
        <p className="kami-label flex items-center gap-2 text-ink-muted" role="status">
          <WifiOff className="size-4" aria-hidden="true" />
          {online ? "Can't check your session right now" : "You're offline"}
        </p>
        <h1 className="mt-2 font-display text-4xl tracking-tight">Your library</h1>
        <p className="mt-2 font-sans text-sm text-ink-muted">
          {kept === null
            ? "This device hasn't kept your list yet. Open KAMI once while connected and it will be here next time."
            : "Titles only. Opening and changing articles comes back with the connection."}
          {kept?.savedAt ? ` Last updated ${when.format(kept.savedAt)}.` : null}
        </p>
        {kept?.items.length ? (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles, authors, sites"
            aria-label="Search your offline library"
            className="mt-5 h-11 w-full rounded-full border border-line bg-surface px-4 font-sans text-base outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
          />
        ) : null}
        {kept?.upNext && !needle ? (
          <section className="mt-6" aria-labelledby="offline-up-next">
            <h2 id="offline-up-next" className="font-display text-2xl break-words">
              Up next from {kept.upNext.name}
            </h2>
            <ol className="mt-3 flex flex-col gap-2">
              {kept.upNext.items.map((item) => (
                <OfflineRow key={item.id} item={item} />
              ))}
            </ol>
            <h2 className="mt-8 font-display text-2xl">Everything on the shelf</h2>
          </section>
        ) : null}
        <ul className="mt-4 flex flex-col gap-2">
          {items.map((item) => (
            <OfflineRow key={item.id} item={item} />
          ))}
        </ul>
        {kept && !items.length ? (
          <p className="font-sans text-sm text-ink-muted">
            {needle ? "Nothing matches." : "Nothing on the shelf."}
          </p>
        ) : null}
        <Button variant="outline" className="mt-6" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </div>
    </main>
  );
}

function OfflineRow({ item }: { item: LibraryItem }) {
  return (
    <li className="rounded-2xl bg-surface px-4 py-3">
      <p className="font-display text-lg leading-snug break-words">{item.title}</p>
      <p className="mt-1 font-sans text-xs text-ink-muted">
        {[item.author, item.siteName, `${item.readingMinutes} min`].filter(Boolean).join(" · ")}
      </p>
    </li>
  );
}
