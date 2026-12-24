import { createFileRoute } from "@tanstack/react-router";
import { MediaShelfView } from "@/components/library/media-shelf-view.tsx";
import { validateShelvesSearch } from "@/lib/shelves-search.ts";

export const Route = createFileRoute("/shelves/restaurants/")({
  validateSearch: validateShelvesSearch,
  component: RestaurantsShelfPage,
});

function RestaurantsShelfPage() {
  const search = Route.useSearch();
  return (
    <MediaShelfView key={`restaurant:${search.shelf ?? ""}`} tab="restaurant" search={search} />
  );
}
