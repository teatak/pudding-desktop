import { deleteSession } from "@/api/client";
import { useOverlayStore } from "@/state/overlayStore";
import { useSessionDraftStore } from "@/state/sessionDraftStore";

export async function deleteSessionAndDrafts(token: string, sessionID: string) {
  // A failed deletion must leave the user's draft available to retry.
  await deleteSession(token, sessionID);
  useSessionDraftStore.getState().discardSession(sessionID);
  useOverlayStore.getState().clearSession(sessionID);
}
