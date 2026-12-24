import { CircleAlert, CircleGauge, Split } from "@/components/icons";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { useIsMutating } from "@tanstack/react-query";

import type { Message } from "@/api/client";
import { PhaseDot } from "@/components/PhaseDot";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { useCompactSession } from "@/hooks/useCompactSession";
import { compactErrorMessage } from "@/lib/compactError";
import { isTurnPhaseActive, useOverlayStore, type CompactRun, type TurnPhaseState } from "@/state/overlayStore";

import { MessageMeta } from "./MessageMeta";
import {
  assistantTextFromMessages,
  isComposerOnlyPart,
  isToolActivityPhase,
  mergeHostToolParts,
  mergeLiveParts,
  partsFromMessages,
  partsFromOverlay,
  TurnParts,
} from "./TurnParts";
import { TranscriptActivityLabel, TranscriptDisclosure } from "./TranscriptDisclosure";
import { compactLiveOutput, isCompactMessage, splitCompactMessages } from "./compactOutput";
import type { AssistantOutputVM, TurnDisclosureState } from "./types";
import type { TranscriptDisplaySettings } from "./types";

export const AssistantOutput = memo(function AssistantOutput({
  assistant,
  disclosure,
  disclosureRootKey,
  displaySettings,
  onContentGrow,
  onRevealComplete,
  sessionID,
  token,
}: {
  assistant: AssistantOutputVM;
  disclosure?: TurnDisclosureState;
  disclosureRootKey: string;
  displaySettings?: TranscriptDisplaySettings;
  onContentGrow?: () => void;
  onRevealComplete?: (turnID: string) => void;
  sessionID: string;
  token: string;
}) {
  if (assistant.kind === "canonical") {
    return <CanonicalAssistantOutput assistant={assistant} disclosure={disclosure} disclosureRootKey={disclosureRootKey} displaySettings={displaySettings} sessionID={sessionID} token={token} />;
  }
  if (assistant.kind === "live") {
    return (
      <LiveAssistantOutput
        assistant={assistant}
        disclosure={disclosure}
        disclosureRootKey={disclosureRootKey}
        displaySettings={displaySettings}
        sessionID={sessionID}
        token={token}
        onContentGrow={onContentGrow}
        onRevealComplete={onRevealComplete}
      />
    );
  }
  return <AssistantPhaseItem phase={assistant.phase} />;
});

function CanonicalAssistantOutput({
  assistant,
  disclosure,
  disclosureRootKey,
  displaySettings,
  sessionID,
  token,
}: {
  assistant: Extract<AssistantOutputVM, { kind: "canonical" }>;
  disclosure?: TurnDisclosureState;
  disclosureRootKey: string;
  displaySettings?: TranscriptDisplaySettings;
  sessionID: string;
  token: string;
}) {
  const groups = useMemo(() => splitCompactMessages(assistant.messages), [assistant.messages]);
  return (
    <div className="group flex min-w-0 flex-col" data-transcript-message-role="assistant">
      <div className="selectable-text min-w-0 text-sm leading-6">
        {groups.map((messages) => isCompactMessage(messages[0]) ? (
          <CompactMarker key={messages[0].id} message={messages[0]} sessionID={sessionID} showSummary={displaySettings?.showCompactSummary ?? true} summaryText={assistantTextFromMessages(messages)} />
        ) : (
          <TurnParts key={messages[0].id} disclosure={disclosure} disclosureRootKey={disclosureRootKey} displaySettings={displaySettings} parts={partsFromMessages(messages, assistant.turnStatus)} sessionID={sessionID} token={token} turnStatus={assistant.turnStatus} />
        ))}
      </div>
    </div>
  );
}

