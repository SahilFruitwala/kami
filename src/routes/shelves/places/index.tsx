import { createFileRoute } from "@tanstack/react-router";
import { MediaShelfView } from "@/components/library/media-shelf-view.tsx";
import { validateShelvesSearch } from "@/lib/shelves-search.ts";

export const Route = createFileRoute("/shelves/places/")({
  validateSearch: validateShelvesSearch,
  component: PlacesShelfPage,
});

function PlacesShelfPage() {
  const search = Route.useSearch();
  return <MediaShelfView key={`place:${search.shelf ?? ""}`} tab="place" search={search} />;
}
