import { useEffect, useState } from "react";
import { ArrowLeft, Link2, LoaderCircle, Lock, PenLine, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import {
  useAddShelfItem,
  useBookSearch,
  useFindShelfDuplicates,
  usePlaceSearch,
  usePlaceSearchAvailable,
  useTmdbSearch,
  useFetchLinkPreview,
} from "@/hooks/use-shelf-queries.ts";
import { GoogleMapsCredit, PlaceFields } from "@/components/library/place-fields.tsx";
import { statusLabels, statusText } from "@/lib/shelf-labels.ts";
import { googleMapsPlaceUrl, isPlaceTab, type ShelfTab } from "@/lib/shelves.ts";
import type { ItemStatus } from "@/lib/schema";
import type { LookupResult, PlaceResult, ShelfDuplicate } from "@/lib/api/types";
import { cn } from "@/lib/utils.ts";
import { errorMessage } from "@/lib/errors";

const ADD_TYPE_META: { id: ShelfTab; label: string; hint: string }[] = [
  { id: "movie", label: "Movie", hint: "Search TMDB by title" },
  { id: "tv", label: "TV series", hint: "Search TMDB by title" },
  { id: "book", label: "Book", hint: "Search Open Library by title or author" },
  { id: "wishlist", label: "Wishlist", hint: "Paste a product link to auto-fill" },
  { id: "place", label: "Place", hint: "Name and city" },
  { id: "restaurant", label: "Restaurant", hint: "Name and city" },
];

/**
 * Add-to-shelf flow: pick a type → find it (TMDB / Open Library / link preview)
 * → confirm details. Lookup metadata is stored by `addShelfItem`.
 *
 * Places and restaurants are typed in by hand; when the server has a Google
 * Places key there is a search step first. Google lets apps store only a
 * place's ID, so picking a result keeps the user's own words, that ID and a
 * Google Maps link; Google's name and address are shown beside the form only.
 */
export function AddShelfDialog({
  open,
  initialTab,
  lockType = false,
  target,
  onClose,
  onAdded,
}: {
  open: boolean;
  initialTab: ShelfTab;
  /** When true, hide the type tabs (used on per-type shelf pages). */
  lockType?: boolean;
  /** Which shelf it goes on, when there is more than one. `id` is set for a shared one. */
  target?: { id?: string; name: string; seenBy: string };
  onClose: () => void;
  onAdded: () => void;
}) {
  const [type, setType] = useState<ShelfTab>(initialTab);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [manual, setManual] = useState(false);
  const [fetchingLink, setFetchingLink] = useState(false);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [link, setLink] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [metadata, setMetadata] = useState<Record<string, string>>({});
  /** Matches already on the shelf, with the status being saved so "Add anyway" keeps it. */
  const [duplicates, setDuplicates] = useState<{
    matches: ShelfDuplicate[];
    status: "to_try" | "done";
  } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** The place search as submitted (each one is billed, so not on every keystroke). */
  const [placeQuery, setPlaceQuery] = useState("");
  const [googlePlace, setGooglePlace] = useState<PlaceResult | null>(null);
  const [linkFetchError, setLinkFetchError] = useState<string | null>(null);

  const addItem = useAddShelfItem();
  const findDupes = useFindShelfDuplicates();
  const fetchLinkPreview = useFetchLinkPreview();

  const tmdbKind = type === "tv" ? "tv" : "movie";
  const isPlace = isPlaceTab(type);
  const placeSearch = usePlaceSearchAvailable(isPlace);
  const canSearchPlaces = isPlace && placeSearch.available;
  const placesQuery = usePlaceSearch(placeQuery, open && canSearchPlaces && !manual);
  const searchEnabled = open && !manual && !isPlace && type !== "wishlist" && debounced.length >= 2;
  const tmdbQuery = useTmdbSearch(tmdbKind, debounced, searchEnabled && type !== "book");
  const booksQuery = useBookSearch(debounced, searchEnabled && type === "book");
  const lookupQuery = type === "book" ? booksQuery : tmdbQuery;
  const results = searchEnabled ? (lookupQuery.data ?? null) : null;
  const searching = searchEnabled && lookupQuery.isFetching;
  const searchError =
    (searchEnabled && lookupQuery.isError) || placesQuery.isError
      ? "Lookup failed — try again, or add it manually below."
      : linkFetchError;

  useEffect(() => {
    if (open) {
      setType(initialTab);
      reset();
    }
  }, [open, initialTab]);

  function reset() {
    setQuery("");
    setDebounced("");
    setManual(false);
    setFetchingLink(false);
    setTitle("");
    setNotes("");
    setLink("");
    setImageUrl("");
    setMetadata({});
    setDuplicates(null);
    setSaveError(null);
    setLinkFetchError(null);
    setPlaceQuery("");
    setGooglePlace(null);
  }

  // Debounce the lookup query like shelf's SearchPicker (350ms).
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  function pick(r: LookupResult) {
    setTitle(r.title);
    setLink(r.link ?? "");
    setImageUrl(r.imageUrl ?? "");
    setMetadata(r.metadata);
    setDuplicates(null);
  }

  function pickPlace(r: PlaceResult) {
    const name = placeQuery.trim();
    setGooglePlace(r);
    setTitle(name);
    setLink(googleMapsPlaceUrl(name, r.placeId));
    setImageUrl("");
    setMetadata({ googlePlaceId: r.placeId });
    setDuplicates(null);
  }

  function switchType(t: ShelfTab) {
    setType(t);
    setQuery("");
    setDebounced("");
    setManual(false);
    setTitle("");
    setLink("");
    setImageUrl("");
    setMetadata({});
    setDuplicates(null);
    setSaveError(null);
    setLinkFetchError(null);
    setPlaceQuery("");
    setGooglePlace(null);
  }

  async function fetchByUrl() {
    const raw = query.trim();
    if (!raw || fetchingLink) return;
    setFetchingLink(true);
    setLinkFetchError(null);
    try {
      const r = await fetchLinkPreview(raw);
      if (r) pick(r);
      else setLinkFetchError("Couldn't read that page — fill in the details below instead.");
    } catch {
      setLinkFetchError("Couldn't read that page — fill in the details below instead.");
    } finally {
      setFetchingLink(false);
    }
  }

  async function save(status: "to_try" | "done") {
    if (!title.trim() || addItem.isPending || findDupes.isPending) return;
    setSaveError(null);
    // Movies/TV: hard-block duplicates (DB unique on tmdbId / title). Other
    // shelf types still warn once, then allow "Add anyway".
    const blockDuplicates = type === "movie" || type === "tv";
    if (!duplicates) {
      try {
        const matches = await findDupes.mutateAsync({
          type,
          shelfId: target?.id,
          title,
          tmdbId: metadata.tmdbId,
        });
        if (matches.length > 0) {
          setDuplicates({ matches, status });
          return;
        }
      } catch (e) {
        setSaveError(errorMessage(e, "Duplicate check failed."));
        return;
      }
    } else if (blockDuplicates) {
      return;
    }
    try {
      const cleaned = Object.fromEntries(
        Object.entries(metadata).filter(([, v]) => v.trim() !== ""),
      );
      await addItem.mutateAsync({
        type,
        shelfId: target?.id,
        title: title.trim(),
        notes: notes.trim() || undefined,
        link: link.trim() || undefined,
        imageUrl: imageUrl.trim() || undefined,
        metadata: Object.keys(cleaned).length ? cleaned : undefined,
        status,
      });
      onAdded();
    } catch (e) {
      setSaveError(errorMessage(e, "Couldn't save that item."));
    }
  }

  const saving = addItem.isPending;
  const checkingDuplicates = findDupes.isPending;
  /** Nothing to search with: places go straight to the form. */
  const formOnly = isPlace && !placeSearch.checking && !placeSearch.available;
  const showForm = manual || title !== "" || googlePlace != null || formOnly;
  const meta = ADD_TYPE_META.find((m) => m.id === type)!;
  const labels = statusLabels(type);
  const doneLabel = labels.done;
  const toTryLabel = labels.toTry;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display">
            {!showForm || formOnly ? `Add a ${meta.label.toLowerCase()}` : "Check the details"}
          </DialogTitle>
        </DialogHeader>

        {target ? (
          <p className="flex items-start gap-2 rounded-xl bg-paper-warm px-3 py-2 font-sans text-[13px] text-ink-soft">
            {target.id ? (
              <Users className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            )}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Adding to <strong className="font-semibold text-ink">{target.name}</strong>.{" "}
              {target.seenBy}
            </span>
          </p>
        ) : null}

        {!lockType ? (
          <div
            className="flex items-center gap-1 overflow-x-auto"
            role="tablist"
            aria-label="Item type"
          >
            {ADD_TYPE_META.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={type === t.id}
                onClick={() => switchType(t.id)}
                className={cn(
                  "shrink-0 rounded-lg px-3 py-1.5 font-sans text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hanko/40",
                  type === t.id
                    ? "bg-paper-warm font-semibold text-ink"
                    : "font-medium text-ink-muted hover:text-ink",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        ) : null}

        {!showForm ? (
          <div className="space-y-4">
            {type === "wishlist" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void fetchByUrl();
                }}
              >
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Link2 className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                    <Input
                      name="wishlist-url"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="https://…"
                      type="url"
                      autoComplete="off"
                      className="pl-9"
                    />
                  </div>
                  <Button type="submit" disabled={!query.trim() || fetchingLink}>
                    {fetchingLink ? <LoaderCircle className="size-4 animate-spin" /> : "Fetch"}
                  </Button>
                </div>
                <p className="mt-2 font-sans text-xs text-ink-muted">{meta.hint}</p>
              </form>
            ) : isPlace ? (
              placeSearch.checking ? (
                <Skeleton className="h-10 w-full" />
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    // The same words again after a failure is a retry.
                    if (query.trim() === placeQuery && placesQuery.isError)
                      void placesQuery.refetch();
                    else setPlaceQuery(query.trim());
                  }}
                >
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                      <Input
                        name="place-lookup"
                        aria-label={`Search for a ${type}`}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={meta.hint}
                        maxLength={200}
                        autoComplete="off"
                        className="pl-9"
                      />
                    </div>
                    <Button
                      type="submit"
                      disabled={query.trim().length < 2 || placesQuery.isFetching}
                    >
                      {placesQuery.isFetching ? (
                        <LoaderCircle className="size-4 animate-spin" aria-label="Searching" />
                      ) : (
                        "Search"
                      )}
                    </Button>
                  </div>
                  {placesQuery.data?.length ? (
                    <div className="mt-3 space-y-2">
                      <ul className="max-h-72 space-y-1 overflow-y-auto">
                        {placesQuery.data.map((r) => (
                          <li key={r.placeId}>
                            <button
                              type="button"
                              onClick={() => pickPlace(r)}
                              className="w-full rounded-lg p-2 text-left hover:bg-paper-warm"
                            >
                              <span className="block truncate text-[15px] font-medium">
                                {r.name}
                              </span>
                              <span className="block truncate text-[13px] text-ink-muted">
                                {[r.kind, r.address].filter(Boolean).join(", ")}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      <GoogleMapsCredit
                        attributions={[
                          ...new Map(
                            placesQuery.data
                              .flatMap((r) => r.attributions)
                              .map((a) => [a.provider, a]),
                          ).values(),
                        ]}
                      />
                    </div>
                  ) : placesQuery.data ? (
                    <p className="py-6 text-center font-sans text-sm text-ink-muted">
                      Nothing found — add it manually below.
                    </p>
                  ) : null}
                </form>
              )
            ) : (
              <div>
                <div className="relative">
                  <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                  <Input
                    name="shelf-lookup"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={meta.hint}
                    autoComplete="off"
                    className="pl-9"
                  />
                </div>
                {searching ? (
                  <div className="mt-3 space-y-2">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : null}
                {results && results.length > 0 ? (
                  <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">
                    {results.map((r, i) => (
                      <li key={`${r.title}-${i}`}>
                        <button
                          type="button"
                          onClick={() => pick(r)}
                          className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-paper-warm"
                        >
                          {r.imageUrl ? (
                            <img
                              src={r.imageUrl}
                              alt=""
                              className="h-14 w-10 shrink-0 rounded-md border border-line object-cover"
                            />
                          ) : (
                            <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-md border border-line bg-paper-warm font-display text-lg text-ink-faint">
                              {r.title.charAt(0)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-[15px] font-medium">{r.title}</p>
                            <p className="truncate text-[13px] text-ink-muted">
                              {[r.metadata.year, r.metadata.genre, r.metadata.author]
                                .filter(Boolean)
                                .join(", ")}
                            </p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {results?.length === 0 && !searching ? (
                  <p className="py-6 text-center font-sans text-sm text-ink-muted">
                    Nothing found — add it manually below.
                  </p>
                ) : null}
                {(type === "movie" || type === "tv") && (
                  <p className="mt-3 text-center font-sans text-[11px] text-ink-muted">
                    This product uses the TMDB API but is not endorsed or certified by TMDB.
                  </p>
                )}
              </div>
            )}

            {searchError ? (
              <p className="font-sans text-sm font-medium text-hanko">{searchError}</p>
            ) : null}

            <div className="flex items-center justify-end pt-1">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  if (isPlace) setTitle(query.trim());
                  setManual(true);
                }}
              >
                <PenLine className="size-4" aria-hidden="true" />
                Add manually
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {googlePlace ? (
              <div className="space-y-1 rounded-lg border border-line bg-paper-warm p-3">
                <p className="text-[15px] font-medium">{googlePlace.name}</p>
                <p className="text-[13px] text-ink-muted">
                  {[googlePlace.kind, googlePlace.address].filter(Boolean).join(", ")}
                </p>
                <GoogleMapsCredit attributions={googlePlace.attributions} />
                <p className="pt-1 font-sans text-xs text-ink-muted">
                  Google doesn't let apps keep its listings, so only the link to this one is saved.
                  Name it in your own words, and add the address if you want it on the shelf.
                </p>
              </div>
            ) : null}
            {!isPlace &&
              (imageUrl ||
                metadata.author ||
                metadata.year ||
                metadata.genre ||
                metadata.overview ||
                metadata.description) && (
                <div className="flex gap-3">
                  {imageUrl ? (
                    <img
                      src={imageUrl}
                      alt=""
                      className="h-28 w-20 shrink-0 rounded-lg border border-line object-cover"
                    />
                  ) : null}
                  <div className="min-w-0 space-y-1">
                    {(metadata.year || metadata.genre || metadata.author) && (
                      <p className="font-sans text-[13px] text-ink-muted">
                        {[metadata.year, metadata.genre, metadata.author]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    )}
                    {(metadata.overview || metadata.description) && (
                      <p className="line-clamp-4 font-display text-[14px] leading-relaxed text-ink-soft">
                        {metadata.overview || metadata.description}
                      </p>
                    )}
                  </div>
                </div>
              )}
            <div className="space-y-1.5">
              <label htmlFor="shelf-add-title" className="font-sans text-xs font-semibold text-ink">
                {isPlace ? "Name" : "Title"}
              </label>
              <Input
                id="shelf-add-title"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setDuplicates(null);
                }}
                required
              />
            </div>
            {isPlaceTab(type) ? (
              <PlaceFields
                tab={type}
                idPrefix="shelf-add"
                values={metadata}
                onChange={(field, value) => setMetadata((m) => ({ ...m, [field]: value }))}
              />
            ) : null}
            <div className="space-y-1.5">
              <label htmlFor="shelf-add-notes" className="font-sans text-xs font-semibold text-ink">
                Notes
              </label>
              <Textarea
                id="shelf-add-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Who recommended it, why it's on the list…"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="shelf-add-link" className="font-sans text-xs font-semibold text-ink">
                Link (optional)
              </label>
              <Input
                id="shelf-add-link"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                type="url"
                placeholder="https://…"
              />
            </div>
            {manual || isPlace ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="shelf-add-image"
                  className="font-sans text-xs font-semibold text-ink"
                >
                  Image URL (optional)
                </label>
                <Input
                  id="shelf-add-image"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  type="url"
                  placeholder="https://…"
                />
              </div>
            ) : null}

            {duplicates ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 font-sans text-[14px]">
                <p className="font-medium text-ink">
                  {target?.id ? `Already on ${target.name}` : "Already on your shelf"}
                </p>
                <ul className="mt-1.5 space-y-0.5 text-ink-soft">
                  {duplicates.matches.map((m) => (
                    <li key={m.id}>
                      “{m.title}”, {statusText(labels, m.status as ItemStatus)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {saveError ? (
              <p className="font-sans text-sm font-medium text-hanko">{saveError}</p>
            ) : null}

            <div className="flex items-center justify-between gap-3 pt-1">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  if (formOnly) return onClose();
                  setGooglePlace(null);
                  setTitle("");
                  setImageUrl("");
                  setLink("");
                  setMetadata({});
                  setManual(false);
                  setDuplicates(null);
                }}
              >
                {formOnly ? null : <ArrowLeft className="size-4" aria-hidden="true" />}
                {formOnly ? "Cancel" : "Back"}
              </Button>
              {duplicates && (type === "movie" || type === "tv") ? (
                <Button type="button" onClick={onClose}>
                  Done
                </Button>
              ) : duplicates ? (
                <Button
                  type="button"
                  disabled={saving || checkingDuplicates}
                  onClick={() => void save(duplicates.status)}
                >
                  Add anyway
                </Button>
              ) : (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saving || checkingDuplicates || !title.trim()}
                    onClick={() => void save("to_try")}
                  >
                    {checkingDuplicates || saving ? (
                      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                    ) : null}
                    {toTryLabel}
                  </Button>
                  <Button
                    type="button"
                    disabled={saving || checkingDuplicates || !title.trim()}
                    onClick={() => void save("done")}
                    className="bg-hanko text-paper hover:bg-shu"
                  >
                    {doneLabel}
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
