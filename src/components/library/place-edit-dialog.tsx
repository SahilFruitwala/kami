import { useId, useState, type FormEvent } from "react";
import { ImageOff, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { PlaceFields, type PlaceFieldValues } from "@/components/library/place-fields.tsx";
import { useUpdatePlace } from "@/hooks/use-shelf-queries.ts";
import { changedFields } from "@/lib/changed-fields.ts";
import { errorMessage } from "@/lib/errors";
import { previewImageSrc } from "@/lib/image-url.ts";
import type { PlaceTab, ShelfDetail } from "@/lib/shelves.ts";

type PlaceDetail = Extract<ShelfDetail, { type: PlaceTab }>;

type EditedPlace = { title: string } & Partial<
  Record<"notes" | "link" | "imageUrl" | "address" | "cuisine" | "price" | "rating", string | null>
>;

/** Edit a place's or restaurant's record; its status is changed on the page. */
export function PlaceEditDialog({
  detail,
  open,
  onOpenChange,
}: {
  detail: PlaceDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto overscroll-contain sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display">Edit {detail.type}</DialogTitle>
          <DialogDescription>
            Fix the details or add a photo. Whether you've been is changed on the page.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the fields start from the saved record each time. */}
        <EditForm detail={detail} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function EditForm({ detail, onDone }: { detail: PlaceDetail; onDone: () => void }) {
  const save = useUpdatePlace();
  const fieldId = useId();
  // As it was on opening: `detail` may be refetched while the form is open.
  const [{ item, type }] = useState(detail);
  const [title, setTitle] = useState(item.title);
  const [notes, setNotes] = useState(item.notes ?? "");
  const [link, setLink] = useState(item.link ?? "");
  const [image, setImage] = useState(item.imageUrl ?? "");
  // The preview follows the field on blur, so typing doesn't fetch half an address.
  const [preview, setPreview] = useState(image);
  const [broken, setBroken] = useState<string | null>(null);
  const [place, setPlace] = useState<PlaceFieldValues>({
    address: item.address ?? "",
    cuisine: "cuisine" in item ? (item.cuisine ?? "") : "",
    price: item.price ?? "",
    rating: item.rating ?? "",
  });
  const [error, setError] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!title.trim()) return setError("It needs a name.");
    const record = (r: EditedPlace) => ({
      title: r.title.trim(),
      notes: r.notes?.trim() || null,
      link: r.link?.trim() || null,
      imageUrl: r.imageUrl?.trim() || null,
      address: r.address?.trim() || null,
      cuisine: r.cuisine?.trim() || null,
      price: r.price?.trim() || null,
      rating: r.rating?.trim() || null,
    });
    // Only what was changed here, so someone else's edits to the rest are kept.
    const fields = changedFields(
      record(item),
      record({ title, notes, link, imageUrl: image, ...place }),
    );
    try {
      if (Object.keys(fields).length > 0) await save.mutateAsync({ type, id: item.id, fields });
      onDone();
    } catch (err) {
      setError(errorMessage(err, `Couldn't save the ${type}.`));
    }
  }

  const shown = preview.trim();
  const label = "font-sans text-xs font-semibold text-ink";
  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="space-y-4 font-sans text-sm">
      <div className="space-y-1.5">
        <label htmlFor={`${fieldId}-title`} className={label}>
          Name
        </label>
        <Input
          id={`${fieldId}-title`}
          value={title}
          maxLength={300}
          onChange={(e) => setTitle(e.target.value)}
          autoComplete="off"
        />
      </div>
      <PlaceFields
        tab={type}
        idPrefix={fieldId}
        values={place}
        onChange={(field, value) => setPlace((p) => ({ ...p, [field]: value }))}
      />
      <div className="space-y-1.5">
        <label htmlFor={`${fieldId}-notes`} className={label}>
          Notes
        </label>
        <Textarea
          id={`${fieldId}-notes`}
          value={notes}
          maxLength={2000}
          rows={3}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${fieldId}-link`} className={label}>
          Link (optional)
        </label>
        <Input
          id={`${fieldId}-link`}
          type="url"
          value={link}
          maxLength={2000}
          placeholder="https://…"
          onChange={(e) => setLink(e.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="flex items-end gap-3">
        <div className="flex aspect-[2/3] w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-paper-warm text-ink-faint">
          {/^https?:\/\//i.test(shown) && broken !== shown ? (
            <img
              src={previewImageSrc(shown)}
              alt="Image preview"
              className="size-full object-cover"
              onError={() => setBroken(shown)}
            />
          ) : (
            <ImageOff className="size-5" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <label htmlFor={`${fieldId}-image`} className={label}>
            Image URL (optional)
          </label>
          <Input
            id={`${fieldId}-image`}
            type="url"
            value={image}
            maxLength={2000}
            placeholder="https://…"
            onChange={(e) => setImage(e.target.value)}
            onBlur={() => setPreview(image)}
            autoComplete="off"
          />
          {broken && broken === shown ? (
            <p className="text-xs text-hanko">That address didn't load as an image.</p>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-hanko">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          ) : null}
          Save
        </Button>
      </div>
    </form>
  );
}
