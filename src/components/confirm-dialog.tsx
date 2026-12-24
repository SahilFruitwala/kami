import { useRef, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { currentConfirm, settleConfirm, subscribeConfirm } from "@/lib/confirm.ts";

export function ConfirmHost() {
  const open = useSyncExternalStore(subscribeConfirm, currentConfirm, () => null);
  // Keep the last request on screen while the dialog animates closed.
  const last = useRef(open);
  if (open) last.current = open;
  const req = open ?? last.current;
  const destructive = req?.destructive !== false;
  return (
    <Dialog open={open !== null} onOpenChange={(open) => !open && settleConfirm(false)}>
      <DialogContent
        showCloseButton={false}
        elevated
        finalFocus={() => {
          const from = last.current?.returnTo;
          // Gone with what was confirmed: whoever removed it has moved focus.
          return from instanceof HTMLElement && from.isConnected ? from : false;
        }}
      >
        {/* A title can quote a name of any length, with nowhere to break it. */}
        <DialogHeader className="min-w-0">
          <DialogTitle className="break-words">{req?.title}</DialogTitle>
          {req?.description ? <DialogDescription>{req.description}</DialogDescription> : null}
        </DialogHeader>
        <DialogFooter>
          {/* Destructive asks start on Cancel, so a stray Enter can't delete. */}
          <Button variant="outline" onClick={() => settleConfirm(false)} autoFocus={destructive}>
            Cancel
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            onClick={() => settleConfirm(true)}
            autoFocus={!destructive}
          >
            {req?.confirmLabel ?? "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
