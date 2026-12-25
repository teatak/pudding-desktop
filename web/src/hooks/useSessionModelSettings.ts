import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "@/lib/notifications";

import { updateSession, type Session } from "@/api/client";
import type { ExecutionModel } from "@/contracts/api";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { modelSelectionKey } from "@/lib/modelSelection";
import { useReasoningEffortPreferenceStore } from "@/state/reasoningEffortPreferenceStore";
import { useDraftStore } from "@/state/draftStore";

type SessionModelSettingsBody = {
  codexAccountID?: string;
  provider: string;
  model: string;
  reasoningEffort: string;
} | { executionModel: ExecutionModel };

type SessionModelSettingsRequest = {
  sessionID: string | undefined;
  body: SessionModelSettingsBody;
  rememberModel: boolean;
};

export function useSessionModelSettings(token: string, sessionID?: string) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const mutationKey = ["session-model-settings", sessionID] as const;
  const pending = useIsMutating({ mutationKey, exact: true }) > 0;
  const mutation = useMutation({
    mutationKey,
    // Model selection and effort changes share this scope across components.
    // Serialize writes; the PATCH response already contains the saved session.
    scope: { id: `session-model-settings:${sessionID || ""}` },
    retry: false,
    mutationFn: ({ sessionID: targetSessionID, body }: SessionModelSettingsRequest) => {
      if (!targetSessionID) {
        throw new Error("missing session");
      }
      return updateSession(token, targetSessionID, body);
    },
    onSuccess: (updated, { body, rememberModel }) => {
      queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) =>
        previous
          ? { ...previous, sessions: previous.sessions.map((item) => item.id === updated.id ? updated : item) }
          : previous,
      );
      queryClient.setQueryData(queryKeys.session(updated.id), updated);
      if ("executionModel" in body || !rememberModel) return;
      useDraftStore.getState().setModel({ provider: updated.provider, model: updated.model });
      useReasoningEffortPreferenceStore.getState().setForModel(
        modelSelectionKey(updated),
        updated.reasoningEffort || "",
      );
    },
    onError: () => {
      toast.error(t("provider.saveFailed"));
    },
    onSettled: (_data, _error, { sessionID: targetSessionID }) => {
      if (!targetSessionID) {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions(), exact: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session(targetSessionID), exact: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessionUsage(targetSessionID), exact: true });
    },
  });
  const update = useCallback(
    (body: SessionModelSettingsBody, { rememberModel = true } = {}) => mutation.mutateAsync({ sessionID, body, rememberModel }),
    [mutation.mutateAsync, sessionID],
  );
  return { update, pending, mutationKey };
}
