import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";

import { APIError, cancelTurn, getSession, getTurn } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { upsertTurnIntoPages, type TurnsInfiniteData } from "@/components/transcript/useTranscriptTurns";
import { reconcileBackgroundSessionTurn } from "@/hooks/useSessionEvents";
import { useI18n } from "@/i18n";
import { dismissInputFlow, useInputFlowStore } from "@/state/inputFlowStore";

type CancelTarget = {
  sessionID: string;
  turnID?: string;
  parentSessionID?: string;
  childSessionIDs: string[];
};

export function useCancelTurn(token: string) {
  const client = useQueryClient();
  const { t } = useI18n();
  return useMutation({
    retry: false,
    mutationFn: async ({ sessionID, childSessionIDs }: CancelTarget) => {
      const requests = useInputFlowStore.getState().requests.filter(
        (request) => request.sessionID === sessionID || childSessionIDs.includes(request.sessionID),
      );
      await cancelTurn(token, sessionID);
      return requests;
    },
    onSuccess: (requests) => requests.forEach(dismissInputFlow),
    onSettled: async (_requests, error, target) => {
      const { sessionID, turnID, parentSessionID, childSessionIDs } = target;
      // Check the original turn, even if another queued turn has since started.
      // A failed HTTP response alone cannot tell us whether cancellation ran.
      const finished = turnID
        ? getTurn(token, sessionID, turnID).then((turn) => {
          client.setQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID), (previous) => upsertTurnIntoPages(previous, turn));
          reconcileBackgroundSessionTurn(client, turn);
          return turn.status !== "running";
        })
        : getSession(token, sessionID).then((session) => {
          client.setQueryData(queryKeys.session(sessionID), session);
          return !session.running;
        });
      const affected = new Set([sessionID, ...childSessionIDs]);
      const refresh = client.invalidateQueries({
        predicate: ({ queryKey: key }) =>
          (key[0] === "sessions" && key.length === 1)
          || (key[0] === "session" && (
            (affected.has(String(key[1])) && (key.length === 2 || ["turns", "queued-inputs", "children", "approvals", "input-request", "studio-request"].includes(String(key[2]))))
            || (key[1] === parentSessionID && key[2] === "children")
          )),
      }, { throwOnError: true });
      const [status, refreshed] = await Promise.allSettled([finished, refresh]);
      // Keep feedback clear of the composer so Stop remains directly clickable.
      const feedbackOptions = { position: "top-center" as const };
      if (error) {
        if (error instanceof APIError && (error.status === 401 || error.status === 403)) {
          toast.error(t("composer.stopAccessFailed"), feedbackOptions);
        } else if (status.status === "fulfilled" && status.value) {
          toast.info(t("composer.stopAlreadyEnded"), feedbackOptions);
        } else {
          toast.error(t(status.status === "fulfilled" ? "composer.stopStillRunning" : "composer.stopUnconfirmed"), feedbackOptions);
        }
      } else if (status.status === "rejected" || refreshed.status === "rejected") {
        toast.error(t("composer.stopRefreshFailed"), feedbackOptions);
      }
    },
  });
}
