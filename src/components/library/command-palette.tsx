import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clapperboard,
  ClipboardPaste,
  Gift,
  House,
  Layers,
  LibraryBig,
  Link2,
  LoaderCircle,
  MapPin,
  Plus,
  Settings,
  Tv,
  Utensils,
  Vault,
} from "lucide-react";
import { toast } from "sonner";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command.tsx";
import {
  useAddShelfItem,
  useBookSearch,
  useFindShelfDuplicates,
  useLinkPreview,
  useTmdbSearch,
} from "@/hooks/use-shelf-queries.ts";
import { useLibraryStore } from "@/lib/store.ts";
import type { LibraryItem } from "@/lib/library-item.ts";
import { libraryApi } from "@/lib/api/library";
import { shelfPath, type ShelfTab } from "@/lib/shelves.ts";
import type { LookupResult, SaveUrlResult } from "@/lib/api/types";
import { errorMessage } from "@/lib/errors";
import { BulkSaveForm } from "@/components/library/bulk-save.tsx";
import { useBulkSave, MAX_BULK_URLS } from "@/hooks/use-bulk-save.ts";
import { OPEN_BULK_EVENT } from "@/lib/bulk-save-store.ts";
import { parseBulkUrls } from "@/lib/session-article.ts";

type AddPage = "home" | ShelfTab;

const ADD_PAGES: { id: ShelfTab; label: string; hint: string; icon: typeof Clapperboard }[] = [
  { id: "movie", label: "Movie", hint: "Search TMDB by title", icon: Clapperboard },
  { id: "tv", label: "TV series", hint: "Search TMDB by title", icon: Tv },
  { id: "book", label: "Book", hint: "Search Open Library", icon: BookOpen },
  { id: "wishlist", label: "Wishlist", hint: "Paste a product link", icon: Gift },
  { id: "place", label: "Place", hint: "Type a name", icon: MapPin },
  { id: "restaurant", label: "Restaurant", hint: "Type a name", icon: Utensils },
];

function looksLikeUrl(raw: string): boolean {
  const v = raw.trim();
  if (!v) return false;
  if (/^https?:\/\/\S+\.\S+/i.test(v)) return true;
  if (/^www\.\S+\.\S+/i.test(v)) return true;
  // bare domain + path, e.g. example.com/article
  if (/^[^\s@]+\.[a-z]{2,}(\/\S*)?$/i.test(v) && !v.includes(" ")) return true;
  return false;
}

