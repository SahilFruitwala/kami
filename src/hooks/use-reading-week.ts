import { useQuery } from "@tanstack/react-query";
import { browserZone } from "@/hooks/use-compass.ts";
import { readingWeekApi } from "@/lib/api/reading-week";
import { useCurrentUser } from "@/lib/auth/use-current-user.ts";
import { queryKeys } from "@/lib/query-client.ts";

/** This week's counts for Home. Looks again on every visit and on return to the tab, as the week moves on. */
export function useReadingWeek() {
  const userId = useCurrentUser()?.id;
  return useQuery({
    queryKey: queryKeys.shelves.week(userId ?? "none"),
    queryFn: () => readingWeekApi.get(browserZone()),
    enabled: Boolean(userId),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}
