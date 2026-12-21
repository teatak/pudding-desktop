import { Phone } from "lucide-react";
import { z } from "zod";
import { useShallow } from "zustand/react/shallow";
import { callDuration, useAssistantLive } from "@/state/assistantLiveStore";
import { LiveTasks } from "@/components/assistant/AssistantLive";
import { memo, useLayoutEffect, useState } from "react";

import { useI18n } from "@/i18n";
import { ExternalAgentIcon } from "@/components/ExternalAgentIcon";
import { ChevronRight, Info, RotateCcw } from "@/components/icons";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatExternalAgentDisplayName, isExternalAgentTurn, readExternalAgentTask } from "@/mcp/externalAgent";
import { RetryTurnButton } from "./RetryTurnButton";
import { TranscriptDisclosure } from "./TranscriptDisclosure";
import { errorFromTurn, TurnErrorRow } from "./TurnErrorRow";

import { AssistantOutput, AssistantOutputMeta, CompactRunMarker } from "./AssistantOutput";
import { TurnFileChanges } from "./TurnFileChanges";
import { TurnHeader } from "./TurnHeader";
import { ToolAttachmentMediaPreview } from "./TurnParts";
import { TurnPlanCard } from "./TurnPlanCard";
import { extractTurnPlan } from "./turnPlan";
import { assistantDisclosureKey, type TranscriptDisplaySettings, type TranscriptTurnVM, type TurnDisclosureState } from "./types";
import { UserInput } from "./UserInput";
import { WidgetNotificationCard } from "./WidgetNotificationCard";
import { Button } from "@/components/ui/button";
import type { SubagentResetHistory } from "./subagentReset";

const callRecord = z.object({ assistantCall: z.object({
  pending: z.boolean().optional(),
  summary: z.string().optional(), excerpt: z.string().optional(), assistantName: z.string().optional(),
  transcript: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string() })).optional(),
  seconds: z.number().nonnegative(), requests: z.array(z.string()).nullish(), turnIDs: z.array(z.string()).nullish(),
}) });

function PendingCallLabel({ sessionID, callID }: { sessionID: string; callID?: string }) {
  const { t } = useI18n();
  const current = useAssistantLive(useShallow(({ call }) =>
    call?.sessionID === sessionID && call.state.id === callID
      ? { phase: call.state.phase, seconds: call.state.seconds } : null));
  if (current?.phase === "summarizing") return <span role="status">{t("live.summarizing")}</span>;
  if (current?.phase !== "connected" && current?.phase !== "reconnecting") {
    return <><Phone className="size-3.5" />{t("live.call")}</>;
  }
  return <Button type="button" variant="ghost" size="sm" className="pudding-round-action -mx-2 gap-2" aria-label={t("live.expand")}
    onClick={() => useAssistantLive.setState({ compact: false })}>
    <Phone className="size-3.5 text-success" />
    {current.phase === "reconnecting" ? t("live.reconnecting") : t("live.call")} · {callDuration(current.seconds)}
  </Button>;
}

