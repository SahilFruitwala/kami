import { useState } from "react";
import { toast } from "sonner";
import { Card, ExportButton, FieldLabel } from "@/components/settings/settings-ui.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useKindle, useSaveKindle } from "@/hooks/use-kindle.ts";
import { toastError } from "@/lib/errors";

/** Where Send to Kindle delivers. Hidden when the server can't send mail. */
export function KindleCard() {
  const view = useKindle().data;
  const save = useSaveKindle();
  const [draft, setDraft] = useState<string | null>(null);
  if (!view?.enabled) return null;

  const email = draft ?? view.email ?? "";

  function submit() {
    save.mutate(email, {
      onSuccess: () => {
        setDraft(null);
        toast.success("Kindle address saved");
      },
      onError: (err) => toastError(err, "Could not save that address."),
    });
  }

  return (
    <Card
      id="kindle"
      title="Kindle"
      copy="Send saved articles to your Kindle from the reader. They arrive as EPUB documents."
    >
      <div>
        <FieldLabel>Kindle email address</FieldLabel>
        <div className="mt-2 flex max-w-lg flex-wrap items-center gap-2">
          <Input
            type="email"
            aria-label="Kindle email address"
            placeholder="name@kindle.com"
            autoComplete="off"
            className="min-w-0 flex-1"
            value={email}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
          <ExportButton onClick={submit}>Save</ExportButton>
        </div>
        <p className="mt-2 font-body text-sm text-ink-muted">
          In Amazon, open Manage Your Content and Devices → Preferences → Personal Document
          Settings, and add <strong className="break-all text-ink">{view.from}</strong> to the
          approved senders. Your Kindle's own address is listed there too.
        </p>
      </div>
    </Card>
  );
}
