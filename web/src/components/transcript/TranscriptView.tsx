import { ArrowDown, CircleAlert } from "@/components/icons";
import { useMemo, useState, type ReactNode } from "react";

import { ChatColumn } from "@/components/ChatColumn";
import { Spinner } from "@/components/Spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useScopedSelectAll } from "@/hooks/useScopedSelectAll";
import { useI18n } from "@/i18n";
import type { TranscriptTurnReveal } from "@/state/transcriptRevealStore";

import { TranscriptList } from "./TranscriptList";
import { TranscriptNavigation } from "./TranscriptNavigation";
import { useSubagentResetHistory } from "./subagentReset";
import type {
  TranscriptDisplaySettings,
  TranscriptSearchState,
  TranscriptTurnVM,
  TurnDisclosureState,
} from "./types";

export function TranscriptView({
  disclosure,
  displaySettings,
  cloningMessageID,
  hasMoreHistory,
  hasItems,
  emptyState,
  isError,
  isFetchingNextPage,
  isLoading,
  isLoadingHistory,
  isPending,
  isRunning = false,
  jumpLatestSignal,
  onAssistantRevealComplete,
  onCloneMessage,
  onJumpLatest,
  onLatestChange,
  onLoadHistory,
  onNavigateTurn,
  onTurnRevealComplete,
  searchSlot,
  searchState,
  sessionID,
  showJumpLatest,
  token,
  turnReveal,
  turnRevealReady = true,
  turns,
}: {
  disclosure?: TurnDisclosureState;
  displaySettings?: TranscriptDisplaySettings;
  cloningMessageID?: string;
  hasMoreHistory: boolean;
  hasItems: boolean;
  emptyState?: ReactNode;
  isError: boolean;
  isFetchingNextPage: boolean;
  isLoading: boolean;
  isLoadingHistory: boolean;
  isPending: boolean;
  isRunning?: boolean;
  jumpLatestSignal: number;
  onAssistantRevealComplete?: (turnID: string) => void;
  onCloneMessage?: (messageID: string) => void;
  onJumpLatest: () => void;
  onLatestChange?: (isAtLatest: boolean) => void;
  onLoadHistory: () => Promise<unknown> | void;
  onNavigateTurn?: (turnID: string) => void;
  onTurnRevealComplete?: (serial: number) => void;
  searchSlot: "primary" | "split" | `workspace:${string}`;
  searchState: TranscriptSearchState;
  sessionID: string;
  showJumpLatest: boolean;
  token: string;
  turnReveal?: TranscriptTurnReveal;
  turnRevealReady?: boolean;
  turns: TranscriptTurnVM[];
}) {
  const { t } = useI18n();
  const [viewportNode, setViewportNode] = useState<HTMLDivElement | null>(null);
  const viewportTopInset = useMemo(() => {
    if (!viewportNode || isError) return 0;
    const style = viewportNode.ownerDocument.defaultView?.getComputedStyle(viewportNode);
    return Number.parseFloat(style?.getPropertyValue("--pudding-transcript-toolbar-inset") ?? "") || 0;
  }, [viewportNode, isError]);
  const [focusedTurnID, setFocusedTurnID] = useState<string>();
  useScopedSelectAll(viewportNode);
  const { visibleTurns, resetHistory, canLoadHistory } = useSubagentResetHistory(turns, sessionID, searchState.target?.turnID || turnReveal?.turnID);
  const jumpLatestLabel = t("transcript.jumpLatest");

  if (isPending) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground">
        <Spinner className="size-5" aria-label={t("common.loading")} />
      </div>
    );
  }

  if (!isLoading && !isError && !hasItems) {
    return emptyState ?? <div className="min-h-0 flex-1" />;
  }

  return (
    <div className="pudding-transcript-shell relative min-h-0 flex-1 overflow-hidden">
      <div
        ref={setViewportNode}
        className="pudding-transcript-viewport h-full overflow-x-hidden overflow-y-auto overscroll-none [contain:strict] [overflow-anchor:none]"
        data-select-all-scope="transcript"
        data-transcript-viewport
        data-transcript-load-error={isError || undefined}
      >
        <ChatColumn>
          {isError ? (
            <Alert className="mb-4 min-w-0" variant="destructive">
              <CircleAlert className="h-3.5 w-3.5" />
              <AlertDescription className="min-w-0 overflow-hidden break-words">{t("transcript.loadFailed")}</AlertDescription>
            </Alert>
          ) : null}
          <TranscriptList
            key={`${searchSlot}:${sessionID}`}
            disclosure={disclosure}
            displaySettings={displaySettings}
            cloningMessageID={cloningMessageID}
            hasMoreHistory={hasMoreHistory && canLoadHistory}
            resetHistory={resetHistory}
            isLoadingHistory={isLoadingHistory}
            jumpLatestSignal={jumpLatestSignal}
            onAssistantRevealComplete={onAssistantRevealComplete}
            onCloneMessage={onCloneMessage}
            onLatestChange={onLatestChange}
            onFocusTurnChange={setFocusedTurnID}
            onLoadHistory={onLoadHistory}
            onTurnRevealComplete={onTurnRevealComplete}
            scrollElement={viewportNode}
            searchSlot={searchSlot}
            searchState={searchState}
            sessionID={sessionID}
            token={token}
            turnReveal={turnReveal}
            turnRevealReady={turnRevealReady}
            turns={visibleTurns}
            viewportTopInset={viewportTopInset}
          />
        </ChatColumn>
      </div>
      {onNavigateTurn && hasItems ? (
        <TranscriptNavigation
          key={`${searchSlot}:${sessionID}`}
          token={token} sessionID={sessionID} turns={turns}
          focusedTurnID={focusedTurnID} requestedTurnID={turnReveal?.turnID} onNavigate={onNavigateTurn}
        />
      ) : null}
      {isFetchingNextPage ? (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-20 text-muted-foreground">
          <ChatColumn className="flex justify-center">
            <div className="rounded-full border border-border bg-card/90 px-2 py-1 shadow-sm">
              <Spinner className="size-3.5" aria-label={t("common.loading")} />
            </div>
          </ChatColumn>
        </div>
      ) : null}
      {showJumpLatest && hasItems ? (
        <div
          className="pudding-conversation-bottom-dock pointer-events-none absolute inset-x-0 z-20"
          style={{
            bottom:
              "calc(var(--pudding-composer-overlay-height, 0px) + var(--pudding-composer-bottom-dock-gap, 0.5rem) + var(--pudding-composer-bottom-dock-offset, 0px))",
          }}
        >
          <ChatColumn className="flex justify-center [padding-inline:var(--pudding-composer-bottom-dock-inline-safe)]">
            <Button
              aria-label={jumpLatestLabel}
              data-transcript-jump-latest
              data-running={isRunning || undefined}
              className="group/jump relative pointer-events-auto shrink-0 rounded-full border-0 bg-popover text-foreground shadow-[0_4px_14px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.08)] hover:bg-popover hover:shadow-[0_6px_18px_rgba(0,0,0,0.16),0_2px_4px_rgba(0,0,0,0.1)] dark:bg-popover dark:shadow-[0_4px_16px_rgba(0,0,0,0.5)] dark:ring-1 dark:ring-inset dark:ring-white/12 dark:hover:bg-popover dark:hover:ring-white/20"
              size="icon-lg"
              type="button"
              variant="ghost"
              onClick={onJumpLatest}
            >
              {isRunning ? (
                <>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none flex items-center justify-center gap-[3px] transition-opacity duration-150 group-hover/jump:opacity-0"
                  >
                    <span className="pudding-jump-wave-dot size-1 rounded-full bg-current" style={{ animationDelay: "-320ms" }} />
                    <span className="pudding-jump-wave-dot size-1 rounded-full bg-current" style={{ animationDelay: "-160ms" }} />
                    <span className="pudding-jump-wave-dot size-1 rounded-full bg-current" style={{ animationDelay: "0ms" }} />
                  </span>
                  <ArrowDown
                    className="pointer-events-none absolute size-[17px] opacity-0 transition-opacity duration-150 group-hover/jump:opacity-100"
                    strokeWidth={2.2}
                  />
                </>
              ) : (
                <ArrowDown className="size-[17px]" strokeWidth={2.2} />
              )}
            </Button>
          </ChatColumn>
        </div>
      ) : null}
    </div>
  );
}
