import { createFileRoute } from "@tanstack/react-router";
import { JoinShelf } from "@/components/library/join-shelf.tsx";

/** Where an invite link leads: `/shelves/join#CODE`. The code never reaches the server in the address. */
export const Route = createFileRoute("/shelves/join")({
  component: JoinShelf,
});