function normalizeUrl(raw: string): string {
  const v = raw.trim();
  if (/^https?:\/\//i.test(v)) return v;
  return `https://${v}`;
}

/**
 * Global ⌘K palette (mounted in AppShell, so it works on every pane):
 * - paste a link → save article, or add it to the wishlist
 * - jump to a shelf search → live TMDB / Open Library / link-preview results
 *   with one-key add, or a manual fallback
 * - jump between panes, or open a bound work.
 */
/** Fired by the Add buttons; the palette listens and opens. `detail.query` pre-fills it. */
const OPEN_PALETTE_EVENT = "kami:open-palette";

export function CommandPalette({ onOpenItem }: { onOpenItem: (item: LibraryItem) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<AddPage>("home");
  const navigate = useNavigate();
  const library = useLibraryStore((s) => s.library);

  const bulk = useBulkSave(() => setOpen(false));
  const [savingUrl, setSavingUrl] = useState(false);
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(query);
  const addItem = useAddShelfItem();
  const findDupes = useFindShelfDuplicates();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    function onOpen(e: Event) {
      const seed = (e as CustomEvent<{ query?: string } | undefined>).detail?.query;
      if (seed) setQuery(seed);
      setOpen(true);
    }
    const onOpenBulk = () => {
      setOpen(true);
      bulk.setOpen(true);
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    window.addEventListener(OPEN_BULK_EVENT, onOpenBulk);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
      window.removeEventListener(OPEN_BULK_EVENT, onOpenBulk);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reset to home when the palette opens; clear the query when it closes
  // (but not while a save/add is still in flight).
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setPage("home");
      // A save still running, or with something to report, comes back first.
      bulk.setOpen(bulk.busy || bulk.outcomes !== null);
    }
    if (!open && wasOpen.current && !savingUrl && !addingKey) {
      setQuery("");
    }
    wasOpen.current = open;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, savingUrl, addingKey]);

  function openBulk(seed?: string) {
    if (seed) bulk.setDraft(seed);
    setQuery("");
    bulk.setOpen(true);
  }

  const urlLike = looksLikeUrl(query);
  const trimmedQuery = query.trim();
  const activeAddMeta = ADD_PAGES.find((p) => p.id === page);

  const shelfSearchOpen = open && (page === "movie" || page === "tv" || page === "book");
  const tmdbKind = page === "tv" ? "tv" : "movie";
  const tmdbQuery = useTmdbSearch(tmdbKind, deferredQuery, shelfSearchOpen && page !== "book");
  const booksQuery = useBookSearch(deferredQuery, shelfSearchOpen && page === "book");
  const lookupQuery = page === "book" ? booksQuery : tmdbQuery;
  const results = shelfSearchOpen ? (lookupQuery.data ?? null) : null;
  const searching = shelfSearchOpen && deferredQuery.trim().length >= 2 && lookupQuery.isFetching;

  const wishlistUrl =
    open && page === "wishlist" && looksLikeUrl(deferredQuery)
      ? normalizeUrl(deferredQuery.trim())
      : "";
  const linkPreviewQuery = useLinkPreview(wishlistUrl, Boolean(wishlistUrl));
  const linkPreview = linkPreviewQuery.data ?? null;
  const fetchingLink = Boolean(wishlistUrl) && linkPreviewQuery.isFetching;

  function close() {
    setOpen(false);
  }

  function go(
    to:
      | "/app"
      | "/library"
      | "/vault"
      | "/settings"
      | "/shelves/movies"
      | "/shelves/series"
      | "/shelves/books"
      | "/shelves/wishlist"
      | "/shelves/places"
      | "/shelves/restaurants",
  ) {
    close();
    void navigate({ to });
  }

  function goShelf(type: ShelfTab) {
    close();
    void navigate({ to: shelfPath(type) });
  }

  function openWork(item: LibraryItem) {
    close();
    onOpenItem(item);
  }

  function enterAdd(next: ShelfTab, seedQuery?: string) {
    // Keep the palette open when drilling into a shelf page — cmdk select
    // must not dismiss the dialog mid-flow (that flash looked like a stray popup).
    setOpen(true);
    setPage(next);
    if (seedQuery != null) setQuery(seedQuery);
  }

  /** The server stored the work (`/api/library/save`); open its canonical row. */
  function acceptSaved(result: SaveUrlResult, successLabel: string): boolean {
    if (!result.ok) return false;
    useLibraryStore.getState().upsertItem(result.item, { sync: false });
    toast.success(result.existed ? "Already in your list" : successLabel);
    close();
    void navigate({ to: "/read", search: { id: result.item.id } });
    return true;
  }

  async function saveArticleFromQuery(saveLinkOnly = false) {
    const raw = normalizeUrl(trimmedQuery);
    if (!raw || savingUrl) return;
    setSavingUrl(true);
    try {
      const result = await libraryApi.saveUrl(raw, { linkOnly: saveLinkOnly });
      if (acceptSaved(result, "Saved to your list")) return;
      // Fall back to a link-only save so the URL is never lost.
      if (!saveLinkOnly) {
        try {
          const fallback = await libraryApi.saveUrl(raw, { linkOnly: true });
          if (acceptSaved(fallback, "Saved link — clean copy unavailable")) return;
        } catch {
          // fall through to the error toast below
        }
      }
      toast.error(result.ok ? "Could not save that link." : result.error);
    } catch {
      toast.error(
        typeof navigator !== "undefined" && navigator.onLine === false
          ? "You're offline — connect and try again."
          : "Could not save that link. Try again.",
      );
    } finally {
      setSavingUrl(false);
    }
  }

  async function addShelfResult(r: LookupResult, type: ShelfTab) {
    const key = `${type}:${r.title}:${r.link ?? ""}`;
    if (addingKey || addItem.isPending || findDupes.isPending) return;
    setAddingKey(key);
    try {
      const cleaned = Object.fromEntries(
        Object.entries(r.metadata ?? {}).filter(([, v]) => v.trim() !== ""),
      );
      if (type === "movie" || type === "tv") {
        const matches = await findDupes.mutateAsync({
          type,
          title: r.title,
          tmdbId: cleaned.tmdbId,
        });
        if (matches.length > 0) {
          toast.message(`“${r.title}” is already on your shelf`, {
            action: {
              label: "View shelf",
              onClick: () => goShelf(type),
            },
          });
          close();
          return;
        }
      }
      // Drop oversize image URLs before the server Zod max(2000) — common on
      // product/CDN og:image links and was failing the whole wishlist save.
      const imageUrl = r.imageUrl?.trim();
      await addItem.mutateAsync({
        type,
        title: r.title.trim().slice(0, 300),
        link:
          r.link?.trim() ||
          (page === "wishlist" && urlLike ? normalizeUrl(trimmedQuery) : undefined),
        imageUrl: imageUrl && imageUrl.length <= 2000 ? imageUrl : undefined,
        metadata: Object.keys(cleaned).length ? cleaned : undefined,
        status: "to_try",
      });
      toast.success(`Added “${r.title}”`, {
        action: {
          label: "View shelf",
          onClick: () => goShelf(type),
        },
      });
      close();
    } catch (e) {
      const message = errorMessage(e, "Couldn't save that item.");
      if (message === "Already on your shelf") {
        toast.message(`“${r.title}” is already on your shelf`, {
          action: {
            label: "View shelf",
            onClick: () => goShelf(type),
          },
        });
        close();
      } else {
        toast.error(message);
      }
    } finally {
      setAddingKey(null);
    }
  }

  async function addManualTitle(type: ShelfTab) {
    const title = trimmedQuery || linkPreview?.title || "";
    if (!title.trim() || addingKey) return;
    const meta: Record<string, string> = {};
    if (linkPreview?.metadata.description) meta.description = linkPreview.metadata.description;
    if (linkPreview?.metadata.source) meta.source = linkPreview.metadata.source;
    await addShelfResult(
      {
        title: title.trim().slice(0, 300),
        link: urlLike ? normalizeUrl(trimmedQuery) : linkPreview?.link,
        imageUrl: linkPreview?.imageUrl,
        metadata: meta,
      },
      type,
    );
  }

  // The palette stays mounted while closed: only sort when it's open.
  const works = useMemo(
    () => (open ? [...library].sort((a, b) => b.savedAt - a.savedAt).slice(0, 40) : []),
    [open, library],
  );

  const placeholder =
    page === "home"
      ? "Paste a link to save, or search your library…"
      : page === "wishlist"
        ? "Paste a product link, or type a wishlist title…"
        : page === "place" || page === "restaurant"
          ? `Type the ${page}'s name, Enter adds it`
          : `${activeAddMeta?.hint ?? "Search"} — type to search, Enter adds`;

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={
        bulk.open
          ? "Save several links"
          : page === "home"
            ? "Add"
            : `Add ${activeAddMeta?.label ?? ""}`
      }
      description={
        page === "home"
          ? "Paste a link to save an article, or add to any of your shelves."
          : `Search and add ${activeAddMeta?.label ?? "items"} to your shelves.`
      }
      // taller so live results breathe
      className="sm:max-w-xl"
      shouldFilter={page === "home"}
    >
      {bulk.open ? (
        <div
          className="max-h-[calc(100dvh-4rem)] space-y-3 overflow-y-auto overscroll-contain p-4 sm:max-h-[min(40rem,calc(100dvh-6rem))]"
          // cmdk takes Enter and the arrow keys for its list, which this isn't.
          onKeyDown={(e) => {
            if (e.key !== "Escape" && !e.metaKey && !e.ctrlKey) e.stopPropagation();
          }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => bulk.setOpen(false)}
              disabled={bulk.busy}
              aria-label="Back"
              className="flex size-8 items-center justify-center rounded-full text-ink-muted hover:bg-paper-warm hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40 disabled:opacity-50"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </button>
            <div>
              <p className="text-sm font-medium">Save several links</p>
              <p className="text-xs text-muted-foreground">
                Up to {MAX_BULK_URLS}, one per line or separated by commas.
              </p>
            </div>
          </div>
          <BulkSaveForm autoFocus bulk={bulk} />
        </div>
      ) : (
        <>
          <CommandInput
            value={query}
            onPaste={(e) => {
              // Several links pasted at once go straight to the bulk form.
              const text = e.clipboardData.getData("text");
              if (page === "home" && parseBulkUrls(text).length > 1) {
                e.preventDefault();
                openBulk(text);
              }
            }}
            onValueChange={setQuery}
            placeholder={placeholder}
            onKeyDown={(e) => {
              if (e.key === "Escape" && page !== "home") {
                e.preventDefault();
                setPage("home");
              }
              // In a shelf page, Enter adds the raw query as a manual item.
              if (e.key === "Enter" && page !== "home" && trimmedQuery.length > 0) {
                // Let cmdk pick a highlighted result first; only manual-add when
                // there are no live results to choose from.
                if (results == null || results.length === 0) {
                  e.preventDefault();
                  void addManualTitle(page);
                }
              }
            }}
          />
          <CommandList>
            <CommandEmpty>
              {page !== "home" && trimmedQuery.length >= 2 ? (
                <button
                  type="button"
                  className="mx-auto flex items-center gap-2 rounded-full bg-hanko px-4 py-2 text-sm font-medium text-paper hover:bg-shu"
                  onClick={() => void addManualTitle(page)}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Add “{trimmedQuery.slice(0, 60)}” manually
                </button>
              ) : (
                "No results found."
              )}
            </CommandEmpty>

            {page === "home" ? (
              <>
                <CommandGroup heading="Add">
                  {urlLike ? (
                    <>
                      <CommandItem
                        value={`save article ${trimmedQuery}`}
                        keywords={["paste", "link", "url", "clip", "save article"]}
                        disabled={savingUrl}
                        onSelect={() => void saveArticleFromQuery(false)}
                      >
                        {savingUrl ? (
                          <LoaderCircle className="animate-spin" aria-hidden="true" />
                        ) : (
                          <ClipboardPaste aria-hidden="true" />
                        )}
                        <span className="truncate">Save article from link</span>
                        <CommandShortcut>↵</CommandShortcut>
                      </CommandItem>
                      <CommandItem
                        value={`wishlist from link ${trimmedQuery}`}
                        keywords={["wishlist", "product", "buy", "link"]}
                        onSelect={() => enterAdd("wishlist")}
                      >
                        <Gift aria-hidden="true" />
                        <span className="truncate">Add link to wishlist…</span>
                        <CommandShortcut>
                          <ArrowRight className="size-3.5" aria-hidden="true" />
                        </CommandShortcut>
                      </CommandItem>
                    </>
                  ) : null}
                  <CommandItem
                    value="add several links bulk save"
                    keywords={["bulk", "many", "multiple", "links", "paste", "save"]}
                    onSelect={() => openBulk(urlLike ? trimmedQuery : undefined)}
                  >
                    <Layers aria-hidden="true" />
                    <span className="truncate">Save several links…</span>
                    <CommandShortcut>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </CommandShortcut>
                  </CommandItem>
                  {ADD_PAGES.map((p) => (
                    <CommandItem
                      key={p.id}
                      value={`add ${p.label} ${p.hint}`}
                      keywords={[p.label.toLowerCase(), p.id, "add", "search", p.hint]}
                      onSelect={() => enterAdd(p.id, trimmedQuery.length >= 2 ? trimmedQuery : "")}
                    >
                      <p.icon aria-hidden="true" />
                      <span className="truncate">
                        Add {p.label.toLowerCase()}…
                        {trimmedQuery.length >= 2 && !urlLike ? (
                          <span className="text-muted-foreground">
                            {" "}
                            for “{trimmedQuery.slice(0, 40)}”
                          </span>
                        ) : null}
                      </span>
                      <CommandShortcut>
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </CommandShortcut>
                    </CommandItem>
                  ))}
                </CommandGroup>
                <CommandSeparator />
                <CommandGroup heading="Go to">
                  <CommandItem value="go home" onSelect={() => go("/app")}>
                    <House aria-hidden="true" />
                    Home
                    <CommandShortcut>G H</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go library" onSelect={() => go("/library")}>
                    <LibraryBig aria-hidden="true" />
                    Library
                    <CommandShortcut>G L</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go movies shelf" onSelect={() => go("/shelves/movies")}>
                    <Clapperboard aria-hidden="true" />
                    Movies
                    <CommandShortcut>G M</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go series tv shelf" onSelect={() => go("/shelves/series")}>
                    <Tv aria-hidden="true" />
                    Series
                    <CommandShortcut>G T</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go books shelf" onSelect={() => go("/shelves/books")}>
                    <BookOpen aria-hidden="true" />
                    Books
                    <CommandShortcut>G B</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go wishlist shelf" onSelect={() => go("/shelves/wishlist")}>
                    <Gift aria-hidden="true" />
                    Wishlist
                    <CommandShortcut>G W</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go places shelf" onSelect={() => go("/shelves/places")}>
                    <MapPin aria-hidden="true" />
                    Places
                    <CommandShortcut>G P</CommandShortcut>
                  </CommandItem>
                  <CommandItem
                    value="go restaurants shelf"
                    onSelect={() => go("/shelves/restaurants")}
                  >
                    <Utensils aria-hidden="true" />
                    Restaurants
                    <CommandShortcut>G R</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go vault highlights" onSelect={() => go("/vault")}>
                    <Vault aria-hidden="true" />
                    Vault
                    <CommandShortcut>G V</CommandShortcut>
                  </CommandItem>
                  <CommandItem value="go settings preferences" onSelect={() => go("/settings")}>
                    <Settings aria-hidden="true" />
                    Settings
                    <CommandShortcut>G S</CommandShortcut>
                  </CommandItem>
                </CommandGroup>
                <CommandSeparator />
                <CommandGroup heading="Works">
                  {works.map((item) => (
                    <CommandItem
                      key={item.id}
                      value={`${item.title} ${item.author ?? ""} ${item.siteName ?? ""} ${item.url} ${(item.tags ?? []).join(" ")} ${item.note ?? ""} ${(item.highlights ?? []).map((h) => `${h.text} ${h.note}`).join(" ")}`}
                      keywords={[...(item.tags ?? []), item.author ?? "", item.siteName ?? ""]}
                      onSelect={() => openWork(item)}
                    >
                      <BookOpen aria-hidden="true" />
                      <span className="truncate">{item.title}</span>
                      {item.highlights?.length ? (
                        <CommandShortcut>{item.highlights.length} inked</CommandShortcut>
                      ) : item.readingMinutes ? (
                        <CommandShortcut>{item.readingMinutes} min</CommandShortcut>
                      ) : null}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            ) : (
              <>
                <CommandGroup heading={`Add ${activeAddMeta?.label ?? ""}`}>
                  <CommandItem
                    value="__back"
                    keywords={["back", "home", "cancel"]}
                    onSelect={() => setPage("home")}
                  >
                    <ArrowLeft aria-hidden="true" />
                    Back to all commands
                    <CommandShortcut>esc</CommandShortcut>
                  </CommandItem>
                  {page === "wishlist" && urlLike ? (
                    <CommandItem
                      value={`save wishlist link ${trimmedQuery}`}
                      keywords={["fetch", "link", "wishlist", "product"]}
                      disabled={fetchingLink || addingKey != null}
                      onSelect={() => {
                        if (linkPreview) void addShelfResult(linkPreview, "wishlist");
                        else if (!fetchingLink) void addManualTitle("wishlist");
                      }}
                    >
                      {fetchingLink || addingKey ? (
                        <LoaderCircle className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Link2 aria-hidden="true" />
                      )}
                      <span className="truncate">
                        {fetchingLink
                          ? "Reading link…"
                          : linkPreview
                            ? `Add “${linkPreview.title.slice(0, 50)}” to wishlist`
                            : "Add link to wishlist"}
                      </span>
                      <CommandShortcut>↵</CommandShortcut>
                    </CommandItem>
                  ) : null}
                  {page === "wishlist" && !urlLike && trimmedQuery.length >= 2 ? (
                    <CommandItem
                      value={`manual wishlist ${trimmedQuery}`}
                      keywords={["manual", "wishlist", "add"]}
                      disabled={addingKey != null}
                      onSelect={() => void addManualTitle("wishlist")}
                    >
                      {addingKey ? (
                        <LoaderCircle className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Plus aria-hidden="true" />
                      )}
                      <span className="truncate">
                        Add “{trimmedQuery.slice(0, 50)}” to wishlist
                      </span>
                      <CommandShortcut>↵</CommandShortcut>
                    </CommandItem>
                  ) : null}
                  {page !== "wishlist" && trimmedQuery.trim().length >= 2 ? (
                    <CommandItem
                      value={`manual ${page} ${trimmedQuery}`}
                      keywords={["manual", "add", page]}
                      disabled={addingKey != null}
                      onSelect={() => void addManualTitle(page)}
                    >
                      {addingKey ? (
                        <LoaderCircle className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Plus aria-hidden="true" />
                      )}
                      <span className="truncate">
                        Add “{trimmedQuery.slice(0, 50)}” as {activeAddMeta?.label.toLowerCase()}
                      </span>
                      <CommandShortcut>↵</CommandShortcut>
                    </CommandItem>
                  ) : null}
                </CommandGroup>

                {!shelfSearchOpen ? null : (
                  <CommandGroup
                    heading={
                      searching
                        ? "Searching…"
                        : results?.length
                          ? "Results — pick to add"
                          : undefined
                    }
                  >
                    {searching
                      ? Array.from({ length: 3 }).map((_, i) => (
                          <CommandItem key={`skeleton-${i}`} value={`searching-${i}`} disabled>
                            <LoaderCircle className="animate-spin" aria-hidden="true" />
                            <span className="truncate text-muted-foreground">Searching…</span>
                          </CommandItem>
                        ))
                      : (results ?? []).map((r, i) => {
                          const key = `${page}:${r.title}:${r.link ?? i}`;
                          const busy = addingKey === key;
                          const sub = [r.metadata.year, r.metadata.genre, r.metadata.author]
                            .filter(Boolean)
                            .join(", ");
                          return (
                            <CommandItem
                              key={`${r.title}-${i}`}
                              value={`${r.title} ${sub} ${r.link ?? ""}`}
                              keywords={[r.title, r.metadata.author ?? "", r.metadata.year ?? ""]}
                              disabled={addingKey != null}
                              onSelect={() => void addShelfResult(r, page)}
                            >
                              {r.imageUrl ? (
                                <img
                                  src={r.imageUrl}
                                  alt=""
                                  loading="lazy"
                                  decoding="async"
                                  className="h-8 w-6 shrink-0 rounded border border-line object-cover"
                                />
                              ) : busy ? (
                                <LoaderCircle className="animate-spin" aria-hidden="true" />
                              ) : (
                                <Plus aria-hidden="true" />
                              )}
                              <span className="min-w-0 flex-1 truncate">
                                {r.title}
                                {sub ? (
                                  <span className="text-muted-foreground">, {sub}</span>
                                ) : null}
                              </span>
                              {busy ? (
                                <CommandShortcut>adding…</CommandShortcut>
                              ) : (
                                <CommandShortcut>add</CommandShortcut>
                              )}
                            </CommandItem>
                          );
                        })}
                  </CommandGroup>
                )}
                {shelfSearchOpen ? (
                  <p className="px-3 py-2 text-center text-[11px] text-muted-foreground">
                    {page === "book"
                      ? "Powered by Open Library."
                      : "This product uses the TMDB API but is not endorsed or certified by TMDB."}
                  </p>
                ) : null}
              </>
            )}
          </CommandList>
        </>
      )}
    </CommandDialog>
  );
}