export function AssistantOutputMeta({
  assistant,
  cloningMessageID,
  onCloneMessage,
}: {
  assistant: AssistantOutputVM;
  cloningMessageID?: string;
  onCloneMessage?: (messageID: string) => void;
}) {
  const { t } = useI18n();
  if (assistant.kind !== "canonical" || assistant.messages.every(isCompactMessage)) {
    return null;
  }
  const lastMessage = assistant.messages[assistant.messages.length - 1];
  if (!lastMessage) {
    return null;
  }
  return (
    <MessageMeta
      createdAt={lastMessage.createdAt}
      hoverGroup="assistant-turn"
      model={assistant.model}
      text={assistantTextFromMessages(assistant.messages)}
      trailingActions={
        onCloneMessage ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={t("transcript.cloneToNewChat")}
                className="pudding-round-action size-6 bg-transparent active:translate-y-0"
                data-slot="button"
                disabled={Boolean(cloningMessageID)}
                size="icon-xs"
                tabIndex={-1}
                type="button"
                variant="ghost"
                onClick={() => onCloneMessage(lastMessage.id)}
              >
                {cloningMessageID === lastMessage.id ? <Spinner className="size-3" /> : <Split className="size-3 rotate-90" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("transcript.cloneToNewChat")}</TooltipContent>
          </Tooltip>
        ) : null
      }
    />
  );
}

function CompactMarker({ message, sessionID, showSummary, summaryText }: { message: Message; sessionID: string; showSummary: boolean; summaryText: string }) {
  const { t } = useI18n();
  const compact = compactMetadata(message);
  const sourceCount = compact?.source_message_ids?.length || 0;
  const tailCount = compact?.tail_message_ids?.length || 0;
  const sourceTurnCount = compact?.source_turn_count || 0;
  const tailTurnCount = compact?.tail_turn_count || 0;
  const statsText =
    sourceTurnCount > 0 && tailTurnCount > 0
      ? t("transcript.compactStatsTurns")
          .replace("{source}", String(sourceTurnCount))
          .replace("{tail}", String(tailTurnCount))
      : t("transcript.compactStats")
          .replace("{source}", String(sourceCount))
          .replace("{tail}", String(tailCount));
  const summaryAvailable = showSummary && Boolean(summaryText.trim());
  const before = compact?.before_input_estimate || 0;
  const after = compact?.after_input_estimate || 0;
  const budget = compact?.input_budget || 0;
  const hasEstimate = before > 0 && after > 0;
  const overBudget = budget > 0 && after > budget;
  const savingsText = hasEstimate ? t("transcript.compactSavings")
    .replace("{saved}", (before - after).toLocaleString())
    .replace("{percent}", String(Math.round((before - after) / before * 100))) : statsText;
  return (
    <div className="selectable-text" data-compact-message-id={message.id}>
      <TranscriptDisclosure
        icon={<CircleGauge className="size-3.5" />}
        summary={savingsText}
        title={t(overBudget ? "transcript.compactOverBudget" : "transcript.compactMark")}
      >
        {summaryAvailable || hasEstimate ? (
          <div className="pudding-transcript-card min-w-0 max-w-full overflow-hidden p-2 text-foreground/80">
            {hasEstimate ? <p>{t("transcript.compactInputEstimate").replace("{before}", before.toLocaleString()).replace("{after}", after.toLocaleString())} · {statsText}</p> : null}
            {overBudget ? <p>{t("transcript.compactBudgetDetail").replace("{limit}", budget.toLocaleString())}</p> : null}
            {summaryAvailable ? <TurnParts disclosureRootKey={message.id} parts={partsFromMessages([message])} sessionID={sessionID} token="" /> : null}
          </div>
        ) : null}
      </TranscriptDisclosure>
    </div>
  );
}

