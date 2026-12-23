import type { ItemStatus } from "@/lib/schema.ts";
import type { ShelfActivity } from "@/lib/shelf-sharing.ts";
import { isPlaceTab, type ShelfTab } from "@/lib/shelves.ts";

/** Display word for an item's current status. */
export function statusText(labels: ReturnType<typeof statusLabels>, status: ItemStatus): string {
  if (status === "done") return labels.done;
  if (status === "in_progress") return labels.inProgress;
  if (status === "abandoned") return labels.abandoned;
  return labels.toTry;
}

/** Toast after a status change ("Marked “Dune” read", "You've been to “Dishoom”"). */
export function statusToast(
  type: ShelfTab,
  title: string,
  status: Exclude<ItemStatus, "in_progress">,
): string {
  const labels = statusLabels(type);
  if (status === "to_try") return `Moved “${title}” back to ${labels.toTry.toLowerCase()}`;
  if (status === "done" && isPlaceTab(type)) return `You've been to “${title}”`;
  return `Marked “${title}” ${statusText(labels, status).toLowerCase()}`;
}

/** Status wording per shelf type ("Watched" vs "Read" vs "Got it"). */
export function statusLabels(type: ShelfTab) {
  if (type === "book")
    return {
      inProgress: "Reading",
      abandoned: "Paused",
      done: "Read",
      toTry: "To read",
      markDone: "Mark read",
      markTry: "Mark unread",
    };
  if (type === "wishlist")
    return {
      inProgress: "In progress",
      abandoned: "Dropped",
      done: "Got it",
      toTry: "Wanted",
      markDone: "Mark got it",
      markTry: "Mark wanted",
    };
  if (isPlaceTab(type))
    return {
      inProgress: "In progress",
      abandoned: "Skipped",
      done: "Been",
      toTry: "Want to go",
      markDone: "Mark as been",
      markTry: "Want to go again",
    };
  return {
    inProgress: "Watching",
    abandoned: "Dropped",
    done: "Watched",
    toTry: "To watch",
    markDone: "Mark watched",
    markTry: "Mark unwatched",
  };
}

/** What someone did on a shared shelf, to follow their name: "added “Dune”", "watched S1E2 of “Severance”". */
export function activityText(type: ShelfTab, entry: ShelfActivity): string {
  const labels = statusLabels(type);
  const title = `“${entry.itemTitle ?? "something"}”`;
  switch (entry.action) {
    case "created":
      return "made this shelf";
    case "joined":
      return "joined";
    case "left":
      return "left";
    case "member_removed":
      return `removed ${entry.detail ?? "someone"}`;
    case "added":
      return `added ${title}`;
    case "removed":
      return `removed ${title}`;
    case "edited":
      return `edited ${title}`;
    case "started":
      return `started ${title}`;
    case "progress":
      return `reached ${entry.detail ?? "a new page"} of ${title}`;
    case "watched":
      return `watched ${entry.detail ?? "some"} of ${title}`;
    case "unwatched":
      return `cleared ${entry.detail ?? "some"} of ${title}`;
    case "completed":
      if (isPlaceTab(type)) return `went to ${title}`;
      return type === "wishlist" ? `got ${title}` : `marked ${title} ${labels.done.toLowerCase()}`;
    case "abandoned":
      return `marked ${title} ${labels.abandoned.toLowerCase()}`;
    case "reverted":
      return `moved ${title} back to “${labels.toTry}”`;
  }
}