function AssistantCallRecord({ call, token, sessionID, turn }: {
  call: z.infer<typeof callRecord>["assistantCall"]; token: string; sessionID: string; turn: TranscriptTurnVM;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const captures = turn.assistant?.kind === "canonical" ? turn.assistant.messages.flatMap(message =>
    message.parts.flatMap(part => part.type === "tool_result" && part.ok &&
      (part.name === "builtin_camera_capture" || part.name === "builtin_desktop_screenshot") ? part.attachments ?? [] : [])) : [];
  const digest = call.summary || call.excerpt;
  const hasDetails = Boolean(digest || call.requests?.length || call.transcript?.length || call.turnIDs?.length);
  const label = <span className="inline-flex items-center gap-2 py-1 text-sm tabular-nums text-muted-foreground">
    {call.pending ? <PendingCallLabel sessionID={sessionID} callID={turn.user?.clientMessageID} />
      : <><Phone className="size-3.5" />{t("live.call")} · {callDuration(call.seconds)}</>}
    {hasDetails && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-200 ease-out group-open/call:rotate-90" />}
  </span>;
  const header = !hasDetails ? label : <details className="group/call" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer list-none text-muted-foreground [&::-webkit-details-marker]:hidden">
      {label}
      {digest && <span data-transcript-message-text className="selectable-text block cursor-text pb-2 text-sm whitespace-pre-line text-foreground wrap-anywhere"
        onClick={event => {
          // A drag over the digest also clicks the native disclosure in Chromium.
          const selection = window.getSelection();
          if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) event.preventDefault();
        }}>
        {call.excerpt && <span className="mr-2 text-xs text-muted-foreground">{t("live.excerpt")}</span>}{digest}
      </span>}
    </summary>
    {!!call.requests?.length && <>
      <p className="pt-1 text-xs font-medium text-muted-foreground">{t("live.requests")}</p>
      <ul data-transcript-message-text className="selectable-text list-disc space-y-1 py-2 pl-4 text-sm">{call.requests.map((request, i) => <li key={i}>{request}</li>)}</ul>
    </>}
    {open && !!call.transcript?.length && <div data-transcript-message-text className="selectable-text max-h-64 space-y-2 overflow-y-auto border-t py-3 text-sm">
      <p className="text-xs font-medium text-muted-foreground">{t("live.transcript")}</p>
      {call.transcript.map(({ role, text }, index) => <p key={index} className="whitespace-pre-wrap wrap-anywhere">
        <span className="mr-1 text-xs text-muted-foreground">{role === "user" ? t("live.you") : call.assistantName || t("assistant.defaultName")}{" "}</span>{text}
      </p>)}
    </div>}
    {open && !!call.turnIDs?.length && <LiveTasks token={token} sessionID={sessionID} turnIDs={call.turnIDs} />}
  </details>;
  return <div className="min-w-0 rounded-xl border px-4 py-2">
    {header}
    {captures.length > 0 && <ToolAttachmentMediaPreview token={token} attachments={captures} imageVariant="call" />}
  </div>;
}

function ExternalAgentTaskCard({ text, metadata, messageID }: { text: string; metadata?: unknown; messageID?: string }) {
  const { name, title, iconPNGBase64, task } = readExternalAgentTask(text, metadata);
  const label = formatExternalAgentDisplayName(name, title);
  return (
    <article
      className="selectable-text grid min-w-0 grid-cols-[18px_minmax(0,1fr)] items-start gap-1 pr-1 text-[13px] leading-6"
      data-transcript-message-role="user"
      data-transcript-message-id={messageID}
    >
      <span className="flex h-6 items-center" aria-hidden="true"><ExternalAgentIcon pngBase64={iconPNGBase64} /></span>
      <p className="min-w-0 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
        {label && <><span className="font-medium text-foreground/75" title={name}>{label}</span>{"  "}</>}
        {task}
      </p>
    </article>
  );
}

function ModelSwitchNotice({ change, contextDetail }: {
  change: NonNullable<TranscriptTurnVM["modelSwitch"]>;
  contextDetail?: string;
}) {
  const { t } = useI18n();
  const detail = contextDetail ?? t("transcript.modelSwitchHint");
  return (
    <div role="note" className="my-1 flex min-w-0 items-center gap-2 text-xs leading-5 text-muted-foreground sm:gap-3">
      <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 text-center [overflow-wrap:anywhere]">{t("transcript.modelSwitched", change)}</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={detail} className="pudding-round-action shrink-0 text-muted-foreground">
              <Info aria-hidden="true" className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" className="text-center">{detail}</TooltipContent>
        </Tooltip>
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
    </div>
  );
}

function TranscriptTurnView({
  cloningMessageID,
  disclosure,
  displaySettings,
  onAssistantContentGrow,
  onAssistantRevealComplete,
  onCloneMessage,
  revealTurnID,
  sessionID,
  token,
  turn,
  resetHistory,
}: {
  cloningMessageID?: string;
  disclosure?: TurnDisclosureState;
  displaySettings?: TranscriptDisplaySettings;
  onAssistantContentGrow?: () => void;
  onAssistantRevealComplete?: (turnID: string) => void;
  onCloneMessage?: (messageID: string) => void;
  revealTurnID?: string;
  sessionID: string;
  token: string;
  turn: TranscriptTurnVM;
  resetHistory?: SubagentResetHistory;
}) {
  const { t } = useI18n();
  const context = turn.localAgentContext;
  const contextNotice = context && t(`transcript.localAgentContext.${context.reason}`, { agent: context.agent });
  const hasPreviousOutput = Boolean(turn.previousAttempts?.some((attempt) =>
    (attempt.assistant?.kind === "canonical" && attempt.assistant.messages.length > 0) ||
    attempt.sequence?.some((item) => item.kind === "assistant") ||
    attempt.fileChanges?.length,
  ));
  const [historyOpen, setHistoryOpen] = useState(hasPreviousOutput);
  const revealHistory = Boolean(revealTurnID && turn.previousAttempts?.some((attempt) => attempt.turnID === revealTurnID));
  useLayoutEffect(() => { if (revealHistory || hasPreviousOutput) setHistoryOpen(true); }, [revealHistory, revealTurnID, hasPreviousOutput]);
  const anchorTurnID = turn.anchorID || turn.turnID || turn.key;
  const assistantTurnID = turn.turnID || turn.key;
  const primaryAssistantDisclosureRootKey = `${assistantTurnID}:${assistantDisclosureKey({
    clientMessageID: turn.clientMessageID,
    turnID: assistantTurnID,
  })}`;
  const sequenceAssistants = turn.sequence?.filter((item) => item.kind === "assistant").map((item) => item.assistant) || [];
  const metaAssistant = sequenceAssistants.at(-1) || turn.assistant;
  const turnPlan = extractTurnPlan(turn);
  const showTurnPlan = turn.header?.status === "running" && Boolean(turnPlan);
  const error = errorFromTurn(turn);
  const hasHistory = Boolean(turn.previousAttempts?.length);
  const detailsLabel = t("transcript.retryCount").replace("{count}", String(turn.previousAttempts?.length || 0));
  const external = isExternalAgentTurn(turn.clientMessageID);
  const retryAction = !external && turn.canRetry && turn.turnID ? <RetryTurnButton key={turn.turnID} sessionID={sessionID} turnID={turn.turnID} token={token} /> : null;
  const actions = hasHistory ? (
    <div className="min-w-0" data-turn-actions data-retry-disclosure>
      <TranscriptDisclosure
        contentClassName="py-0"
        icon={<RotateCcw />}
        title={detailsLabel}
        action={retryAction}
        open={historyOpen}
        onSummaryClick={(event) => { event.preventDefault(); setHistoryOpen((open) => !open); }}
        onSummaryKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setHistoryOpen((open) => !open);
          }
        }}
      >
        <div className="min-w-0" data-turn-details data-retry-history>
          {turn.previousAttempts?.map((attempt) => (
            <TranscriptTurnView
              key={attempt.turnID}
              cloningMessageID={cloningMessageID}
              disclosure={disclosure}
              displaySettings={displaySettings}
              onAssistantContentGrow={onAssistantContentGrow}
              onAssistantRevealComplete={onAssistantRevealComplete}
              onCloneMessage={onCloneMessage}
              revealTurnID={revealTurnID}
              sessionID={sessionID}
              token={token}
              turn={attempt}
            />
          ))}
        </div>
      </TranscriptDisclosure>
    </div>
  ) : error ? null : retryAction;
  const currentError = error ? (
    <div className="min-w-0" data-current-turn-error data-turn-actions={!hasHistory ? "" : undefined}>
      <TurnErrorRow key={turn.turnID} turn={turn} action={hasHistory ? undefined : retryAction} />
    </div>
  ) : null;
  if (turn.user?.metadata) {
    const record = callRecord.safeParse(turn.user.metadata);
    if (record.success) return <div className="pudding-transcript-turn" data-transcript-turn-id={anchorTurnID}>
      <AssistantCallRecord token={token} sessionID={sessionID} turn={turn} call={record.data.assistantCall} />
    </div>;
  }
  if (turn.contextReset) {
    const history = resetHistory?.turnID === turn.turnID ? resetHistory : undefined;
    return <div className="pudding-transcript-turn min-w-0 border-t border-border/50 py-2 text-xs text-muted-foreground"
      data-transcript-turn-id={anchorTurnID} data-subagent-context-reset={turn.contextReset.messageID}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span>{t("collaboration.resetBoundary")}</span>
        {history ? <Button type="button" variant="ghost" size="xs" aria-expanded={history.expanded}
          disabled={history.navigatingHistory} onClick={history.toggle}>
          {t(history.expanded ? "collaboration.hideResetHistory" : "collaboration.showResetHistory")}
        </Button> : null}
      </div>
      <p className="mt-1 leading-5">{t("collaboration.resetHint")}</p>
    </div>;
  }
  return (
    <div className="pudding-transcript-turn grid min-w-0 gap-3" data-transcript-turn-id={anchorTurnID} data-transcript-attempt-id={turn.turnID}>
      {turn.widgetNotification && <WidgetNotificationCard event={turn.widgetNotification} token={token} sessionID={sessionID} disclosure={disclosure} />}
      {turn.user && (external ? (
        <ExternalAgentTaskCard messageID={turn.user.messageID} metadata={turn.user.metadata} text={turn.user.text} />
      ) : (
        <div className="min-w-0">
          <UserInput
            disclosure={disclosure}
            disclosureKey={`${turn.key}:user`}
            token={token}
            user={turn.user}
          />
        </div>
      ))}
      {turn.modelSwitch ? (
        <ModelSwitchNotice change={turn.modelSwitch} contextDetail={contextNotice} />
      ) : contextNotice ? (
        <p role="note" data-local-agent-context={context.reason} className="text-xs leading-5 text-muted-foreground">
          {contextNotice}
        </p>
      ) : null}
      {turn.assistant || turn.sequence?.length || turn.fileChanges?.length || metaAssistant || turn.compact || turn.header || showTurnPlan ? (
        <div className="group/assistant-turn grid min-w-0 gap-1.5">
          {turn.header ? <TurnHeader header={turn.header} /> : null}
          <TurnPlanCard plan={turnPlan} visible={showTurnPlan} />
          {actions}
          {turn.assistant ? (
            <div className="min-w-0" data-transcript-ai-anchor={anchorTurnID}>
              <AssistantOutput
                assistant={turn.assistant}
                disclosure={disclosure}
                disclosureRootKey={primaryAssistantDisclosureRootKey}
                displaySettings={displaySettings}
                sessionID={sessionID}
                token={token}
                onContentGrow={onAssistantContentGrow}
                onRevealComplete={onAssistantRevealComplete}
              />
              {turn.assistant === metaAssistant ? currentError : null}
            </div>
          ) : null}
          {turn.sequence?.map((item) =>
            item.kind === "guide" ? (
              <div key={item.key} className="min-w-0" aria-label={item.user.pending ? undefined : t("transcript.guided")}>
                <UserInput
                  disclosure={disclosure}
                  disclosureKey={`${turn.key}:${item.key}:user`}
                  token={token}
                  user={item.user}
                />
              </div>
            ) : (
              <div key={item.key} className="min-w-0" data-transcript-ai-anchor={anchorTurnID}>
                <AssistantOutput
                  assistant={item.assistant}
                  disclosure={disclosure}
                  disclosureRootKey={`${assistantTurnID}:${item.key}`}
                  displaySettings={displaySettings}
                  sessionID={sessionID}
                  token={token}
                  onContentGrow={onAssistantContentGrow}
                  onRevealComplete={onAssistantRevealComplete}
                />
                {item.assistant === metaAssistant ? currentError : null}
              </div>
            ),
          )}
          {turn.turnID && turn.fileChanges?.length ? (
            <TurnFileChanges
              changes={turn.fileChanges}
              fileChangeState={turn.fileChangeState}
              fileChangeRevision={turn.fileChangeRevision}
              sessionID={sessionID}
              token={token}
              turnID={turn.turnID}
            />
          ) : null}
          {metaAssistant ? (
            <AssistantOutputMeta
              assistant={metaAssistant}
              cloningMessageID={cloningMessageID}
              onCloneMessage={onCloneMessage}
            />
          ) : null}
          {turn.compact ? (
            <div className="min-w-0" data-transcript-ai-anchor={anchorTurnID}>
              <CompactRunMarker run={turn.compact} token={token} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export const TranscriptTurn = memo(TranscriptTurnView, (previous, next) => {
  return (
    previous.cloningMessageID === next.cloningMessageID &&
    previous.disclosure === next.disclosure &&
    previous.displaySettings === next.displaySettings &&
    previous.onAssistantContentGrow === next.onAssistantContentGrow &&
    previous.onAssistantRevealComplete === next.onAssistantRevealComplete &&
    previous.onCloneMessage === next.onCloneMessage &&
    previous.revealTurnID === next.revealTurnID &&
    previous.resetHistory === next.resetHistory &&
    previous.sessionID === next.sessionID &&
    previous.token === next.token &&
    transcriptTurnEqual(previous.turn, next.turn)
  );
});

function transcriptTurnEqual(previous: TranscriptTurnVM, next: TranscriptTurnVM) {
  if (previous === next) {
    return true;
  }
  return (
    previous.key === next.key &&
    previous.anchorID === next.anchorID &&
    previous.kind === next.kind &&
    previous.turnID === next.turnID &&
    previous.clientMessageID === next.clientMessageID &&
    previous.canRetry === next.canRetry &&
    previous.contextReset?.messageID === next.contextReset?.messageID &&
    previous.modelSwitch?.from === next.modelSwitch?.from &&
    previous.modelSwitch?.to === next.modelSwitch?.to &&
    previous.localAgentContext?.reason === next.localAgentContext?.reason &&
    previous.localAgentContext?.agent === next.localAgentContext?.agent &&
    previous.widgetNotification === next.widgetNotification &&
    previous.previousAttempts === next.previousAttempts &&
    previous.header?.startedAt === next.header?.startedAt &&
    previous.header?.endedAt === next.header?.endedAt &&
    previous.header?.status === next.header?.status &&
    previous.fileChanges === next.fileChanges &&
    previous.fileChangeState === next.fileChangeState &&
    previous.fileChangeRevision === next.fileChangeRevision &&
    compactEqual(previous.compact, next.compact) &&
    userEqual(previous.user, next.user) &&
    assistantEqual(previous.assistant, next.assistant) &&
    sequenceEqual(previous.sequence, next.sequence)
  );
}

function sequenceEqual(previous: TranscriptTurnVM["sequence"], next: TranscriptTurnVM["sequence"]) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next || previous.length !== next.length) {
    return false;
  }
  return previous.every((item, index) => {
    const other = next[index];
    if (!other || item.key !== other.key || item.kind !== other.kind) {
      return false;
    }
    if (item.kind === "guide" && other.kind === "guide") {
      return userEqual(item.user, other.user);
    }
    if (item.kind === "assistant" && other.kind === "assistant") {
      return assistantEqual(item.assistant, other.assistant);
    }
    return false;
  });
}

function compactEqual(previous: TranscriptTurnVM["compact"], next: TranscriptTurnVM["compact"]) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next) {
    return false;
  }
  return (
    previous.sessionID === next.sessionID &&
    previous.clientMessageID === next.clientMessageID &&
    previous.startedAt === next.startedAt &&
    previous.error === next.error
  );
}

function userEqual(previous: TranscriptTurnVM["user"], next: TranscriptTurnVM["user"]) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next) {
    return false;
  }
  return (
    previous.metadata === next.metadata &&
    previous.clientMessageID === next.clientMessageID &&
    previous.createdAt === next.createdAt &&
    previous.interrupted === next.interrupted &&
    previous.failedMessage === next.failedMessage &&
    previous.pending === next.pending &&
    previous.status === next.status &&
    previous.text === next.text &&
    partsEqual(previous.parts, next.parts) &&
    attachmentsEqual(previous.attachments, next.attachments) &&
    localFoldersEqual(previous.localFolders, next.localFolders) &&
    projectReferencesEqual(previous.projectReferences, next.projectReferences)
  );
}