export function CompactRunMarker({ run, token }: { run: CompactRun; token: string }) {
  const { t } = useI18n();
  const compact = useCompactSession(token);
  const retrying = useRef(false);
  const running = useOverlayStore((state) => Boolean(state.runningTurns[run.sessionID]));
  const modelSettingsPending = useIsMutating({ mutationKey: ["session-model-settings", run.sessionID], exact: true }) > 0;
  const noGain = run.error?.code === "compact_not_reduced";
  return (
    <div className="selectable-text" data-compact-run-id={run.clientMessageID}>
      <TranscriptDisclosure
        icon={noGain ? <CircleGauge /> : run.error ? <CircleAlert /> : <Spinner />}
        iconClassName={run.error && !noGain ? "text-destructive/70" : undefined}
        shimmerTitle={!run.error}
        title={t(noGain ? "composer.compactNoGain" : run.error ? "composer.compactFailed" : "transcript.compactRunning")}
        action={run.error ? <>
          <Button type="button" size="xs" variant="ghost" disabled={compact.isPending || running || modelSettingsPending}
            onClick={() => {
              const current = useOverlayStore.getState().compactRuns[run.sessionID];
              if (retrying.current || current?.clientMessageID !== run.clientMessageID || !current.error) return;
              retrying.current = true;
              compact.mutate({ sessionID: run.sessionID, clientMessageID: run.clientMessageID, hint: run.hint || "" }, {
                onSettled: () => { retrying.current = false; },
              });
            }}>{t("common.retry")}</Button>
          <Button type="button" size="xs" variant="ghost" disabled={compact.isPending}
            onClick={() => {
              const current = useOverlayStore.getState().compactRuns[run.sessionID];
              if (!retrying.current && current?.clientMessageID === run.clientMessageID && current.error) {
                useOverlayStore.getState().finishCompactRun(run.sessionID, run.clientMessageID);
              }
            }}>{t("common.cancel")}</Button>
        </> : undefined}
      >
        {run.error ? <div className={`pudding-transcript-card whitespace-pre-wrap break-words p-2 ${noGain ? "text-foreground/80" : "text-destructive/80"}`} role={noGain ? "status" : "alert"}>{run.error.status ? `HTTP ${run.error.status}\n` : ""}{compactErrorMessage(run.error, t)}</div> : null}
      </TranscriptDisclosure>
    </div>
  );
}

type CompactMetadata = {
  source_message_ids?: string[];
  source_turn_count?: number;
  tail_message_ids?: string[];
  tail_turn_count?: number;
  before_input_estimate?: number;
  after_input_estimate?: number;
  input_budget?: number;
};

function compactMetadata(message: Message): CompactMetadata | null {
  const meta = message.metadata;
  if (!meta || typeof meta !== "object" || !("compact" in meta)) {
    return null;
  }
  const compact = (meta as { compact?: unknown }).compact;
  if (!compact || typeof compact !== "object") {
    return null;
  }
  return compact as CompactMetadata;
}

