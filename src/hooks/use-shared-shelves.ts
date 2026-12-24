import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LIVE } from "@/hooks/use-shelf-queries.ts";
import { sharedShelvesApi } from "@/lib/api/shared-shelves";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { invalidateShelves, queryKeys } from "@/lib/query-client";
import type { ShelfTab } from "@/lib/shelves";

/** The shared shelves you belong to, and whether you may make one. */
export function useSharedShelves() {
  return useQuery({
    queryKey: queryKeys.shelves.shared(),
    queryFn: () => sharedShelvesApi.list(),
    // Being invited happens elsewhere; coming back to the tab is a good moment to look.
    refetchOnWindowFocus: true,
  });
}

/** One shared shelf. `null` once it is gone, or you no longer belong to it. */
export function useSharedShelf(id: string | undefined) {
  return useQuery({
    ...LIVE,
    queryKey: queryKeys.shelves.sharedShelf(id ?? ""),
    queryFn: () => sharedShelvesApi.get(id!),
    enabled: Boolean(id),
  });
}

export function useShelfActivity(id: string, limit: number, enabled: boolean) {
  return useQuery({
    ...LIVE,
    queryKey: queryKeys.shelves.sharedActivity(id, limit),
    queryFn: () => sharedShelvesApi.activity(id, limit),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useCreateSharedShelf() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; type: ShelfTab }) => sharedShelvesApi.create(input),
    onSuccess: () => invalidateShelves(client),
  });
}

/** What the owner can do to a shelf itself. */
export function useManageSharedShelf(id: string) {
  const client = useQueryClient();
  // Also after a failure: the likeliest reason is that something changed.
  const onSettled = () => invalidateShelves(client);
  /** After leaving or deleting: nothing about the shelf stays in this browser. */
  const forget = () => {
    client.removeQueries({ queryKey: queryKeys.shelves.sharedShelf(id) });
    client.removeQueries({ queryKey: [...queryKeys.shelves.all, "detail"] });
    // Not awaited, so the page moves on before the shelf reads as missing.
    void client.invalidateQueries({ queryKey: queryKeys.shelves.shared() });
  };
  return {
    rename: useMutation({
      mutationFn: (name: string) => sharedShelvesApi.rename(id, name),
      onSettled,
    }),
    newCode: useMutation({ mutationFn: () => sharedShelvesApi.newCode(id), onSettled }),
    revokeCode: useMutation({ mutationFn: () => sharedShelvesApi.revokeCode(id), onSettled }),
    removeMember: useMutation({
      mutationFn: (memberId: string) => sharedShelvesApi.removeMember(id, memberId),
      onSettled,
    }),
    leave: useMutation({ mutationFn: () => sharedShelvesApi.leave(id), onSuccess: forget }),
    remove: useMutation({ mutationFn: () => sharedShelvesApi.remove(id), onSuccess: forget }),
  };
}

/** What an invite leads to. Asked once per code: each look counts toward a limit. */
export function useShelfInvite(code: string | null) {
  const { user } = useCurrentUserState();
  return useQuery({
    queryKey: queryKeys.shelves.invite(code ?? ""),
    queryFn: () => sharedShelvesApi.preview(code!),
    enabled: Boolean(code) && Boolean(user),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

export function useJoinSharedShelf() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => sharedShelvesApi.join(code),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: queryKeys.shelves.shared(), refetchType: "all" }),
  });
}
