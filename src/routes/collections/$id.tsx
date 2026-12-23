import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell.tsx";
import { CollectionPage } from "@/components/collections/collection-page.tsx";

export const Route = createFileRoute("/collections/$id")({ component: Collection });

function Collection() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  return (
    <AppShell
      active="library"
      onOpenItem={(item) => void navigate({ to: "/read", search: { id: item.id } })}
      requireLibrary
    >
      <CollectionPage key={id} id={id} />
    </AppShell>
  );
}
