import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "@/lib/notifications";

import { archiveSession, getSession, listArchivedSessions, restoreSession, type Session } from "@/api/client";
import { showArchiveUndo } from "@/lib/archiveUndo";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { routeAfterSessionArchive, type AppSearch } from "@/lib/route";
import { useOverlayStore } from "@/state/overlayStore";

const archiveMutationKey = ["sessions", "archive"] as const;

export function useIsSessionArchiving(sessionID: string | undefined) {
  return useIsMutating({
    mutationKey: archiveMutationKey,
    predicate: (mutation) => mutation.state.variables === sessionID,
  }) > 0;
}

export function useArchiveSession(token: string) {
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: "/" });
  const { t } = useI18n();
  const clearSession = useOverlayStore((state) => state.clearSession);

  return useMutation({
    mutationKey: archiveMutationKey,
    mutationFn: (sessionID: string) => archiveSession(token, sessionID),
    onSuccess: async (archived, sessionID) => {
      // Retire any in-flight active snapshot before publishing the archive.
      await queryClient.cancelQueries({ queryKey: queryKeys.session(sessionID), exact: true });
      queryClient.setQueryData(queryKeys.session(sessionID), archived);
      await navigate({
        to: "/",
        search: (prev) => routeAfterSessionArchive(prev as AppSearch, archived),
        replace: true,
      });
      queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) =>
        previous ? { sessions: previous.sessions.filter((session) => session.id !== sessionID) } : previous,
      );
      clearSession(sessionID);
      await queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
      showArchiveUndo({
        id: `session-archive-${sessionID}`, message: t("session.archiveDone", { title: archived.title || t("session.untitled") }),
        pendingMessage: t("common.undoingArchive"),
        label: t("common.undoArchive"), failure: t("archivedSessions.restoreFailed"), retry: t("common.retry"),
        restore: async () => {
          const current = (await listArchivedSessions(token)).sessions.find(session => session.id === sessionID);
          if (current && current.archivedAt !== archived.archivedAt) throw new Error(t("archivedSessions.restoreFailed"));
          // A lost restore acknowledgement must be safe to retry after the
          // conversation has already become active through another entry point.
          const restored = current ? await restoreSession(token, sessionID) : await getSession(token, sessionID);
          queryClient.setQueryData(queryKeys.session(sessionID), restored);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.sessions() }),
            queryClient.invalidateQueries({ queryKey: queryKeys.archivedSessions() }),
            queryClient.invalidateQueries({ queryKey: queryKeys.projects() }),
          ]);
        },
      });
    },
    onError: () => toast.error(t("session.archiveFailed")),
  });
}
