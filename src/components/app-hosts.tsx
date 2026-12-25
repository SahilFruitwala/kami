import { ConfirmHost } from "@/components/confirm-dialog.tsx";
import { NarrationHost } from "@/components/narration-host.tsx";

/** What every app page needs somewhere on it, and the landing page never does. */
export default function AppHosts() {
  return (
    <>
      <NarrationHost />
      <ConfirmHost />
    </>
  );
}
