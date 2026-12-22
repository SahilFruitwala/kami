import { statusLabels } from "@/lib/shelf-labels.ts";
import { isPlaceTab, type ShelfTab } from "@/lib/shelves.ts";

/** UI filter: `all` means no status predicate on the server. */
export type StatusFilter = "to_try" | "in_progress" | "done" | "abandoned" | "all";

/** Series and books have an in-between state; the other shelves don't. */
export function hasInProgress(tab: ShelfTab): boolean {
  return tab === "tv" || tab === "book";
}

/** Shelves whose items can be set aside (paused, dropped, skipped). */
function canAbandon(tab: ShelfTab): boolean {
  return hasInProgress(tab) || isPlaceTab(tab);
}

export function statusMeta(tab: ShelfTab): { id: StatusFilter; label: string }[] {
  const labels = statusLabels(tab);
  // In progress leads: it's the default view for series and books.
  return [
    ...(hasInProgress(tab) ? [{ id: "in_progress" as const, label: labels.inProgress }] : []),
    { id: "to_try", label: labels.toTry },
    { id: "done", label: labels.done },
    ...(canAbandon(tab) ? [{ id: "abandoned" as const, label: labels.abandoned }] : []),
    { id: "all", label: "All" },
  ];
}

/** Default status filter per shelf: what you're in the middle of, else what's queued. */
export function defaultStatus(tab: ShelfTab): StatusFilter {
  return hasInProgress(tab) ? "in_progress" : "to_try";
}

export function parseStatusFilter(v: unknown, tab: ShelfTab): StatusFilter {
  if (v === "done" || v === "all" || v === "to_try") return v;
  if (v === "in_progress" && hasInProgress(tab)) return v;
  if (v === "abandoned" && canAbandon(tab)) return v;
  return defaultStatus(tab);
}

export function statusToApi(status: StatusFilter): Exclude<StatusFilter, "all"> | undefined {
  return status === "all" ? undefined : status;
}