function partsEqual(previous: NonNullable<TranscriptTurnVM["user"]>["parts"], next: NonNullable<TranscriptTurnVM["user"]>["parts"]) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next) {
    return false;
  }
  if (previous.length !== next.length) {
    return false;
  }
  return previous.every((part, index) => {
    const other = next[index];
    if (part.type !== other.type) {
      return false;
    }
    if (part.type === "attachment" && other.type === "attachment") {
      return part.id === other.id && part.attachmentKey === other.attachmentKey;
    }
    if (part.type === "local_folder" && other.type === "local_folder") {
      return part.id === other.id && part.path === other.path;
    }
    if (part.type === "project_reference" && other.type === "project_reference") {
      return (
        part.id === other.id &&
        part.rootID === other.rootID &&
        part.path === other.path &&
        part.sourcePath === other.sourcePath &&
        part.kind === other.kind &&
        part.startLine === other.startLine &&
        part.startColumn === other.startColumn &&
        part.endLine === other.endLine &&
        part.endColumn === other.endColumn
      );
    }
    if (part.type === "text" && other.type === "text") {
      return part.text === other.text;
    }
    if (part.type === "ui_context" && other.type === "ui_context") {
      return (
        part.surface === other.surface &&
        part.resource === other.resource &&
        part.id === other.id &&
        part.name === other.name &&
        part.path === other.path &&
        part.url === other.url &&
        part.kind === other.kind &&
        part.rootID === other.rootID &&
        part.selectionText === other.selectionText
      );
    }
    return true;
  });
}

