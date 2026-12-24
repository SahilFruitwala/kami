import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell.tsx";
import { CollectionsPage } from "@/components/collections/collections-page.tsx";

export const Route = createFileRoute("/collections/")({ component: Collections });

function Collections() {
  const navigate = useNavigate();
  return (
    <AppShell
      active="library"
      onOpenItem={(item) => void navigate({ to: "/read", search: { id: item.id } })}
      requireLibrary
    >
      <CollectionsPage />
    </AppShell>
  );
}
