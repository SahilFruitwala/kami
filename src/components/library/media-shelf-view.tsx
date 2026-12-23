import { Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Clapperboard,
  Gift,
  Disc3,
  Film,
  Layers,
  LayoutGrid,
  LoaderCircle,
  MapPin,
  Plus,
  SlidersHorizontal,
  Tv,
  Users,
  Utensils,
  X,
} from "lucide-react";
import { PosterGrid } from "@/components/library/poster-grid.tsx";
import { AppShell } from "@/components/app-shell.tsx";
import {
  GlossChip,
  GlossColumn,
  GlossEyebrow,
  GlossPage,
  GlossSearch,
  GlossStats,
  Segmented,
} from "@/components/gloss/index.ts";
import {
  MediaCover,
  MediaPage,
  MediaSpineFace,
  type MediaKind,
} from "@/components/gloss/media.tsx";
import { SpineCarousel } from "@/components/gloss/spine-carousel.tsx";
import { ShelfDetail } from "@/components/gloss/shelf-detail.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { AddShelfDialog } from "@/components/library/add-shelf-dialog.tsx";
import { SharedShelfDialog } from "@/components/library/shared-shelf-dialog.tsx";
import { NewSharedShelfDialog, ShelfSwitcher } from "@/components/library/shared-shelf-parts.tsx";
import { ShelfFolio } from "@/components/library/shelf-folio.tsx";
import { statusMeta, statusToApi } from "@/lib/shelf-status.ts";
import {
  SHELF_PAGE_SIZE,
  useDeleteShelfItem,
  useBookOverviewLookup,
  useSetShelfItemStatus,
  useShelfCounts,
  useShelfDetail,
  useShelfItems,
  useWatchProvidersBatch,
} from "@/hooks/use-shelf-queries.ts";
import { useSharedShelf, useSharedShelves } from "@/hooks/use-shared-shelves.ts";
import { ApiError } from "@/lib/api/client";
import { confirmAction } from "@/lib/confirm.ts";
import { errorMessage } from "@/lib/errors";
import { focusNextHeading, takeHeadingFocus } from "@/lib/focus.ts";
import { previewImageSrc } from "@/lib/image-url.ts";
import { sharedWithText } from "@/lib/shelf-sharing.ts";
import { STATUS_DOT } from "@/lib/gloss/palette.ts";
import { statusLabels } from "@/lib/shelf-labels.ts";
import { isPlaceTab, shelfPath, type ShelfCard, type ShelfTab } from "@/lib/shelves.ts";
import type { ShelvesSearch } from "@/lib/shelves-search.ts";
import { readLocal, usePersistedPref, writeLocal } from "@/lib/local-pref.ts";
import type { CountryWatch } from "@/lib/api/types.ts";
import { useShelfFilters } from "@/hooks/use-shelf-filters.ts";

const VIEWS = ["posters", "shelf"] as const;
const ARRANGES = ["status", "title", "year", "added"] as const;
type View = (typeof VIEWS)[number];
type Arrange = (typeof ARRANGES)[number];

/** A shelf holds far more than a grid page; fetch in bigger bites. */
const MEDIA_PAGE = SHELF_PAGE_SIZE * 5;
function guessCountry(): string {
  if (typeof navigator === "undefined") return "US";
  for (const loc of navigator.languages ?? [navigator.language]) {
    const region = loc.split("-")[1];
    if (region && region.length === 2) return region.toUpperCase();
  }
  return "US";
}

const regionNames =
  typeof Intl !== "undefined" && "DisplayNames" in Intl
    ? new Intl.DisplayNames(["en"], { type: "region" })
    : null;

/** Per-device "where to watch" filter: a country plus one streaming service. */
function useWatchFilter(tab: ShelfTab) {
  const [country, setCountryState] = useState(
    () => readLocal("kami-watch-country") ?? guessCountry(),
  );
  const [service, setServiceState] = useState<string | null>(() =>
    readLocal(`kami-${tab}-watch-service`),
  );
  return {
    country,
    service,
    setCountry: (code: string) => {
      setCountryState(code);
      writeLocal("kami-watch-country", code);
    },
    setService: (name: string | null) => {
      setServiceState(name);
      writeLocal(`kami-${tab}-watch-service`, name);
    },
  };
}

