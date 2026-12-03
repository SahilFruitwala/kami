import { useCallback } from "react";
import { useRouter } from "@tanstack/react-router";
import { prefetchArticleBody } from "@/lib/reader-warm";
import type { LibraryItem } from "@/lib/library-item";

/**
 * Returns a handler for a card's hover/focus: it loads the reader's code and
 * the article body ahead of the click, so opening a work starts with both.
 */
export function useWarmReader() {
  const router = useRouter();
  return useCallback(
    (item: LibraryItem) => {
      void router.preloadRoute({ to: "/read", search: { id: item.id } }).catch(() => undefined);
      prefetchArticleBody(item);
    },
    [router],
  );
}
