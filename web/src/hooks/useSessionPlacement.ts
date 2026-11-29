import { useIsMutating, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { updateSession, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { toast } from "@/lib/notifications";
import { syncSessionProjectState } from "@/lib/sessionProjectState";

const sessionPlacementKey = ["sessions", "placement"] as const;

type SessionPlacement = { id: string; projectID: string; pinned?: boolean; pinnedOrder?: number };

export function usePendingSessionPlacements() {
  return useMutationState({
    filters: { mutationKey: sessionPlacementKey, status: "pending" },
    select: (mutation) => (mutation.state.variables as SessionPlacement).id,
  });
}

export function useIsSessionPlacementPending(sessionID: string) {
  return useIsMutating({
    mutationKey: sessionPlacementKey,
    predicate: (mutation) => (mutation.state.variables as SessionPlacement).id === sessionID,
  }) > 0;
}

export function useSessionPlacement(token: string) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  return useMutation({
    mutationKey: sessionPlacementKey,
    mutationFn: ({ id, ...placement }: SessionPlacement) => updateSession(token, id, placement),
    onMutate: async ({ id, projectID, pinned, pinnedOrder }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.sessions() }),
        queryClient.cancelQueries({ queryKey: queryKeys.session(id) }),
      ]);
      const previousSessions = queryClient.getQueryData<{ sessions: Session[] }>(queryKeys.sessions());
      const previousSession = queryClient.getQueryData<Session>(queryKeys.session(id));
      const applyPlacement = (session: Session): Session => {
        if (session.id !== id) {
          return session;
        }
        const next: Session = { ...session, projectID };
        if (projectID) {
          next.activeMode = "code";
          next.modeLease = "session";
        }
        if (pinned !== undefined) {
          next.pinned = pinned;
        }
        if (pinnedOrder !== undefined) {
          next.pinnedOrder = pinnedOrder;
        }
        return next;
      };
      queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) =>
        previous ? { sessions: previous.sessions.map(applyPlacement) } : previous,
      );
      queryClient.setQueryData<Session>(queryKeys.session(id), (previous) =>
        previous ? applyPlacement(previous) : previous,
      );
      return { previousSession, previousSessions };
    },
    onSuccess: async (updated) => {
      await syncSessionProjectState(queryClient, token, updated.id, updated);
    },
    onError: (_error, { id }, context) => {
      if (context?.previousSessions) {
        queryClient.setQueryData(queryKeys.sessions(), context.previousSessions);
      }
      if (context?.previousSession) {
        queryClient.setQueryData(queryKeys.session(id), context.previousSession);
      }
      toast.error(t("session.projectChangeFailed"));
    },
  });
}
