import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/lib/notifications";

import { cloneSessionAtMessage, getSettings, type ContentPart, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { TranscriptView } from "@/components/transcript/TranscriptView";
import type { TranscriptSearchState, TranscriptTurnVM } from "@/components/transcript/types";
import { useTranscriptData } from "@/components/transcript/useTranscriptData";
import { useI18n } from "@/i18n";
import { transcriptDisplaySettings } from "@/lib/appSettings";
import type { AppSearch } from "@/lib/route";
import {
  consumeTranscriptTurnReveal,
  useTranscriptTurnReveal,
  type TranscriptTurnReveal,
} from "@/state/transcriptRevealStore";
import { useTranscriptViewportStore } from "@/state/transcriptViewportStore";

type TranscriptProps = {
  token: string;
  sessionID: string;
  sessionRunning?: boolean;
  searchSlot: "primary" | "split" | `workspace:${string}`;
  searchState: TranscriptSearchState;
  submitSignal?: number;
  emptyState?: ReactNode;
};

export function Transcript({
  searchSlot,
  searchState,
  sessionID,
  sessionRunning = false,
  submitSignal = 0,
  emptyState,
  token,
}: TranscriptProps) {
  const capabilities = useClientCapabilities();
  const navigate = useNavigate({ from: "/" });
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const disclosureByKeyRef = useRef<Record<string, boolean>>({});
  const viewportKey = `${searchSlot}:${sessionID}`;
  const [renderedSessionKey, setRenderedSessionKey] = useState(viewportKey);
  const [isAtLatest, setIsAtLatest] = useState(
    () => useTranscriptViewportStore.getState().viewports[viewportKey]?.atLatest ?? true,
  );
  const [jumpLatestSignal, setJumpLatestSignal] = useState(0);
  const [newMessageCount, setNewMessageCount] = useState(0);
  const sessionIDRef = useRef(sessionID);
  const turnVMsRef = useRef<TranscriptTurnVM[]>([]);
  sessionIDRef.current = sessionID;

  if (renderedSessionKey !== viewportKey) {
    setRenderedSessionKey(viewportKey);
    setIsAtLatest(useTranscriptViewportStore.getState().viewports[viewportKey]?.atLatest ?? true);
    setNewMessageCount(0);
    setJumpLatestSignal(0);
    turnVMsRef.current = [];
  }
  const externalTurnReveal = useTranscriptTurnReveal(sessionID);
  const [navigationReveal, setNavigationReveal] = useState<TranscriptTurnReveal>();
  const [preparedRevealSerial, setPreparedRevealSerial] = useState<number>();
  const navigationSerial = useRef(0);
  const turnReveal = navigationReveal?.sessionID === sessionID ? navigationReveal : externalTurnReveal;
  const { hasMoreHistory, isLoadingHistory, loadHistory, markAssistantRevealed, revealTurn, transcript, turnsQuery } =
    useTranscriptData({
      sessionID,
      sessionRunning,
      token,
    });
  const settingsQuery = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: () => getSettings(token),
    enabled: capabilities.configuration && Boolean(token),
    staleTime: 30_000,
  });
  const cloneMutation = useMutation({
    mutationFn: (messageID: string) => cloneSessionAtMessage(token, sessionID, messageID, t("session.cloneTitleSuffix")),
    onSuccess: async (cloned) => {
      queryClient.setQueryData<Session>(queryKeys.session(cloned.id), cloned);
      queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) => ({
        sessions: [cloned, ...(previous?.sessions.filter((session) => session.id !== cloned.id) || [])],
      }));
      await navigate({
        to: "/",
        search: (previous) => {
          const next = { ...(previous as AppSearch) };
          if (searchSlot === "split") {
            next.split = cloned.id;
          } else {
            next.session = cloned.id;
            delete next.draft;
            delete next.project;
          }
          return next;
        },
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
    },
    onError: (error) => toast.error(t("transcript.cloneFailed"), { description: error.message }),
  });
  const displaySettings = useMemo(
    () => transcriptDisplaySettings(settingsQuery.data?.settings),
    [settingsQuery.data?.settings],
  );

  const moveToLatest = useCallback(() => {
    setNewMessageCount(0);
    setIsAtLatest(true);
    setJumpLatestSignal((signal) => signal + 1);
  }, []);
  const disclosure = useMemo(
    () => ({
      hasState: (key: string) =>
        Object.prototype.hasOwnProperty.call(disclosureByKeyRef.current, `${sessionIDRef.current}:${key}`),
      isOpen: (key: string) => Boolean(disclosureByKeyRef.current[`${sessionIDRef.current}:${key}`]),
      setOpen: (key: string, open: boolean) => {
        const scopedKey = `${sessionIDRef.current}:${key}`;
        // Keep explicit false values so a streamed parent group cannot reopen after the user closes it.
        disclosureByKeyRef.current[scopedKey] = open;
      },
    }),
    [],
  );

  const handleAssistantRevealComplete = useCallback((turnID: string) => markAssistantRevealed(turnID), [markAssistantRevealed]);
  const handleCloneMessage = useCallback((messageID: string) => cloneMutation.mutate(messageID), [cloneMutation.mutate]);
  const handleTurnRevealComplete = useCallback(
    (serial: number) => {
      if (serial < 0) setNavigationReveal(previous => previous?.serial === serial ? undefined : previous);
      else consumeTranscriptTurnReveal(sessionID, serial);
    },
    [sessionID],
  );
  const handleNavigateTurn = useCallback((turnID: string) => {
    setNavigationReveal({ sessionID, turnID, messageRole: "user", serial: --navigationSerial.current });
  }, [sessionID]);

  useEffect(() => {
    if (!turnReveal || !turnsQuery.isSuccess) {
      return;
    }
    let active = true;
    void revealTurn(turnReveal.turnID).then((found) => {
      if (!active) return;
      if (found) {
        setPreparedRevealSerial(turnReveal.serial);
      } else {
        handleTurnRevealComplete(turnReveal.serial);
        if (turnReveal.serial < 0) toast.error(t("transcript.navigationJumpFailed"));
      }
    });
    return () => {
      active = false;
    };
  }, [handleTurnRevealComplete, revealTurn, sessionID, turnReveal, turnsQuery.isSuccess]);

  useEffect(() => {
    if (!searchState.target || !turnsQuery.isSuccess) {
      return;
    }
    void revealTurn(searchState.target.turnID);
  }, [revealTurn, searchState.target, turnsQuery.isSuccess]);

  useLayoutEffect(() => {
    const previous = turnVMsRef.current;
    const next = transcript.turnVMs;
    turnVMsRef.current = next;
    if (isAtLatest) {
      setNewMessageCount((count) => (count === 0 ? count : 0));
      return;
    }
    const appended = appendedMessageCount(previous, next);
    if (appended > 0) {
      setNewMessageCount((count) => count + appended);
    }
  }, [isAtLatest, transcript.turnVMs]);

  useLayoutEffect(() => {
    if (submitSignal > 0) {
      moveToLatest();
    }
  }, [moveToLatest, submitSignal]);

  const handleLatestChange = useCallback((next: boolean) => {
    setIsAtLatest(next);
    if (next) {
      setNewMessageCount(0);
    }
  }, []);

  return (
    <TranscriptView
      emptyState={turnsQuery.isFetching ? undefined : emptyState}
      disclosure={disclosure}
      displaySettings={displaySettings}
      hasItems={transcript.hasItems}
      isError={turnsQuery.isError}
      isFetchingNextPage={turnsQuery.isFetchingNextPage}
      hasMoreHistory={hasMoreHistory}
      isLoading={turnsQuery.isLoading}
      isLoadingHistory={isLoadingHistory}
      isPending={turnsQuery.isPending}
      jumpLatestSignal={jumpLatestSignal}
      newMessageCount={newMessageCount}
      searchSlot={searchSlot}
      searchState={searchState}
      sessionID={sessionID}
      showJumpLatest={!isAtLatest}
      token={token}
      turnReveal={turnReveal}
      turnRevealReady={turnReveal?.serial === preparedRevealSerial}
      turns={transcript.turnVMs}
      onAssistantRevealComplete={handleAssistantRevealComplete}
      onCloneMessage={capabilities.sessionManagement ? handleCloneMessage : undefined}
      onJumpLatest={moveToLatest}
      onLatestChange={handleLatestChange}
      onLoadHistory={loadHistory}
      onNavigateTurn={handleNavigateTurn}
      onTurnRevealComplete={handleTurnRevealComplete}
      cloningMessageID={cloneMutation.isPending ? cloneMutation.variables : undefined}
    />
  );
}

