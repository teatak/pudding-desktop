import { useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useShallow } from "zustand/react/shallow";

import { getCommandShellStatus } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { canonicalCommandShellFailureKey, liveCommandShellFailureKey } from "@/lib/commandShell";
import { type PendingUserMessage, useOverlayStore } from "@/state/overlayStore";
import { isWindowsShell } from "@/state/shell";

import { useTranscriptTurns } from "./useTranscriptTurns";
import { useTranscriptViewModel } from "./useTranscriptViewModel";

const EMPTY_PENDING: PendingUserMessage[] = [];

export function useTranscriptData({
  active = true,
  sessionID,
  sessionRunning,
  token,
}: {
  active?: boolean;
  sessionID: string;
  sessionRunning: boolean;
  token: string;
}) {
  const queryClient = useQueryClient();
  const markAssistantRevealed = useOverlayStore((state) => state.markAssistantRevealed);
  const reconcileMessages = useOverlayStore((state) => state.reconcileMessages);
  const reconcileTurns = useOverlayStore((state) => state.reconcileTurns);
  const pendingUsers = useOverlayStore((state) => state.pendingUsers[sessionID] || EMPTY_PENDING);
  const assistantOverlays = useOverlayStore(
    useShallow((state) => Object.values(state.assistants).filter((overlay) => overlay.sessionID === sessionID)),
  );
  const compactRun = useOverlayStore((state) => state.compactRuns[sessionID]);
  const turnPhase = useOverlayStore((state) => state.turnPhases[sessionID]);
  const {
    hasMoreHistory,
    isLoadingHistory,
    loadHistory,
    messages,
    query: turnsQuery,
    revealTurn,
    turns,
  } = useTranscriptTurns(token, sessionID, active);

  const windowsShell = typeof document !== "undefined" && isWindowsShell();
  const canonicalShellFailure = useMemo(
    () => windowsShell ? canonicalCommandShellFailureKey(messages) : undefined,
    [messages, windowsShell],
  );
  const shellFailureKey = windowsShell
    ? liveCommandShellFailureKey(assistantOverlays) ?? canonicalShellFailure
    : undefined;
  useEffect(() => {
    if (!shellFailureKey || !token || !isWindowsShell()) return;
    void queryClient.fetchQuery({
      queryKey: queryKeys.commandShell(),
      queryFn: () => getCommandShellStatus(token),
      staleTime: 0,
    }).catch((error) => console.warn("failed to refresh command shell status", error));
  }, [queryClient, shellFailureKey, token]);

  const transcript = useTranscriptViewModel({
    assistantOverlays,
    compactRun,
    pendingUsers,
    sessionID,
    sessionRunning,
    turnPhase,
    turns,
  });

  useEffect(() => {
    if (!turnsQuery.isSuccess) {
      return;
    }
    reconcileMessages(sessionID, messages);
    reconcileTurns(sessionID, turns, sessionRunning);
  }, [messages, reconcileMessages, reconcileTurns, sessionID, sessionRunning, turns, turnsQuery.isSuccess]);

  return {
    markAssistantRevealed,
    hasMoreHistory,
    isLoadingHistory,
    loadHistory,
    pendingUsers,
    revealTurn,
    transcript,
    turnsQuery,
  };
}