function attachmentsEqual(
  previous: NonNullable<TranscriptTurnVM["user"]>["attachments"],
  next: NonNullable<TranscriptTurnVM["user"]>["attachments"],
) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next) {
    return false;
  }
  if (previous.length !== next.length) {
    return false;
  }
  return previous.every((item, index) => {
    const other = next[index];
    return item.id === other.id && item.attachmentKey === other.attachmentKey && item.name === other.name && item.size === other.size;
  });
}

function localFoldersEqual(
  previous: NonNullable<TranscriptTurnVM["user"]>["localFolders"],
  next: NonNullable<TranscriptTurnVM["user"]>["localFolders"],
) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next) {
    return false;
  }
  if (previous.length !== next.length) {
    return false;
  }
  return previous.every((item, index) => {
    const other = next[index];
    return item.id === other.id && item.name === other.name && item.path === other.path;
  });
}

function projectReferencesEqual(
  previous: NonNullable<TranscriptTurnVM["user"]>["projectReferences"],
  next: NonNullable<TranscriptTurnVM["user"]>["projectReferences"],
) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next || previous.length !== next.length) {
    return false;
  }
  return previous.every((item, index) => {
    const other = next[index];
    return (
      item.id === other.id &&
      item.name === other.name &&
      item.path === other.path &&
      item.sourcePath === other.sourcePath &&
      item.rootID === other.rootID &&
      item.kind === other.kind &&
      item.startLine === other.startLine &&
      item.startColumn === other.startColumn &&
      item.endLine === other.endLine &&
      item.endColumn === other.endColumn
    );
  });
}

function assistantEqual(previous: TranscriptTurnVM["assistant"], next: TranscriptTurnVM["assistant"]) {
  if (previous === next) {
    return true;
  }
  if (!previous || !next || previous.kind !== next.kind) {
    return false;
  }
  if (previous.kind === "canonical" && next.kind === "canonical") {
    return previous.error === next.error && previous.messages === next.messages;
  }
  if (previous.kind === "live" && next.kind === "live") {
    return (
      previous.canonicalReady === next.canonicalReady &&
      (previous.messages === next.messages || Boolean(
        previous.messages && next.messages && previous.messages.length === next.messages.length &&
        previous.messages.every((message, index) => message === next.messages?.[index]),
      )) &&
      previous.overlay === next.overlay &&
      previous.phase === next.phase
    );
  }
  if (previous.kind === "phase" && next.kind === "phase") {
    return previous.phase === next.phase;
  }
  return false;
}