const STATUS_ORDER: ShelfCard["status"][] = ["in_progress", "to_try", "done", "abandoned"];

const COPY: Record<
  ShelfTab,
  { title: string; eyebrow: string; unit: [string, string]; empty: string }
> = {
  movie: {
    title: "Movies",
    eyebrow: "Video shelf, VHS",
    unit: ["tape", "tapes"],
    empty: "Search TMDB or paste a link to put your first tape on the shelf.",
  },
  tv: {
    title: "Series",
    eyebrow: "Video shelf, DVD box sets",
    unit: ["box set", "box sets"],
    empty: "Search TMDB or paste a link to shelve your first box set.",
  },
  book: {
    title: "Books",
    eyebrow: "Book shelf",
    unit: ["book", "books"],
    empty: "Search Open Library or paste a link to shelve your first book.",
  },
  wishlist: {
    title: "Wishlist",
    eyebrow: "Wish shelf",
    unit: ["wish", "wishes"],
    empty: "Paste a product link to wrap your first wish.",
  },
  place: {
    title: "Places",
    eyebrow: "Place shelf",
    unit: ["place", "places"],
    empty: "Add somewhere you want to go: a name is enough.",
  },
  restaurant: {
    title: "Restaurants",
    eyebrow: "Restaurant shelf",
    unit: ["restaurant", "restaurants"],
    empty: "Add somewhere you want to eat: a name is enough.",
  },
};

const KIND: Record<ShelfTab, MediaKind> = {
  movie: "vhs",
  tv: "dvd",
  book: "book",
  wishlist: "gift",
  // Only books have the spine view, so places need no cover art of their own.
  place: "book",
  restaurant: "book",
};
/** Icons for the page eyebrow and the "All" chip. */
const ICONS: Record<ShelfTab, [eyebrow: typeof Film, all: typeof Film]> = {
  movie: [Film, Clapperboard],
  tv: [Disc3, Tv],
  book: [BookOpen, BookOpen],
  wishlist: [Gift, Gift],
  place: [MapPin, MapPin],
  restaurant: [Utensils, Utensils],
};
const ACTIVE = {
  movie: "movies",
  tv: "series",
  book: "books",
  wishlist: "wishlist",
  place: "places",
  restaurant: "restaurants",
} as const;
const DETAIL_PATH = {
  movie: "/shelves/movies/$id",
  tv: "/shelves/series/$id",
  book: "/shelves/books/$id",
  place: "/shelves/places/$id",
  restaurant: "/shelves/restaurants/$id",
} as const;

/**
 * One shelf page. Movies and Series are a video-rental shelf (Gloss): VHS tapes for films,
 * DVD keepcases for shows. Pull one out, it turns to its sleeve and opens to
 * show the tape or disc; "Open" dissolves into the detail page.
 */
