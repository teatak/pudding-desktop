import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";

import { APIError, compactSession, getTurn, listTurns } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { upsertTurnIntoPages, type TurnsInfiniteData } from "@/components/transcript/useTranscriptTurns";
import { useI18n } from "@/i18n";
import { compactFailure } from "@/lib/compactError";
import { useOverlayStore } from "@/state/overlayStore";
import { useSessionDraftStore, type DraftSubmission } from "@/state/sessionDraftStore";

type CompactSubmission = {
  sessionID: string;
  hint: string;
} & (
  | { draftKey: string; submission: DraftSubmission; clientMessageID?: never }
  | { clientMessageID: string; draftKey?: never; submission?: never }
);

function compactMessageID(value: CompactSubmission) {
  return value.submission ? `compact:${value.submission.clientMessageID}` : value.clientMessageID;
}

// Compact turns are written only after the summary succeeds. Read canonical
// history before retrying: a lost POST acknowledgement must not run it again.
async function findCompactTurn(token: string, sessionID: string, clientMessageID: string) {
  let before: string | undefined;
  do {
    const page = await listTurns(token, sessionID, { before, limit: 100 });
    const turn = page.turns.find((turn) => turn.clientMessageID === clientMessageID);
    if (turn) return turn;
    before = page.hasMore ? page.turns[0]?.id : undefined;
  } while (before);
}

export function useCompactSession(token: string) {
  const client = useQueryClient();
  const { t } = useI18n();
  return useMutation({
    retry: false,
    onMutate: (value: CompactSubmission) => {
      const { sessionID } = value;
      const running = useOverlayStore.getState().compactRuns[sessionID];
      if (running && !running.error) throw new APIError(409, "compact_running");
      const clientMessageID = compactMessageID(value);
      useOverlayStore.getState().startCompactRun(sessionID, clientMessageID, value.hint);
      if (value.submission) useSessionDraftStore.getState().consumeSubmissionText(value.draftKey, value.submission);
      return { clientMessageID };
    },
    mutationFn: async (value: CompactSubmission) => {
      const { sessionID, hint } = value;
      const clientMessageID = compactMessageID(value);
      const existing = await findCompactTurn(token, sessionID, clientMessageID).catch(() => {
        throw new APIError(503, "compact_unconfirmed");
      });
      if (existing) return { turnID: existing.id, turn: existing };
      try {
        const result = await compactSession(token, sessionID, { hint, clientMessageID });
        return { turnID: result.turnID };
      } catch (error) {
        const accepted = await findCompactTurn(token, sessionID, clientMessageID).catch(() => {
          throw new APIError(503, "compact_unconfirmed");
        });
        if (accepted) return { turnID: accepted.id, turn: accepted };
        throw error;
      }
    },
    onSuccess: async (result, value) => {
      const { sessionID } = value;
      try {
        const turn = result.turn ?? await getTurn(token, sessionID, result.turnID);
        client.setQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID), (previous) => upsertTurnIntoPages(previous, turn));
        await Promise.all([
          client.invalidateQueries({ queryKey: queryKeys.sessionUsage(sessionID) }, { throwOnError: true }),
          client.invalidateQueries({ queryKey: queryKeys.sessions() }, { throwOnError: true }),
        ]);
      } catch {
        toast.error(t("composer.compactRefreshFailed"), { position: "top-center" });
      } finally {
        useOverlayStore.getState().finishCompactRun(sessionID, compactMessageID(value));
      }
    },
    onError: (error, { sessionID }, context) => {
      if (!context) return; // A concurrent submission must not fail the active run.
      useOverlayStore.getState().failCompactRun(sessionID, context.clientMessageID, compactFailure(error, t));
    },
  });
}