function LiveAssistantOutput({
  assistant,
  disclosure,
  disclosureRootKey,
  displaySettings,
  onContentGrow,
  onRevealComplete,
  sessionID,
  token,
}: {
  assistant: Extract<AssistantOutputVM, { kind: "live" }>;
  disclosure?: TurnDisclosureState;
  disclosureRootKey: string;
  displaySettings?: TranscriptDisplaySettings;
  onContentGrow?: () => void;
  onRevealComplete?: (turnID: string) => void;
  sessionID: string;
  token: string;
}) {
  const projection = useMemo(() => compactLiveOutput(assistant.messages || [], assistant.overlay), [assistant.messages, assistant.overlay]);
  const { overlay } = projection;
  const { phase } = assistant;
  const streaming = overlay.status === "streaming";
  const text = overlay.text;
  const hasVisibleText = text.trim().length > 0;
  const hasThoughtPart = overlay.parts.some((part) => part.type === "thought");
  const hasToolPart = overlay.parts.some((part) => part.type === "tool");
  const activePhaseName: TurnPhaseState["phase"] | undefined =
    !streaming || assistant.canonicalReady
      ? undefined
      : phase && isTurnPhaseActive(phase)
        ? phase.phase
        : hasVisibleText
          ? "streaming_text"
          : hasThoughtPart
            ? "thinking"
            : hasToolPart
              ? "streaming_tool_args"
              : "awaiting_model";
  const visibleActivePhaseName = activePhaseName;
  const saved = useMemo(
    () => partsFromMessages(assistant.messages?.slice(projection.messages.length) ?? []),
    [assistant.messages, projection.messages.length],
  );
  const parts = useMemo(() => {
    const live = partsFromOverlay(overlay, text, visibleActivePhaseName, assistant.messages);
    return mergeHostToolParts(mergeLiveParts(saved, live));
  }, [overlay, text, visibleActivePhaseName, assistant.messages, saved]);
  const visibleParts = useMemo(() => parts.filter((part) => !isComposerOnlyPart(part)), [parts]);
  const lastVisiblePart = visibleParts.at(-1);
  const hasVisibleActiveText = lastVisiblePart?.type === "text" ? lastVisiblePart.text.trim().length > 0 : hasVisibleText;
  const hasRenderedContent = projection.messages.length > 0 || visibleParts.length > 0;
  const phaseCarriedByPart =
    (visibleActivePhaseName === "thinking" && visibleParts.some((part) => part.type === "thought")) ||
    (isToolActivityPhase(visibleActivePhaseName) && visibleParts.some((part) => part.type === "tool_use" && part.active));
  const rawFooterPhaseName = phaseCarriedByPart
    ? undefined
    : visibleActivePhaseName === "streaming_text"
      ? (hasVisibleActiveText ? undefined : "awaiting_model")
      : visibleActivePhaseName;
  const suppressProcessingFooter =
    hasRenderedContent &&
    (rawFooterPhaseName === "awaiting_followup" ||
      rawFooterPhaseName === "executing_tool" ||
      (rawFooterPhaseName === "awaiting_model" && phase?.activity !== "steering"));
  const footerPhaseName = suppressProcessingFooter ? undefined : rawFooterPhaseName;
  const footerPhase =
    footerPhaseName && phase
      ? { ...phase, phase: footerPhaseName }
      : footerPhaseName
        ? { phase: footerPhaseName, sessionID: overlay.sessionID, turnID: overlay.turnID, updatedAt: "" }
        : undefined;

  useLayoutEffect(() => {
    onContentGrow?.();
  }, [overlay.parts, text, projection.messages, onContentGrow]);
  useLayoutEffect(() => {
    const waitingForCanonical =
      overlay.status !== "streaming" && Boolean(overlay.assistantMessageID) && !assistant.canonicalReady;
    if (streaming || overlay.revealed || text !== overlay.text || waitingForCanonical) {
      return;
    }
    onRevealComplete?.(overlay.turnID);
  }, [
    assistant.canonicalReady,
    onRevealComplete,
    overlay.assistantMessageID,
    overlay.revealed,
    overlay.status,
    overlay.text,
    overlay.turnID,
    streaming,
    text,
  ]);

  return (
    <div className="selectable-text min-w-0 text-sm leading-6">
      {projection.messages.length > 0 ? (
        <CanonicalAssistantOutput assistant={{ kind: "canonical", messages: projection.messages }} disclosure={disclosure} disclosureRootKey={disclosureRootKey} displaySettings={displaySettings} sessionID={sessionID} token={token} />
      ) : null}
      <div className="min-w-0">
        {parts.length > 0 ? <TurnParts disclosure={disclosure} disclosureRootKey={disclosureRootKey} displaySettings={displaySettings} parts={parts} sessionID={sessionID} token={token} /> : null}
      </div>
      {footerPhase ? <AssistantPhaseItem phase={footerPhase} /> : null}
    </div>
  );
}

function AssistantPhaseItem({ phase }: { phase: TurnPhaseState }) {
  const { t } = useI18n();
  // Pending approvals are presented in the composer.
  if (phase.phase === "awaiting_approval") return null;
  return (
    <div data-turn-phase={phase.phase} className="grid h-6 w-full grid-cols-[0.75rem_auto] items-center gap-1 text-xs text-muted-foreground">
      <span className="relative z-[1] inline-flex h-6 w-3 shrink-0 items-center justify-center opacity-90">
        <PhaseDot phase={phase.phase} />
      </span>
      <TranscriptActivityLabel active={isTurnPhaseActive(phase)} className="flex w-fit min-w-0 items-center gap-1.5">
        <span className="shrink-0 text-muted-foreground/70">{phaseLabel(phase, t)}</span>
      </TranscriptActivityLabel>
    </div>
  );
}

function phaseLabel(phase: TurnPhaseState, t: (key: string) => string) {
  switch (phase.phase) {
    case "submitting":
      return t("transcript.phaseSubmitting");
    case "awaiting_model":
      return t(phase.activity === "steering" ? "transcript.phaseSteering" : "session.processing");
    case "compacting":
      return t("transcript.compactRunning");
    case "thinking":
      return t("transcript.thinking");
    case "streaming_tool_args":
      return t("transcript.toolReadingArgs");
    case "executing_tool":
      return t("transcript.toolRunning");
    case "awaiting_followup":
      return t("session.processing");
    case "error":
      return t("transcript.toolFailed");
    case "cancelled":
      return t("transcript.interrupted");
    case "streaming_text":
    default:
      return "";
  }
}
