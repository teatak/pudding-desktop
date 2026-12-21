import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/lib/notifications";

import { cloneSessionAtMessage, getSettings, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { TranscriptView } from "@/components/transcript/TranscriptView";
import type { TranscriptSearchState } from "@/components/transcript/types";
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
  active: boolean;
  token: string;
  sessionID: string;
  sessionRunning?: boolean;
  searchSlot: "primary" | "split" | `workspace:${string}`;
  searchState: TranscriptSearchState;
  submitSignal?: number;
  emptyState?: ReactNode;
};

export function Transcript({
  active,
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
  const sessionIDRef = useRef(sessionID);
  sessionIDRef.current = sessionID;

  if (renderedSessionKey !== viewportKey) {
    setRenderedSessionKey(viewportKey);
    setIsAtLatest(useTranscriptViewportStore.getState().viewports[viewportKey]?.atLatest ?? true);
    setJumpLatestSignal(0);
  }
  const externalTurnReveal = useTranscriptTurnReveal(active ? sessionID : "");
  const [navigationReveal, setNavigationReveal] = useState<TranscriptTurnReveal>();
  const [preparedRevealSerial, setPreparedRevealSerial] = useState<number>();
  const navigationSerial = useRef(0);
  const turnReveal = navigationReveal?.sessionID === sessionID ? navigationReveal : externalTurnReveal;
  const { hasMoreHistory, isLoadingHistory, loadHistory, markAssistantRevealed, revealTurn, transcript, turnsQuery } =
    useTranscriptData({
      active,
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
    if (submitSignal > 0) {
      moveToLatest();
    }
  }, [moveToLatest, submitSignal]);

  const handleLatestChange = useCallback((next: boolean) => {
    setIsAtLatest(next);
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
      isRunning={Boolean(sessionRunning)}
      jumpLatestSignal={jumpLatestSignal}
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
