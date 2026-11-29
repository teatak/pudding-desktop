import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "@/lib/notifications";

import { syncProviderModels } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";

const mutationKey = ["provider-model-sync"] as const;
type SyncRequest = { id: string; manual: boolean };

export function useProviderModelSync(token: string) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const syncingIDs = useMutationState({
    filters: { mutationKey, exact: true, status: "pending" },
    select: (mutation) => (mutation.state.variables as SyncRequest).id,
  });
  const { mutate } = useMutation({
    mutationKey,
    retry: false,
    mutationFn: ({ id }: SyncRequest) => syncProviderModels(token, id),
    onSettled: async (_data, error, { manual }) => {
      // A lost acknowledgement may follow a committed sync. Re-read the
      // catalog after every outcome instead of publishing the POST snapshot.
      let refreshFailed = false;
      try {
        await queryClient.invalidateQueries({ queryKey: queryKeys.providers(), exact: true, refetchType: "all" }, { throwOnError: true });
      } catch {
        refreshFailed = true;
      }
      if (manual && (error || refreshFailed)) {
        toast.error(t(error ? "provider.syncFailed" : "provider.refreshFailed"), {
          description: error && refreshFailed ? t("provider.refreshFailed") : undefined,
          position: "top-center",
        });
      }
    },
  });
  const sync = useCallback((id: string, manual: boolean) => {
    // All pickers and both triggers share the mutation's pending state.
    if (queryClient.isMutating({ mutationKey, exact: true, predicate: (mutation) => (mutation.state.variables as SyncRequest).id === id })) return;
    mutate({ id, manual });
  }, [mutate, queryClient]);
  return { sync, syncingIDs };
}
