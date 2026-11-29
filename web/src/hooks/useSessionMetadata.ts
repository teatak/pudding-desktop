import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";

import { updateSession, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";

type MetadataChange = { id: string } & (
  | { title: string }
  | { pinned: boolean; pinnedOrder: number }
);

export function nextSessionPinnedOrder(sessions: Session[], sessionID: string) {
  return Math.max(0, ...sessions.filter(session => session.id !== sessionID).map(session => session.pinnedOrder)) + 1;
}

export function useSessionMetadata(token: string) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  return useMutation({
    mutationFn: ({ id, ...change }: MetadataChange) => updateSession(token, id, change),
    retry: false,
    onError: (_error, change) => {
      const renaming = "title" in change;
      toast.error(t(renaming ? "session.renameFailed" : change.pinned ? "session.pinFailed" : "session.unpinFailed"), {
        description: renaming ? t("session.renameRetry") : undefined,
        position: "top-center",
      });
    },
    onSettled: async (_data, error, { id }) => {
      // A late PATCH response (or a rollback of its old list) can erase newer
      // changes. Only fresh queries publish metadata, including after a lost ACK.
      const results = await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: queryKeys.sessions(), exact: true }, { throwOnError: true }),
        queryClient.invalidateQueries({ queryKey: queryKeys.session(id), exact: true, refetchType: "all" }, { throwOnError: true }),
      ]);
      if (!error && results.some(result => result.status === "rejected")) {
        toast.error(t("session.metadataRefreshFailed"), { position: "top-center" });
      }
    },
  });
}
