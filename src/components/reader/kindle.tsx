import { useState } from "react";
import { LoaderCircle, TabletSmartphone } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useKindle, useSaveKindle, useSendToKindle } from "@/hooks/use-kindle.ts";
import { errorMessage } from "@/lib/errors";

/**
 * The reader-toolbar Send to Kindle control. One tap once an address is
 * saved; the first tap asks for the address. Hidden when the server can't
 * send mail (Download EPUB in the article footer still works).
 */
export function KindleButton({ articleId }: { articleId: string }) {
  const view = useKindle().data;
  const save = useSaveKindle();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const send = useSendToKindle(articleId);

  if (!view?.enabled) return null;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    save.mutate(email, {
      onSuccess: () => {
        setOpen(false);
        send.mutate();
      },
    });
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Send to Kindle"
        title={view.email ? `Send to ${view.email}` : "Send to Kindle"}
        disabled={send.isPending}
        onClick={() => (view.email ? send.mutate() : setOpen(true))}
      >
        {send.isPending ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <TabletSmartphone className="size-4" aria-hidden="true" />
        )}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Send to Kindle</DialogTitle>
              <DialogDescription>
                Enter your Kindle's email address. Amazon only accepts mail from senders you
                approve, so also add <strong className="break-all">{view.from}</strong> to your
                Approved Personal Document E-mail List.
              </DialogDescription>
            </DialogHeader>
            <Input
              type="email"
              aria-label="Kindle email address"
              placeholder="name@kindle.com"
              autoComplete="off"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                save.reset();
              }}
            />
            {save.error ? (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(save.error, "Could not save that address.")}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="submit" disabled={save.isPending}>
                Save and send
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
