import type { StudioReferenceInput } from "@/lib/studioReferences";
import { addStudioReferenceToSessionDraft } from "@/state/sessionDraftStore";

export function useStudioReference(sessionID?: string) {
  if (!sessionID) return undefined;
  return (reference: StudioReferenceInput) => {
    addStudioReferenceToSessionDraft(sessionID, reference);
  };
}