export function MediaShelfView({ tab, search }: { tab: ShelfTab; search: ShelvesSearch }) {
  const navigate = useNavigate();
  /** Set when this is a shared shelf; the page is remounted when it changes. */
  const shelfId = search.shelf;
  const sharedShelves = useSharedShelves();
  const sharedQuery = useSharedShelf(shelfId);
  const shared = sharedQuery.data ?? null;
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const { query, setQuery, deferredQuery, status, setStatus, limit, loadMore, urlSearch } =
    useShelfFilters(tab, search, MEDIA_PAGE);
  const kind: MediaKind = KIND[tab];
  const copy = COPY[tab];
  const isBook = tab === "book";
  const [EyebrowIcon, AllIcon] = ICONS[tab];
  const labels = statusLabels(tab);
  const [view, setView] = usePersistedPref<View>(`kami-${tab}-view-v2`, VIEWS, "posters");
  const [arrange, setArrange] = usePersistedPref<Arrange>(
    `kami-${tab}-arrange`,
    ARRANGES,
    "status",
  );
  const [addOpen, setAddOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ id: string; from: DOMRect } | null>(null);
  const setStatusMutation = useSetShelfItemStatus();
  const deleteMutation = useDeleteShelfItem();
  // Only books offer a view choice; the other shelves are always poster/card grids.
  const shownView: View = isBook ? view : "posters";

  const detailQuery = useShelfDetail(tab, detailId);
  const countsQuery = useShelfCounts();
  const itemsQuery = useShelfItems({
    type: tab,
    shelfId,
    status: statusToApi(status),
    query: deferredQuery,
    limit,
  });
  const items = useMemo(() => {
    if (itemsQuery.isPending && !itemsQuery.data) return null;
    const cards = itemsQuery.data ?? [];
    // Other people's image addresses go through our proxy, so they can't see who looks.
    return shelfId
      ? cards.map((c) => (c.imageUrl ? { ...c, imageUrl: previewImageSrc(c.imageUrl) } : c))
      : cards;
  }, [itemsQuery.isPending, itemsQuery.data, shelfId]);
  const hasMore = items != null && items.length >= limit;
  const shelfCount = shelfId ? (shared?.itemCount ?? null) : (countsQuery.data?.[tab] ?? null);

  const ownName = `My ${copy.title.toLowerCase()}`;
  const sameType = sharedShelves.data?.shelves.filter((s) => s.type === tab) ?? [];
  // Nothing about sharing shows until you have a shared shelf or may make one.
  const sharing = shelfId != null || sharedShelves.data?.canCreate === true || sameType.length > 0;
  /** Gone, or no longer shared with you. An old copy may still be in hand, so ask the errors first. */
  const lost =
    shelfId != null &&
    (sharedQuery.data === null ||
      (itemsQuery.error instanceof ApiError && itemsQuery.error.status === 404));
  const failed = shelfId != null && !lost && !shared && sharedQuery.isError;
  const pickShelf = (shelf: string | undefined) => {
    focusNextHeading();
    void navigate({ to: shelfPath(tab), search: { shelf } });
  };
  // Came from the switcher, a dialog or an invite, whose button is gone now.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeHeadingFocus()) headingRef.current?.focus();
  }, []);

  const listSearch = urlSearch;

  const watchable = tab === "movie" || tab === "tv";
  const watch = useWatchFilter(tab);
  const tmdbIds = useMemo(
    () =>
      watchable && items
        ? [...new Set(items.flatMap((it) => (it.tmdbId != null ? [String(it.tmdbId)] : [])))].sort()
        : [],
    [watchable, items],
  );
  const providersQuery = useWatchProvidersBatch(
    tab === "tv" ? "tv" : "movie",
    tmdbIds,
    watchable && (optionsOpen || watch.service != null),
  );
  const providers = providersQuery.data;
  const countries = useMemo(() => {
    const codes = new Set<string>([watch.country]);
    for (const list of Object.values(providers ?? {})) for (const c of list) codes.add(c.code);
    return [...codes]
      .map((code) => ({ code, name: regionNames?.of(code) ?? code }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [providers, watch.country]);
  const services = useMemo(() => {
    const tally = new Map<string, number>();
    for (const list of Object.values(providers ?? {})) {
      const c = list.find((x) => x.code === watch.country);
      for (const p of c?.streaming ?? []) tally.set(p.name, (tally.get(p.name) ?? 0) + 1);
    }
    if (watch.service && !tally.has(watch.service)) tally.set(watch.service, 0);
    return [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [providers, watch.country, watch.service]);
  const serviceFilter = watchable ? watch.service : null;
  const watchPending = serviceFilter != null && !providers;

  const sorted = useMemo(() => {
    if (!items) return [];
    let list = [...items];
    if (serviceFilter && providers) {
      list = list.filter((it) => {
        const here: CountryWatch | undefined =
          it.tmdbId == null
            ? undefined
            : providers[String(it.tmdbId)]?.find((c) => c.code === watch.country);
        return here?.streaming.some((p) => p.name === serviceFilter) ?? false;
      });
    }
    if (arrange === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (arrange === "year") list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    else if (arrange === "added") list.sort((a, b) => b.createdAt - a.createdAt);
    return list;
  }, [items, arrange, serviceFilter, providers, watch.country]);

  const shelfItems = useMemo(
    () =>
      arrange !== "status" || status !== "all"
        ? sorted
        : STATUS_ORDER.flatMap((st) => sorted.filter((it) => it.status === st)),
    [sorted, arrange, status],
  );

  /** Wishlist items open the product page (or a dialog); everything else opens its own page. */
  function openItem(card: ShelfCard) {
    if (tab === "wishlist") {
      // On a shared shelf, show it first: who added it, and their notes.
      if (card.link && !shelfId) window.open(card.link, "_blank", "noopener,noreferrer");
      else setDetailId(card.id);
      return;
    }
    void navigate({
      to: DETAIL_PATH[tab],
      params: { id: card.id },
      search: listSearch,
    });
  }

  const statusChips = statusMeta(tab);
  const animateKey = `${status}|${arrange}|${deferredQuery}|${serviceFilter ?? ""}`;
  const pickedItem = picked ? (items?.find((it) => it.id === picked.id) ?? null) : null;
  // A book opened from the shelf without a synopsis gets one from Open Library.
  useBookOverviewLookup(picked?.id ?? "", isBook && pickedItem != null && !pickedItem.overview);
  const unitOne = copy.unit[0];

  const switcher = sharing ? (
    <>
      <ShelfSwitcher
        ownName={ownName}
        shelves={sameType}
        current={shelfId}
        canCreate={sharedShelves.data?.canCreate ?? false}
        onPick={pickShelf}
        onCreate={() => setCreating(true)}
      />
      <NewSharedShelfDialog
        open={creating}
        type={tab}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          pickShelf(id);
        }}
      />
    </>
  ) : null;

  // A link can name a shelf of another type: open it where it belongs.
  if (shared && !lost && shared.type !== tab)
    return <Navigate to={shelfPath(shared.type)} search={{ shelf: shared.id }} replace />;

  if (lost || failed) {
    return (
      <AppShell active={ACTIVE[tab]} onOpenItem={() => undefined}>
        <GlossPage>
          <GlossColumn className="pt-10 pb-16 sm:pt-14">
            {switcher}
            <div role="alert" className="flex flex-col items-center py-16 text-center">
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="font-display text-[28px] tracking-tight text-ink outline-none"
              >
                {lost ? "This shelf isn’t open to you" : "Couldn’t open this shelf"}
              </h1>
              <p className="mt-2 max-w-sm font-sans text-sm text-ink-muted">
                {lost
                  ? "It was deleted, or it isn’t shared with you any more. Your own shelf is just as you left it."
                  : errorMessage(sharedQuery.error, "Please try again.")}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {failed ? (
                  <button
                    type="button"
                    className="g-btn g-btn--ink"
                    onClick={() => void sharedQuery.refetch()}
                  >
                    Try again
                  </button>
                ) : null}
                <button
                  type="button"
                  className="g-btn g-btn--ghost"
                  onClick={() => pickShelf(undefined)}
                >
                  Go to {ownName.toLowerCase()}
                </button>
              </div>
            </div>
          </GlossColumn>
        </GlossPage>
      </AppShell>
    );
  }

  return (
    <AppShell active={ACTIVE[tab]} onOpenItem={() => undefined}>
      <GlossPage>
        <GlossColumn className="pt-10 pb-6 sm:pt-14">
          {switcher}
          <GlossEyebrow
            icon={
              shelfId ? (
                <Users className="size-4" aria-hidden="true" />
              ) : (
                <EyebrowIcon className="size-4" aria-hidden="true" />
              )
            }
          >
            {shelfId ? `Shared shelf, ${copy.title}` : copy.eyebrow}
          </GlossEyebrow>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="g-h1 min-w-0 text-ink outline-none [overflow-wrap:anywhere]"
            >
              {!shelfId ? (
                copy.title
              ) : shared ? (
                shared.name
              ) : (
                <>
                  <span className="sr-only">Loading shared shelf</span>
                  <Skeleton className="h-[1em] w-64 max-w-full" />
                </>
              )}
            </h1>
            <div className="mb-2 flex items-center gap-2">
              <button
                type="button"
                className="g-btn g-btn--ink"
                disabled={shelfId != null && !shared}
                onClick={() => setAddOpen(true)}
              >
                <Plus className="size-4" aria-hidden="true" />
                Add to shelf
              </button>
            </div>
          </div>
          {shared ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-paper-warm px-4 py-3">
              <p className="min-w-0 flex-1 basis-60 font-sans text-sm text-ink-soft [overflow-wrap:anywhere]">
                {shared.memberCount > 1 && shared.sharingOn ? (
                  <>
                    <strong className="font-semibold text-ink">
                      {sharedWithText(shared.members)}
                    </strong>{" "}
                    see and change everything here: the same notes, the same progress.
                  </>
                ) : shared.sharingOn ? (
                  "Only you can see this shelf so far. Invite people to share it."
                ) : (
                  "Only you can see this shelf, because sharing is switched off for your account."
                )}
              </p>
              <button
                type="button"
                className="g-btn g-btn--ghost"
                aria-haspopup="dialog"
                onClick={() => setManaging(true)}
              >
                <Users className="size-4" aria-hidden="true" />
                {shared.role === "owner" ? "People and invites" : "People and activity"}
              </button>
            </div>
          ) : sharing && !shelfId ? (
            <p className="mt-4 font-sans text-sm text-ink-muted">Only you can see this shelf.</p>
          ) : null}
          <div className="mt-4">
            <GlossStats
              parts={[
                { value: shelfCount ?? "…", label: shelfCount === 1 ? copy.unit[0] : copy.unit[1] },
                ...(items
                  ? [
                      {
                        value: items.filter((i) => i.status === "done").length,
                        label: labels.done.toLowerCase(),
                      },
                      ...(isPlaceTab(tab)
                        ? []
                        : [
                            {
                              value: items.filter((i) => i.status === "in_progress").length,
                              label: labels.inProgress.toLowerCase(),
                            },
                          ]),
                      {
                        value: items.filter((i) => i.status === "to_try").length,
                        label: labels.toTry.toLowerCase(),
                      },
                    ]
                  : []),
              ]}
            />
            {status !== "all" && items ? (
              <p className="mt-1 font-sans text-xs text-ink-muted">
                Counts are for the {copy.unit[1]} on screen.
              </p>
            ) : null}
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            {isBook ? (
              <Segmented<View>
                label="Shelf view"
                value={shownView}
                onChange={setView}
                options={[
                  {
                    id: "posters",
                    label: "Posters",
                    icon: <LayoutGrid className="size-4" aria-hidden="true" />,
                  },
                  {
                    id: "shelf",
                    label: "Shelf",
                    icon: <Layers className="size-4" aria-hidden="true" />,
                  },
                ]}
              />
            ) : null}
            <GlossSearch
              id="media-search"
              value={query}
              onChange={setQuery}
              placeholder={`Search ${copy.title.toLowerCase()}`}
              className="w-full sm:w-72"
            />
            <button
              type="button"
              className="g-btn g-btn--ghost ml-auto h-10 px-4"
              aria-pressed={optionsOpen}
              aria-expanded={optionsOpen}
              aria-controls="shelf-options"
              onClick={() => setOptionsOpen((v) => !v)}
            >
              <SlidersHorizontal className="size-4" aria-hidden="true" />
              Options
            </button>
          </div>

          {optionsOpen ? (
            <div id="shelf-options" className="kami-sheet g-rise mt-4 grid gap-2 p-5 sm:p-6">
              <span className="font-sans text-sm text-ink-muted">Arrange by</span>
              <Segmented<Arrange>
                size="sm"
                label="Arrange by"
                value={arrange}
                onChange={setArrange}
                options={[
                  { id: "status", label: "Status" },
                  { id: "title", label: "Title" },
                  ...(isPlaceTab(tab) ? [] : [{ id: "year" as const, label: "Year" }]),
                  { id: "added", label: "Added" },
                ]}
              />
              {watchable ? (
                <div className="mt-3 grid gap-2">
                  <span className="font-sans text-sm text-ink-muted">Streaming on</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Country"
                      className="g-btn g-btn--ghost h-9 px-3 text-sm"
                      value={watch.country}
                      onChange={(e) => watch.setCountry(e.target.value)}
                    >
                      {countries.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Streaming service"
                      className="g-btn g-btn--ghost h-9 px-3 text-sm"
                      value={watch.service ?? ""}
                      onChange={(e) => watch.setService(e.target.value || null)}
                    >
                      <option value="">Any service</option>
                      {services.map(([name, n]) => (
                        <option key={name} value={name}>
                          {name} ({n})
                        </option>
                      ))}
                    </select>
                    {providersQuery.isFetching ? (
                      <LoaderCircle
                        className="size-4 animate-spin text-ink-muted"
                        aria-label="Checking where to watch"
                      />
                    ) : null}
                  </div>
                  <p className="font-sans text-xs text-ink-faint">
                    Checks the {tmdbIds.length} {tmdbIds.length === 1 ? copy.unit[0] : copy.unit[1]}{" "}
                    loaded with a TMDB match. Data from JustWatch via TMDB.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap gap-2" aria-label="Filter by status">
            {statusChips.map((s) => (
              <GlossChip
                key={s.id}
                active={status === s.id}
                onClick={() => setStatus(s.id)}
                icon={
                  s.id === "all" ? (
                    <AllIcon className="size-3" aria-hidden="true" />
                  ) : (
                    <span
                      className="size-2 rounded-full"
                      style={{ background: STATUS_DOT[s.id] }}
                    />
                  )
                }
              >
                {s.label}
              </GlossChip>
            ))}
            {serviceFilter ? (
              <GlossChip
                active
                onClick={() => watch.setService(null)}
                icon={<X className="size-3" aria-hidden="true" />}
              >
                On {serviceFilter}, {regionNames?.of(watch.country) ?? watch.country}
              </GlossChip>
            ) : null}
          </div>
        </GlossColumn>

        <GlossColumn className="pt-6 pb-16">
          {items == null || watchPending ? (
            <ShelfSkeleton kind={kind} />
          ) : serviceFilter && items.length > 0 && sorted.length === 0 ? (
            <div className="flex flex-col items-center py-16 text-center">
              <p className="font-display text-[28px] tracking-tight text-ink">
                Nothing here is on {serviceFilter}
              </p>
              <p className="mt-2 max-w-sm font-sans text-sm text-ink-muted">
                None of these {copy.unit[1]} stream on {serviceFilter} in{" "}
                {regionNames?.of(watch.country) ?? watch.country} right now.
              </p>
              <button
                type="button"
                className="g-btn g-btn--ghost mt-5"
                onClick={() => watch.setService(null)}
              >
                Any service
              </button>
            </div>
          ) : shelfId && itemsQuery.isError && !itemsQuery.data ? (
            <div role="alert" className="flex flex-col items-center py-16 text-center">
              <p className="font-display text-[28px] tracking-tight text-ink">
                Couldn’t load what’s on it
              </p>
              <p className="mt-2 max-w-sm font-sans text-sm text-ink-muted">
                {errorMessage(itemsQuery.error, "Please try again.")}
              </p>
              <button
                type="button"
                className="g-btn g-btn--ghost mt-5"
                onClick={() => void itemsQuery.refetch()}
              >
                Try again
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center py-16 text-center">
              <p className="font-display text-[28px] tracking-tight text-ink">
                {query
                  ? `Nothing matches “${query}”`
                  : (shelfCount ?? 0) > 0
                    ? "Nothing under this label"
                    : "An empty shelf"}
              </p>
              <p className="mt-2 max-w-sm font-sans text-sm text-ink-muted">
                {query || (shelfCount ?? 0) > 0
                  ? "Try another filter, or search the whole shelf."
                  : copy.empty}
              </p>
              {query || (shelfCount ?? 0) > 0 ? (
                <button
                  type="button"
                  className="g-btn g-btn--ghost mt-5"
                  onClick={() => {
                    setQuery("");
                    setStatus("all");
                  }}
                >
                  Show everything
                </button>
              ) : (
                <button
                  type="button"
                  className="g-btn g-btn--ink mt-5"
                  onClick={() => setAddOpen(true)}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Add your first {unitOne}
                </button>
              )}
            </div>
          ) : shownView === "posters" ? (
            <PosterGrid
              items={sorted}
              tab={tab}
              filtered={status !== "all"}
              sharedShelf={shared?.name}
              onOpen={openItem}
            />
          ) : (
            <>
              <SpineCarousel<ShelfCard>
                key={animateKey}
                items={shelfItems}
                getId={(it) => it.id}
                ariaLabel={`${copy.title} shelf`}
                renderSpine={(it) => <MediaSpineFace kind={kind} item={it} />}
                renderCover={(it) => <MediaCover kind={kind} item={it} />}
                caption={(it) => [it.title, it.subtitle].filter(Boolean).join(" · ")}
                onOpen={(it, from) => setPicked({ id: it.id, from })}
              />
              <p className="mt-4 text-center font-sans text-[13px] text-ink-muted">
                Swipe or use the arrow keys to walk the shelf, click the middle book to open it.
              </p>
            </>
          )}
          {hasMore ? (
            <div className="mt-10 flex justify-center">
              <button
                type="button"
                className="g-btn g-btn--ghost disabled:opacity-60"
                disabled={itemsQuery.isFetching}
                onClick={loadMore}
              >
                {itemsQuery.isFetching ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                ) : null}
                Show more
              </button>
            </div>
          ) : null}
        </GlossColumn>

        {picked && pickedItem ? (
          <ShelfDetail
            key={picked.id}
            from={picked.from}
            label={pickedItem.title}
            cover={<MediaCover kind={kind} item={pickedItem} />}
            page={(api) => (
              <MediaPage
                api={api}
                item={pickedItem}
                kind={kind}
                loading={false}
                busy={setStatusMutation.isPending || deleteMutation.isPending}
                onOpenDetails={() => api.dissolve(() => openItem(pickedItem))}
                onToggleDone={() =>
                  setStatusMutation.mutate({
                    type: tab,
                    id: pickedItem.id,
                    status: pickedItem.status === "done" ? "to_try" : "done",
                  })
                }
                onRemove={() => {
                  void (async () => {
                    const ok =
                      !shared ||
                      (await confirmAction({
                        title: `Remove “${pickedItem.title}” from “${shared.name}”?`,
                        description:
                          "It goes for everyone on the shelf, with its notes and progress.",
                        confirmLabel: "Remove",
                      }));
                    if (!ok) return;
                    deleteMutation.mutate(
                      { type: tab, id: pickedItem.id },
                      { onSuccess: () => api.close() },
                    );
                  })();
                }}
              />
            )}
            onClosed={() => setPicked(null)}
          />
        ) : null}

        <Dialog open={detailId != null} onOpenChange={(open) => !open && setDetailId(null)}>
          <DialogContent className="max-h-[85dvh] overflow-y-auto overscroll-contain sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="font-display text-balance">
                {detailQuery.data?.item.title ?? "Loading…"}
              </DialogTitle>
            </DialogHeader>
            {detailQuery.data ? (
              <ShelfFolio detail={detailQuery.data} onClose={() => setDetailId(null)} />
            ) : (
              <Skeleton className="h-48 w-full" />
            )}
          </DialogContent>
        </Dialog>

        <AddShelfDialog
          open={addOpen}
          initialTab={tab}
          lockType
          target={
            shared
              ? {
                  id: shared.id,
                  name: shared.name,
                  seenBy: "Everyone on it will see this, notes included.",
                }
              : sharing
                ? { name: ownName, seenBy: "Only you can see it." }
                : undefined
          }
          onClose={() => setAddOpen(false)}
          onAdded={() => setAddOpen(false)}
        />
        {shared ? (
          <SharedShelfDialog
            shelf={shared}
            open={managing}
            onClose={() => setManaging(false)}
            onGone={() => pickShelf(undefined)}
          />
        ) : null}
      </GlossPage>
    </AppShell>
  );
}

function ShelfSkeleton({ kind }: { kind: MediaKind }) {
  return (
    <div
      className="g-shelf g-shelf--media animate-pulse"
      aria-busy="true"
      aria-label="Loading shelf"
    >
      {Array.from({ length: 14 }).map((_, i) => (
        <div key={i} className="g-slot">
          <span
            className="block rounded-md bg-line"
            style={{
              width: kind === "vhs" ? 38 : kind === "dvd" ? 22 : 32,
              height: 196 + ((i * 7) % 12),
            }}
          />
        </div>
      ))}
    </div>
  );
}
