import { useState } from "react";
import { LoaderCircle, ScanText } from "lucide-react";
import { toast } from "sonner";
import { libraryApi } from "@/lib/api/library";
import { canReadImages, UNREAD_IMAGES_NOTE } from "@/lib/image-text.ts";
import { useLibraryStore } from "@/lib/store.ts";

/** Offered while an article has images still waiting to be read. */
export function ReadImageText({ id, contentHtml }: { id: string; contentHtml: string }) {
  const [busy, setBusy] = useState(false);
  if (!canReadImages(contentHtml)) return null;
  const started = contentHtml.includes(UNREAD_IMAGES_NOTE);

  async function read() {
    setBusy(true);
    try {
      const { item, status } = await libraryApi.readImageText(id);
      useLibraryStore.getState().upsertItem(item, { sync: false });
      if (status === "partial") toast.info("More images to go. Press the button again.");
      else if (status === "none") toast.info("No readable text found in these images");
      else toast.success("Added the text from the images");
    } catch (err) {
      console.error("[image-text]", err);
      toast.error("Couldn't read the images. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void read()}
      className="inline-flex items-center gap-1 underline underline-offset-2 transition-colors hover:text-hanko disabled:no-underline"
    >
      {busy ? (
        <LoaderCircle className="size-3 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        <ScanText className="size-3 shrink-0" aria-hidden="true" />
      )}
      {busy ? "Reading images…" : started ? "Read remaining images" : "Read text from images"}
    </button>
  );
}