function appendedMessageCount(previous: TranscriptTurnVM[], next: TranscriptTurnVM[]) {
  if (previous.length === 0 || next.length < previous.length) {
    return 0;
  }
  let count = 0;
  for (let index = 0; index < previous.length; index += 1) {
    if (previous[index].key !== next[index]?.key) {
      // pending 通常先进入 live turn;若未来出现 pending 直接替换为 canonical turn 的漏计,再按 clientMessageID 对账补。
      if (
        previous.length === next.length &&
        index === previous.length - 1 &&
        previous[index].clientMessageID &&
        previous[index].clientMessageID === next[index]?.clientMessageID
      ) {
        return Math.max(0, messageUnitCount(next[index]) - messageUnitCount(previous[index]));
      }
      return 0;
    }
    count += Math.max(0, messageUnitCount(next[index]) - messageUnitCount(previous[index]));
  }
  for (let index = previous.length; index < next.length; index += 1) {
    count += messageUnitCount(next[index]);
  }
  return count;
}

function messageUnitCount(turn: TranscriptTurnVM) {
  const sequenceUnits =
    turn.sequence?.reduce(
      (count, item) =>
        count + (item.kind === "guide" || hasAssistantMessageContent(item.assistant) ? 1 : 0),
      0,
    ) || 0;
  return (
    (turn.user ? 1 : 0) +
    (turn.compact ? 1 : 0) +
    (turn.assistant && hasAssistantMessageContent(turn.assistant) ? 1 : 0) +
    sequenceUnits
  );
}

function hasAssistantMessageContent(assistant: NonNullable<TranscriptTurnVM["assistant"]>) {
  if (assistant.kind === "phase") {
    return false;
  }
  if (assistant.kind === "live") {
    return Boolean(
      assistant.overlay.text.trim() || assistant.overlay.parts.length > 0 || assistant.overlay.error,
    );
  }
  return assistant.messages.some((message) => message.parts.some(contentPartHasVisibleOutput));
}

function contentPartHasVisibleOutput(part: ContentPart) {
  switch (part.type) {
    case "text":
    case "thought":
      return Boolean(part.text.trim());
    case "tool_use":
    case "tool_result":
      return true;
    case "attachment":
    case "local_folder":
    case "project_reference":
    case "ui_context":
    case "form_result":
      return false;
  }
}
