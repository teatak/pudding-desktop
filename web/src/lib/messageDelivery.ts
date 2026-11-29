import type { QueryClient } from "@tanstack/react-query";
import { getTurn, steerQueuedInput, steerTurn, submitMessage, type SubmitResult } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { upsertTurnIntoPages, type TurnsInfiniteData } from "@/components/transcript/useTranscriptTurns";
import { reconcileBackgroundSessionTurn } from "@/hooks/useSessionEvents";
import { isTurnPhaseActive, useOverlayStore, type PendingUserMessage } from "@/state/overlayStore";

type Delivery = {
  token: string;
  queryClient: QueryClient;
  message: PendingUserMessage;
  reasoningEffort?: string;
  onAccepted?: (result: SubmitResult) => void;
};

// Retries own the original payload and destination. They never read or write the editor.
export async function deliverUserMessage(delivery: Delivery) {
  const { token, queryClient, message, reasoningEffort, onAccepted } = delivery;
  const { sessionID, clientMessageID, text, parts, turnID } = message;
  const overlay = useOverlayStore.getState();
  const current = () => useOverlayStore.getState().pendingUsers[sessionID]?.find(item => item.clientMessageID === clientMessageID);
  overlay.addPendingUser({ ...message, delivery: { reasoningEffort, onAccepted }, failure: undefined });
  const attempt = current();
  if (message.status === "submitting" && !overlay.runningTurns[sessionID] && !isTurnPhaseActive(overlay.turnPhases[sessionID])) {
    overlay.startSubmittingTurn(sessionID, clientMessageID);
  }

  let result: SubmitResult;
  try {
    if (message.status === "steering" && turnID) {
      result = message.queuedSteer
        ? await steerQueuedInput(token, sessionID, clientMessageID, turnID)
        : await steerTurn(token, sessionID, turnID, { clientMessageID, text, parts });
    } else {
      result = await submitMessage(token, sessionID, { clientMessageID, reasoningEffort, text, parts });
    }
  } catch (cause) {
    overlay.clearSubmittingTurn(sessionID, clientMessageID);
    // A stream event or a canonical snapshot may already have confirmed delivery.
    if (current() === attempt && attempt) {
      overlay.addPendingUser({ ...attempt, failure: { cause } });
    }
    await Promise.all([queryKeys.turns(sessionID), queryKeys.queuedInputs(sessionID)].map(queryKey => queryClient.invalidateQueries({ queryKey })));
    return;
  }

  if (message.status !== "steering" && result.turnID && !result.queued) {
    overlay.acceptSubmittingTurn(sessionID, clientMessageID, result.turnID);
  } else {
    overlay.clearSubmittingTurn(sessionID, clientMessageID);
    if (attempt && current() === attempt) {
      overlay.addPendingUser({ ...attempt, status: result.queued ? "queued" : attempt.status, delivery: undefined, failure: undefined });
    }
  }
  onAccepted?.(result);
  if (result.turnID) {
    try {
      const turn = await getTurn(token, sessionID, result.turnID);
      queryClient.setQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID), previous => upsertTurnIntoPages(previous, turn));
      overlay.reconcileMessages(sessionID, turn.messages);
      reconcileBackgroundSessionTurn(queryClient, turn);
    } catch (error) {
      console.warn("failed to sync submitted turn", error);
    }
  }
  await Promise.all([queryKeys.queuedInputs(sessionID), queryKeys.sessions()].map(queryKey => queryClient.invalidateQueries({ queryKey })));
  return result;
}

export async function retryUserMessage(token: string, queryClient: QueryClient, message: PendingUserMessage) {
  const current = useOverlayStore.getState().pendingUsers[message.sessionID]?.find(item => item.clientMessageID === message.clientMessageID);
  if (!message.delivery || !message.failure || current !== message) return;
  return deliverUserMessage({ token, queryClient, message, ...message.delivery });
}
