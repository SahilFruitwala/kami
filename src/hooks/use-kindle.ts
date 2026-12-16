import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { kindleApi } from "@/lib/api/kindle";
import { toastError } from "@/lib/errors";
import { queryKeys } from "@/lib/query-client.ts";

/** Whether Send to Kindle is set up, and the reader's saved address. */
export function useKindle() {
  return useQuery({ queryKey: queryKeys.kindle.all, queryFn: kindleApi.get });
}

export function useSaveKindle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: kindleApi.save,
    onSuccess: (view) => client.setQueryData(queryKeys.kindle.all, view),
  });
}

/** Email one article to the reader's Kindle. */
export function useSendToKindle(articleId: string) {
  return useMutation({
    mutationFn: () => kindleApi.send(articleId),
    onSuccess: (result) => toast.success(`Sent to ${result.email}`),
    onError: (err) => toastError(err, "Could not send to your Kindle."),
  });
}
