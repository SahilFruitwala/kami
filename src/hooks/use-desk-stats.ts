import { useMemo } from "react";
import { computeDeskStats, type DeskStats } from "@/lib/desk-stats.ts";
import { useLibraryStore } from "@/lib/store.ts";

/** Desk-wide counts shared by the header, home, and footer. */
export function useDeskStats(): DeskStats {
  const library = useLibraryStore((s) => s.library);
  return useMemo(() => computeDeskStats(library), [library]);
}
