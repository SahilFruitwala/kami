/** URL search params shared by the /shelves/* routes. */
export type ShelvesSearch = {
  q?: string;
  status?: string;
  /** A shared shelf's id; left out for your own. */
  shelf?: string;
};

export function validateShelvesSearch(search: Record<string, unknown>): ShelvesSearch {
  return {
    q: typeof search.q === "string" && search.q.length > 0 ? search.q : undefined,
    status:
      typeof search.status === "string" && search.status.length > 0 ? search.status : undefined,
    shelf:
      typeof search.shelf === "string" && search.shelf.length > 0 && search.shelf.length <= 200
        ? search.shelf
        : undefined,
  };
}
