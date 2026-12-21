import { newClientID } from "@/lib/id";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@/lib/notifications";
import { APIError, retryTurn } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Play } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { refreshLatestTurns } from "./useTranscriptTurns";

export function RetryTurnButton({ sessionID, turnID, token }: { sessionID: string; turnID: string; token: string }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  // Retain this key after a lost HTTP response: another click must not start a
  // second attempt. The button is keyed by turnID when the next attempt fails.
  const [clientMessageID] = useState(() => newClientID());
  const mutationKey = ["retry-turn", sessionID];
  const busy = useIsMutating({ mutationKey }) > 0;
  const mutation = useMutation({
    mutationKey,
    retry: false,
    mutationFn: () => retryTurn(token, sessionID, turnID, clientMessageID),
    onSuccess: async () => {
      // REST snapshots / SSE own lifecycle state. A late acknowledgement never
      // marks the session running or fabricates an assistant/user message.
      await refreshLatestTurns(queryClient, token, sessionID);
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
    },
    onError: error => toast.error(t(error instanceof APIError && error.code === "codex_account_changed"
      ? "codex.resumeOriginalAccount" : "transcript.retryFailed")),
  });
  return (
    <button
      type="button"
      disabled={busy}
      aria-label={t("transcript.retryTurn")}
      className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap pudding-round-action px-1.5 text-xs text-muted-foreground hover:bg-interactive-hover hover:text-foreground disabled:opacity-50"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        // Read the mutation cache synchronously, including clicks in one frame.
        if (queryClient.isMutating({ mutationKey }) === 0) mutation.mutate();
      }}
    >
      {mutation.isPending ? <Spinner className="size-3" /> : <Play className="size-3" />}
      {t("transcript.retryTurn")}
    </button>
  );
}
