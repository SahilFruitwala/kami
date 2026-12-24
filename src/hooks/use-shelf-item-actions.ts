import { toast } from "sonner";
import {
  useDeleteShelfItem,
  useSetShelfItemStatus,
  useSetShowWatched,
} from "@/hooks/use-shelf-queries.ts";
import { statusLabels, statusToast } from "@/lib/shelf-labels.ts";
import { sharedProgressNote } from "@/lib/shelf-sharing.ts";
import { isPlaceTab, type ShelfDetail } from "@/lib/shelves.ts";
import { toastError } from "@/lib/errors";
import { confirmAction } from "@/lib/confirm.ts";

/** Mark done / back to-try / remove for one shelf item, with toasts. */
export function useShelfItemActions(detail: ShelfDetail, onRemoved: () => void) {
  const setStatus = useSetShelfItemStatus();
  const deleteItem = useDeleteShelfItem();
  const setShowWatched = useSetShowWatched();
  const labels = statusLabels(detail.type);
  const { id, title } = detail.item;
  const busy = setStatus.isPending || deleteItem.isPending || setShowWatched.isPending;

  async function setDone(done: boolean) {
    if (!done && detail.type === "tv" && detail.item.episodesWatched > 0) {
      const n = detail.item.episodesWatched;
      const ok = await confirmAction({
        title: `Clear ${n} watched episode${n === 1 ? "" : "s"} of “${title}”${detail.shelf ? " for everyone" : ""}?`,
        description: detail.shelf ? sharedProgressNote(detail.shelf.name) : undefined,
        confirmLabel: "Clear",
      });
      if (!ok) return;
    }
    try {
      if (detail.type === "tv") {
        await setShowWatched.mutateAsync({ itemId: id, watched: done });
      } else {
        await setStatus.mutateAsync({
          type: detail.type,
          id,
          status: done ? "done" : "to_try",
        });
      }
      toast.success(statusToast(detail.type, title, done ? "done" : "to_try"));
    } catch (e) {
      toastError(e, "Couldn't update status.");
    }
  }

  /** Books only — series move to "watching" on their own as episodes are ticked. */
  async function startReading() {
    if (detail.type !== "book") return;
    try {
      await setStatus.mutateAsync({ type: "book", id, status: "in_progress" });
      toast.success(`Started “${title}”`);
    } catch (e) {
      toastError(e, "Couldn't update status.");
    }
  }

  /** Drop a series, pause a book or skip a place; resume puts it back where progress says. */
  async function setAbandoned(abandoned: boolean) {
    const isPlace = isPlaceTab(detail.type);
    if (detail.type !== "tv" && detail.type !== "book" && !isPlace) return;
    const status = abandoned
      ? "abandoned"
      : isPlace || (detail.type === "tv" && detail.item.episodesWatched === 0)
        ? "to_try"
        : "in_progress";
    try {
      await setStatus.mutateAsync({ type: detail.type, id, status });
      toast.success(
        abandoned
          ? statusToast(detail.type, title, "abandoned")
          : isPlace
            ? statusToast(detail.type, title, "to_try")
            : `Picked “${title}” back up`,
      );
    } catch (e) {
      toastError(e, "Couldn't update status.");
    }
  }

  async function remove() {
    if (
      !(await confirmAction({
        title: detail.shelf
          ? `Remove “${title}” from “${detail.shelf.name}”?`
          : `Remove “${title}” from your shelf?`,
        description: detail.shelf
          ? "It goes for everyone on the shelf, with its notes and progress."
          : undefined,
        confirmLabel: "Remove",
      }))
    )
      return;
    try {
      await deleteItem.mutateAsync({ type: detail.type, id });
      toast.success(`Removed “${title}”`);
      onRemoved();
    } catch (e) {
      toastError(e, "Couldn't delete that item.");
    }
  }

  return { busy, labels, setDone, startReading, setAbandoned, remove };
}
