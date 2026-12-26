import { copyText } from "@/lib/clipboard";
import {
  Braces,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Lightbulb,
  ListChecks,
  Paperclip,
  Pause,
  Play,
  Plug,
  PluginIcon,
  WrapText,
  type LucideIcon,
} from "@/components/icons";

type TranscriptIcon = LucideIcon | typeof PluginIcon;
import {
  Children,
  createContext,
  memo,
  useCallback,
  useContext,
  useMemo,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components, type UrlTransform } from "react-markdown";
import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { remarkStreamingLink } from "./remarkStreamingLink";

import { type ContentPart, type Message } from "@/api/client";
import { toolApproval } from "@/contracts/api";
import { ToolApprovalButton } from "./ToolApprovalButton";
import { AppIcon } from "@/components/AppIcon";
import { ImageLightbox, type ImageLightboxItem } from "@/components/ImageLightbox";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDesktopApplicationIdentity } from "@/hooks/useDesktopApplicationIdentity";
import { useI18n } from "@/i18n";
import { attachmentIdentity, isInspectionScreenshotTool, toolAttachmentsRenderInside } from "@/lib/toolAttachments";
import { attachmentResourceURL } from "@/lib/attachmentURL";
import { downloadImageWithToast } from "@/lib/imageDownload";
import { extractFilePathFromHref, markdownLinkHref } from "@/lib/markdownLinks";
import { useMarkdownLink } from "@/components/project/useMarkdownLink";
import { chatImageLinkPath, chatTextLinkPath } from "@/components/project/projectMarkdownLinks";
import { ProjectFileTypeIcon } from "@/components/project/ProjectFileTypeIcon";
import { cn } from "@/lib/utils";
import type { AssistantOverlay, AssistantOverlayPart, TurnPhaseState } from "@/state/overlayStore";
import { NEXT_PROMPT_TOOL, TURN_TOPIC_TOOL } from "@/state/nextPrompt";

import { CodeToolDetails, codeToolSummary, isCodeToolName, patchSummary } from "./CodeToolDetails";
import { ScheduledTaskToolDetails, ScheduledTaskToolSummary } from "./ScheduledTaskToolDetails";
import { formatBrowserToolResult, formatComputerToolResult } from "./computerToolResult";
import { HighlightedCode } from "./HighlightedCode";
import { useElapsedDuration } from "./time";
import { TranscriptDisclosure } from "./TranscriptDisclosure";
import { AntigravityWarningRow, parseAntigravityWarning } from "./TurnErrorRow";
import { useLocalDisclosure } from "./useLocalDisclosure";
import { builtinPlanSteps, PLAN_UPDATE_TOOL } from "./turnPlan";
import { textFromContentParts, type TranscriptDisplaySettings, type TurnDisclosureState, type TurnHeaderVM, type TurnPartVM } from "./types";
import { currentDisplayToolName, genericACPToolDisplay, PUDDING_HANDOFF_EXECUTION, PUDDING_SUBMIT_REVIEW, puddingHostToolArgs, puddingHostToolKind, toolDisplayName, toolDisplayNameKey, toolIcon } from "@/lib/toolPresentation";
import { acpOperationSummary, acpToolDisplayMetadata, acpToolSummary, ANTIGRAVITY_EXIT_PLAN_MODE, antigravityPlanMarkdown, isACPQuestion, isACPTool, markdownToolSummary, nativeCommandPresentation, nativeFilePatch } from "@/lib/acpToolPresentation";
import { commandExitCode, commandExitLabel, hasNormalCommandExit } from "@/lib/commandResult";
import { isMissingPathResult } from "@/lib/fileResult";
import {InputFlowToolAction} from "./InputFlowToolAction";

type CompactProcessPart = {
  hiddenParts: TurnPartVM[];
  key: string;
  type: "process_compact";
};

type RenderTurnPart = TurnPartVM | CompactProcessPart;
type ProcessTool = Extract<TurnPartVM, { type: "tool_use" }>;
type TranscriptTranslate = ReturnType<typeof useI18n>["t"];

const processFileToolNames = new Set([
  "builtin_file_copy",
  "builtin_file_delete",
  "builtin_file_list",
  "builtin_file_move",
  "builtin_file_read",
  "builtin_file_search",
  "builtin_file_slice",
  "builtin_file_stat",
  "builtin_file_write",
]);

export function TurnParts({
  disclosure,
  disclosureRootKey,
  displaySettings,
  parts,
  sessionID,
  token = "",
  turnStatus,
}: {
  disclosure?: TurnDisclosureState;
  disclosureRootKey: string;
  displaySettings?: TranscriptDisplaySettings;
  parts: TurnPartVM[];
  sessionID?: string;
  token?: string;
  turnStatus?: TurnHeaderVM["status"];
}) {
  const showReasoningContent = displaySettings?.showReasoning ?? true;
  const showRawToolInfo = displaySettings?.showRawToolInfo ?? true;
  const turnEnded = turnStatus === "completed" || turnStatus === "failed" || turnStatus === "cancelled";
  const renderParts = compactProcessRuns(
    mergeYieldedCommandParts(mergeHostToolParts(parts), { turnEnded }).filter((part) => !isComposerOnlyPart(part)),
  );
  return (
    <>
      {renderParts.map((part, index) => {
        const partKey = part.key || `${part.type}:${index}`;
        const disclosureKey = `${disclosureRootKey}:${partKey}`;
        return renderTranscriptPart({
          disclosure,
          disclosureKey,
          disclosureRootKey,
          part,
          partKey,
          sessionID,
          showReasoningContent,
          showRawToolInfo,
          token,
        });
      })}
    </>
  );
}

function isComposerOnlyToolName(name: string | undefined) {
  return name === NEXT_PROMPT_TOOL || name === TURN_TOPIC_TOOL;
}

export function isComposerOnlyPart(part: TurnPartVM) {
  return (part.type === "tool_use" || part.type === "tool_result") &&
    (isComposerOnlyToolName(part.name) ||
      (part.type === "tool_use" && isComposerOnlyToolName(part.resultName)));
}

function renderTranscriptPart({
  disclosure,
  disclosureKey,
  disclosureRootKey,
  part,
  partKey,
  sessionID,
  showActivitySpinner,
  showReasoningContent,
  showRawToolInfo,
  token,
}: {
  disclosure?: TurnDisclosureState;
  disclosureKey: string;
  disclosureRootKey: string;
  part: RenderTurnPart;
  partKey: string;
  sessionID?: string;
  showActivitySpinner?: boolean;
  showReasoningContent: boolean;
  showRawToolInfo: boolean;
  token: string;
}) {
  switch (part.type) {
    case "text": {
      const warning = parseAntigravityWarning(part.text);
      if (warning) {
        return <AntigravityWarningRow key={partKey} warning={warning} text={part.text}
          defaultOpen={disclosure?.isOpen(disclosureKey) || false}
          onOpenChange={(open) => disclosure?.setOpen(disclosureKey, open)} />;
      }
      return <MarkdownBody key={partKey} messageBody streaming={part.active} messageID={part.messageID} sessionID={sessionID} text={part.text} token={token} />;
    }
    case "attachment":
      return <AttachmentPart key={partKey} attachment={part.attachment} token={token} />;
    case "thought":
      return (
        <ThoughtPart
          key={partKey}
          active={part.active}
          defaultOpen={disclosure?.isOpen(disclosureKey) || false}
          showActivitySpinner={showActivitySpinner}
          showContent={showReasoningContent}
          text={part.text}
          onOpenChange={(open) => disclosure?.setOpen(disclosureKey, open)}
        />
      );
    case "approval":
      return null;
    case "tool_use":
      return (
        <ToolUsePart
          key={partKey}
          defaultOpen={disclosure?.isOpen(disclosureKey) || false}
          part={part}
          sessionID={sessionID}
          showActivitySpinner={showActivitySpinner}
          showRawInfo={showRawToolInfo}
          token={token}
          onOpenChange={(open) => disclosure?.setOpen(disclosureKey, open)}
        />
      );
    case "tool_result":
      return null;
    case "process_compact": {
      const groupHasState = disclosure?.hasState(disclosureKey) || false;
      const childIsOpen =
        disclosure &&
        part.hiddenParts.some((hiddenPart, hiddenIndex) =>
          disclosure.isOpen(childDisclosureKey(disclosureRootKey, hiddenPart, hiddenIndex)),
        );
      return (
        <ProcessCompactPart
          key={partKey}
          defaultOpen={(disclosure?.isOpen(disclosureKey) || false) || (!groupHasState && Boolean(childIsOpen))}
          hiddenParts={part.hiddenParts}
          renderPart={(hiddenPart, hiddenIndex, childShowsActivitySpinner) => {
            const hiddenKey = hiddenPart.key || `${hiddenPart.type}:${hiddenIndex}`;
            return renderTranscriptPart({
              disclosure,
              disclosureKey: childDisclosureKey(disclosureRootKey, hiddenPart, hiddenIndex),
              disclosureRootKey,
              part: hiddenPart,
              partKey: hiddenKey,
              sessionID,
              showActivitySpinner: childShowsActivitySpinner,
              showReasoningContent,
              showRawToolInfo,
              token,
            });
          }}
          onOpenChange={(open) => disclosure?.setOpen(disclosureKey, open)}
        />
      );
    }
  }
}

function childDisclosureKey(rootKey: string, part: TurnPartVM, index: number) {
  // Do not include the compact parent key: streaming can move this part into or out of a compact group.
  return `${rootKey}:${part.key || `${part.type}:${index}`}`;
}

function compactProcessRuns(parts: TurnPartVM[]): RenderTurnPart[] {
  const out: RenderTurnPart[] = [];
  let processParts: TurnPartVM[] = [];
  let fallbackRunIndex = 0;

  const flush = () => {
    if (processParts.length === 0) {
      return;
    }
    if (processParts.length === 1) {
      out.push(processParts[0]);
      processParts = [];
      return;
    }
    const firstTool = processParts.find(
      (part): part is Extract<TurnPartVM, { type: "tool_use" }> => part.type === "tool_use" && Boolean(part.id),
    );
    // Tool call IDs stay stable across live updates and the final canonical message.
    const firstPartKey = firstTool?.key || processParts[0]?.key || `run-${fallbackRunIndex++}`;
    out.push({
      hiddenParts: processParts,
      key: `process-compact:${firstPartKey}`,
      type: "process_compact",
    });
    processParts = [];
  };

  for (const part of parts) {
    // Approval parts drive the composer approval panel and never render in the
    // transcript. Keep them transparent here so an approval cannot split the
    // surrounding reasoning and tool activity into separate compact rows.
    if (part.type === "approval") {
      continue;
    }
    if (part.type === "tool_use" && breaksProcessRun(part)) {
      flush();
      out.push(part);
      continue;
    }
    if (!isProcessPart(part)) {
      flush();
      out.push(part);
      continue;
    }
    processParts.push(part);
  }
  flush();
  return out;
}

function isProcessPart(part: TurnPartVM) {
  return part.type === "thought" || part.type === "tool_use";
}

function partHostToolKind(part: TurnPartVM): "tools" | "call" | undefined {
  return part.type === "tool_use"
    ? puddingHostToolKind(part.name || part.resultName, part.argsText || part.args, part.toolKind)
    : undefined;
}

function isHostForwardingPart(part: TurnPartVM): boolean {
  return partHostToolKind(part) === "call";
}

function isForwardOnly(part: ProcessTool) {
  return Boolean(part.mcpCall && part.mcpCall.id === part.id);
}

// Presentation only: show the target as soon as its forwarding input arrives,
// then fill that same row with the exact execution in this turn. Keep the
// forwarding key/position and the real execution ID; canonical records and
// approval identities stay unchanged. Each execution is consumed only once.
export function mergeHostToolParts(parts: TurnPartVM[]): TurnPartVM[] {
  if (!parts.some(isHostForwardingPart)) return parts;
  const executions = new Map<string, number[]>();
  const projected = new Map<number, Extract<TurnPartVM, { type: "tool_use" }>>();
  const hidden = new Set<number>();
  function callKey(name: string | undefined, args: unknown, turnID?: string) {
    if (!name || !args || typeof args !== "object" || Array.isArray(args)) return undefined;
    const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
      : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, stable(child)])) : value;
    return JSON.stringify([turnID, name, stable(args)]);
  }
  parts.forEach((part, index) => {
    if (part.type !== "tool_use" || part.mcpCall || partHostToolKind(part)) return;
    const key = callKey(part.name || part.resultName, normalizeRawToolValue(part.argsText || part.args), part.turnID);
    if (key) executions.set(key, [...(executions.get(key) || []), index]);
  });
  parts.forEach((part, index) => {
    if (part.type !== "tool_use" || part.mcpCall || !isHostForwardingPart(part)) return;
    const args = puddingHostToolArgs(part.name || part.resultName, normalizeRawToolValue(part.argsText || part.args));
    const target = typeof args?.tool === "string" ? args.tool.trim() || undefined : undefined;
    const key = callKey(target, args?.arguments, part.turnID);
    // A blocked gateway never started its target. Leave the execution for a
    // later retry, even if it used exactly the same arguments.
    const blocked = part.approval && part.approval.status !== "approved";
    const executionIndex = key && !blocked ? executions.get(key)?.shift() : undefined;
    const execution = executionIndex === undefined ? undefined : parts[executionIndex];
    const displayKey = part.key || (part.id ? `tool:${part.id}` : undefined);
    if (executionIndex !== undefined && execution?.type === "tool_use") {
      // The last tool record can be either half of an MCP call. Keep its
      // activity on the completed execution while the result reaches the model.
      const active = execution.phase === "ok"
        ? canCarryToolFollowup(execution) && canCarryToolFollowup(part) && (execution.active || part.carriesTurnActivity)
        : execution.active;
      projected.set(index, { ...execution, active, key: displayKey, mcpCall: part });
      hidden.add(executionIndex);
      return;
    }
    const finished = part.resultOk !== undefined || part.phase === "ok" || part.phase === "error";
    if (!target && !finished) {
      hidden.add(index); // The normal turn phase remains visible while input arrives.
      return;
    }
    // A transport result is not a builtin result. Retain it only in mcpCall,
    // which also supplies failure/cancellation status before execution starts.
    projected.set(index, {
      type: "tool_use",
      id: part.id,
      key: displayKey,
      turnID: part.turnID,
      name: target,
      args: args?.arguments,
      phase: finished ? undefined : part.phase === "running" ? "streaming_args" : part.phase,
      active: part.active,
      mcpCall: part,
    });
  });
  return parts.flatMap((part, index) => {
    if (hidden.has(index)) return [];
    return [projected.get(index) || part];
  });
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function mergeProcessOutputChunks(existing: unknown, incoming: unknown): unknown[] | undefined {
  const left = Array.isArray(existing) ? existing : [];
  const right = Array.isArray(incoming) ? incoming : [];
  if (left.length === 0 && right.length === 0) return undefined;
  const merged: unknown[] = [];
  const seenOffsets = new Set<number>();
  for (const item of [...left, ...right]) {
    const chunk = asPlainRecord(item);
    const offset = chunk?.offset;
    if (typeof offset === "number" && Number.isFinite(offset)) {
      if (seenOffsets.has(offset)) continue;
      seenOffsets.add(offset);
    }
    merged.push(item);
  }
  return merged;
}

// Foreground commands that yield after yield_ms are followed by poll calls for
// the same processID. Fold those polls back into the originating command card so
// the transcript reflects the latest/final status instead of staying "Running".
export function mergeYieldedCommandParts(
  parts: TurnPartVM[],
  options?: { turnEnded?: boolean },
): TurnPartVM[] {
  const turnEnded = options?.turnEnded ?? false;
  type YieldedTarget = {
    index: number;
    part: Extract<TurnPartVM, { type: "tool_use" }>;
    result: Record<string, unknown>;
    active: boolean;
    changed: boolean;
  };
  const targets = new Map<string, YieldedTarget>();
  const hidden = new Set<number>();

  parts.forEach((part, index) => {
    if (part.type !== "tool_use") return;
    const name = part.name || part.resultName;
    if (name === "builtin_command_run") {
      const parsed = asPlainRecord(formatToolResult(part.resultContent)?.value);
      const processID = typeof parsed?.processID === "string" ? parsed.processID.trim() : "";
      if (!processID || parsed?.background !== false) return;
      if (parsed.yielded !== true && parsed.running !== true) return;
      targets.set(processID, {
        index,
        part,
        result: { ...parsed },
        active: Boolean(part.active),
        changed: false,
      });
      return;
    }
    if (name !== "builtin_command_session") return;
    const args = asPlainRecord(normalizeRawToolValue(part.argsText || part.args));
    if (args?.action !== "poll") return;
    const pollResult = asPlainRecord(formatToolResult(part.resultContent)?.value);
    if (pollResult && pollResult.ok === false) return;
    const processID = (
      (typeof args.process_id === "string" ? args.process_id.trim() : "") ||
      (typeof pollResult?.processID === "string" ? pollResult.processID.trim() : "")
    );
    if (!processID) return;
    const target = targets.get(processID);
    if (!target) return;
    if (target.part.turnID && part.turnID && target.part.turnID !== part.turnID) return;

    hidden.add(index);
    target.changed = true;
    const pollInFlight = Boolean(part.active) || part.phase === "running" || part.phase === "streaming_args";
    target.active = pollInFlight;
    if (!pollResult) return;

    const mergedChunks = mergeProcessOutputChunks(target.result.output, pollResult.output);
    const baseCommand = target.result.command;
    const baseCwd = target.result.cwd;
    const baseShell = target.result.shell;
    const merged: Record<string, unknown> = {
      ...target.result,
      ...pollResult,
      processID,
      background: false,
    };
    if (merged.command === undefined && baseCommand !== undefined) merged.command = baseCommand;
    if (merged.cwd === undefined && baseCwd !== undefined) merged.cwd = baseCwd;
    if (merged.shell === undefined && baseShell !== undefined) merged.shell = baseShell;
    if (mergedChunks) merged.output = mergedChunks;
    if (merged.running === false && merged.stdout === undefined && merged.stderr === undefined && mergedChunks) {
      let stdout = "";
      let stderr = "";
      for (const item of mergedChunks) {
        const chunk = asPlainRecord(item);
        const content = typeof chunk?.content === "string" ? chunk.content : "";
        if (!content) continue;
        if (chunk?.stream === "stderr") stderr += content;
        else stdout += content;
      }
      if (stdout) merged.stdout = stdout;
      if (stderr) merged.stderr = stderr;
    }
    target.result = merged;
  });

  const projected = new Map<number, Extract<TurnPartVM, { type: "tool_use" }>>();
  for (const target of targets.values()) {
    if (turnEnded && target.result.running === true) {
      target.result = {
        ...target.result,
        running: false,
        status: "cancelled",
        reason: "turn_finished",
      };
      target.active = false;
      target.changed = true;
    }
    if (!target.changed) continue;
    projected.set(target.index, {
      ...target.part,
      active: target.active,
      resultContent: JSON.stringify(target.result),
    });
  }

  if (hidden.size === 0 && projected.size === 0) return parts;
  return parts.flatMap((part, index) => {
    if (hidden.has(index)) return [];
    return [projected.get(index) || part];
  });
}

// User questions must remain reachable without expanding the process run.
// Inspection images stay with their tools; delivered attachments and explicit
// Markdown images remain separate content parts and already break the run.
function breaksProcessRun(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  const name = part.name || part.resultName;
  return name === "builtin_request_user_input" || isACPQuestion(name);
}

function isActiveProcessPart(part: TurnPartVM) {
  return (part.type === "thought" || part.type === "tool_use") && Boolean(part.active);
}

function isExecutingTool(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  return part.active === true && part.phase === "running";
}

function ProcessActivityGlyph({ active, icon: Icon }: { active: boolean; icon: TranscriptIcon }) {
  return active ? <Spinner className="size-3" /> : <Icon aria-hidden="true" className="size-3.5" />;
}

function ToolActivityGlyph({ active, appID, icon: Icon }: { active: boolean; appID?: string; icon: TranscriptIcon }) {
  if (active) {
    return <Spinner className="size-4" />;
  }
  return appID ? <DesktopAppActivityIcon appID={appID} /> : <Icon aria-hidden="true" className="size-4" />;
}

function ProcessCompactActivityGlyph({
  active,
  appID,
  icon: Icon,
}: {
  active: boolean;
  appID?: string;
  icon: TranscriptIcon;
}) {
  if (active) {
    return <Spinner className="size-4" />;
  }
  return appID ? (
    <DesktopAppActivityIcon appID={appID} />
  ) : (
    <Icon aria-hidden="true" className="size-4" />
  );
}

function DesktopAppActivityIcon({ appID }: { appID: string }) {
  const { data: identity } = useDesktopApplicationIdentity(appID);
  return identity?.iconURL ? (
    <AppIcon className="size-4 rounded-[4px]" size="xs" src={identity.iconURL} />
  ) : (
    <span aria-hidden="true" className="block size-[18px]" />
  );
}

function acpOperation(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  return genericACPToolDisplay(part.name || part.resultName || "", part.argsText || part.args, part.toolKind);
}

function completedCommand(part: ProcessTool, value: unknown) {
  const name = part.name || part.resultName || "";
  const builtin = name === "builtin_command_run" || name === "builtin_command_session";
  if (!builtin && !acpToolDisplayMetadata[name]?.commandResult && !acpOperation(part)?.commandResult) return;
  const result = asPlainRecord(value);
  const output = result && "rawOutput" in result ? asPlainRecord(normalizeRawToolValue(result.rawOutput)) : result;
  if (output && hasNormalCommandExit(output)) return output;
}

function toolPartIcon(part: Extract<TurnPartVM, { type: "tool_use" }>): TranscriptIcon {
  return acpOperation(part)?.icon ?? toolIcon(part.name || part.resultName, part.argsText || part.args, part.toolKind);
}

const computerTargetToolNames = new Set([
  "builtin_computer_use_app",
  "builtin_computer_quit_app",
  "builtin_computer_observe",
  "builtin_computer_act",
]);

function computerToolAppID(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  const toolName = part.name || part.resultName || "";
  if (!computerTargetToolNames.has(toolName)) {
    return undefined;
  }
  return appIDFromToolValue(part.argsText || part.args) || appIDFromToolValue(formatToolResult(part.resultContent)?.value);
}

const computerUseProcessToolNames = new Set([
  "builtin_computer_list_apps",
  ...computerTargetToolNames,
]);

function sharedProcessDesktopAppID(tools: ProcessTool[]): string | undefined {
  if (tools.length === 0) {
    return undefined;
  }

  const desktopAppIDs = new Set(tools.map(computerToolAppID).filter((appID): appID is string => Boolean(appID)));
  if (desktopAppIDs.size !== 1) {
    return undefined;
  }
  const compatible = tools.every((tool) => {
    const name = tool.name || tool.resultName || "";
    if (currentDisplayToolName(name) === "builtin_request_capability") {
      return true;
    }
    if (computerUseProcessToolNames.has(name)) {
      return true;
    }
    return pluginLoadToolNames.has(name)
      && loadedPluginIDFromToolValue(tool.argsText || tool.args) === "computer-use";
  });
  return compatible ? [...desktopAppIDs][0] : undefined;
}

// Canonical history keeps builtin_app_load/unload calls with app_id.
const pluginLoadToolNames = new Set(["builtin_plugin_load", "builtin_plugin_unload", "builtin_app_load", "builtin_app_unload"]);

function loadedPluginIDFromToolValue(value: unknown): string | undefined {
  const normalized = normalizeRawToolValue(value);
  if (!normalized || typeof normalized !== "object" || Array.isArray(normalized)) {
    return undefined;
  }
  const record = normalized as Record<string, unknown>;
  const pluginID = record.plugin_id ?? record.app_id;
  return typeof pluginID === "string" && pluginID.trim() ? pluginID.trim() : undefined;
}

function appIDFromToolValue(value: unknown): string | undefined {
  const normalized = normalizeRawToolValue(value);
  if (!normalized || typeof normalized !== "object" || Array.isArray(normalized)) {
    return undefined;
  }
  const record = normalized as Record<string, unknown>;
  if (typeof record.appID === "string" && record.appID.trim()) {
    return record.appID.trim();
  }
  for (const key of ["result", "observation"]) {
    const nested = record[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const appID = (nested as Record<string, unknown>).appID;
      if (typeof appID === "string" && appID.trim()) {
        return appID.trim();
      }
    }
  }
  return undefined;
}

export function partsFromMessages(messages: Message[], status?: TurnHeaderVM["status"]): TurnPartVM[] {
  return prepareTranscriptParts(
    dedupeAttachmentParts(
      mergeToolParts(
        messages.flatMap((message) =>
          message.parts.flatMap((part): TurnPartVM[] => {
            const viewPart = partFromContentPart(part);
            if (!viewPart) {
              return [];
            }
            return viewPart.type === "text"
              ? [{ ...viewPart, messageID: message.id }]
              : [viewPart.type === "tool_use" ? {...viewPart, turnID: message.turnID} : viewPart];
          }),
        ),
      ),
    ),
    status === "completed",
  );
}

export function assistantTextFromMessages(messages: Message[]) {
  const textParts: string[] = [];
  for (const message of messages) {
    const text = textFromContentParts(message.parts);
    if (text.trim()) {
      textParts.push(text);
    }
  }
  return textParts.join("\n\n");
}

// A subscription can start halfway through a turn. Only lifecycle events
// replay, so the live parts can start at a later tool or text segment.
export function mergeLiveParts(saved: TurnPartVM[], live: TurnPartVM[]): TurnPartVM[] {
  if (!saved.length) return live;
  if (!live.length) return saved;
  const calls = new Map(live.flatMap((part, index) =>
    part.type === "tool_use" && part.id ? [[part.id, index] as const] : [],
  ));
  const merged: TurnPartVM[] = [];
  let next = 0;
  for (const [index, part] of saved.entries()) {
    if (part.type === "tool_use" && part.id) {
      const match = calls.get(part.id);
      if (match !== undefined && match >= next) {
        // Keep in-flight command output and approvals attached to the same call.
        const call = live[match];
        const missedResult = part.resultOk !== undefined && call.type === "tool_use" && call.resultOk === undefined;
        merged.push(...live.slice(next, match), missedResult ? part : call);
        next = match + 1;
        continue;
      }
    }
    const current = live[next];
    if ((part.type === "text" || part.type === "thought") && current?.type === part.type) {
      // A newer stream may extend the last saved paragraph. An earlier
      // paragraph followed by a tool belongs to a separate step.
      if (current.text === part.text || (index === saved.length - 1 && current.text.startsWith(part.text))) {
        merged.push(current);
        next++;
        continue;
      }
      if (part.text.startsWith(current.text) || part.text.endsWith(current.text)) next++;
    }
    merged.push(part);
  }
  merged.push(...live.slice(next));
  return prepareTranscriptParts(dedupeAttachmentParts(merged), false);
}

export function isToolActivityPhase(phase: TurnPhaseState["phase"] | undefined) {
  return phase === "streaming_tool_args" || phase === "executing_tool" || phase === "awaiting_followup";
}

function canCarryToolFollowup(tool: { name?: string; phase?: string; resultOk?: boolean; summaryKind?: string }) {
  const name = currentDisplayToolName(tool.name);
  return name !== PUDDING_HANDOFF_EXECUTION && name !== PUDDING_SUBMIT_REVIEW &&
    tool.phase !== "error" && tool.resultOk !== false && tool.summaryKind !== "cancelled";
}

export function partsFromOverlay(
  overlay: AssistantOverlay,
  streamedText: string,
  activePhaseName: TurnPhaseState["phase"] | undefined,
  messages: Message[] = [],
): TurnPartVM[] {
  // A client joining mid-call can miss its initial snapshot. Supplement only
  // the matching call, without replacing the live phase or result.
  const savedTools = new Map(messages.flatMap((message) => message.parts.flatMap((part) =>
    part.type === "tool_use" ? [[part.id, part] as const] : [],
  )));
  const overlayParts = orderedOverlayParts(overlay);
  const lastThoughtIndex = findLastOverlayPartIndex(overlayParts, "thought");
  const lastToolIndex = findLastVisibleToolIndex(overlayParts);
  const hiddenToolActive = overlayParts.some((part) =>
    part.type === "tool" && isComposerOnlyToolName(part.name) && (part.phase === "running" || part.phase === "streaming_args"),
  );
  const approvals = new Map(overlayParts.flatMap((part) =>
    part.type === "approval" && part.callID ? [[part.callID, part] as const] : [],
  ));
  const hasTextPart = overlayParts.some((part) => part.type === "text");
  const streamingText = overlay.status === "streaming" && activePhaseName === "streaming_text";
  return prepareTranscriptParts(
    dedupeAttachmentParts([
      ...overlayParts.flatMap((part, index): TurnPartVM[] => {
        if (part.type === "text") {
          return [{ type: "text", text: part.text, active: streamingText && index === overlayParts.length - 1 }];
        }
        if (part.type === "thought") {
          return [{ type: "thought", active: activePhaseName === "thinking" && index === lastThoughtIndex, text: part.text }];
        }
        if (part.type === "approval") {
          return [{
            type: "approval",
            active: activePhaseName === "awaiting_approval" && !part.status,
            approvalID: part.approvalID,
            approvalKind: part.approvalKind,
            payload: part.payload,
            reason: part.reason,
            risk: part.risk,
            sessionID: part.sessionID,
            status: part.status,
            title: part.title,
          }];
        }
        const pending = approvals.get(part.callID);
        const saved = savedTools.get(part.callID);
        const unblocked = !pending || pending.status === "approved";
        // Core keeps this call open for the executor's receipt. Show the plan
        // immediately and leave activity and elapsed time to the actual work.
        const phase = part.phase === "running" && currentDisplayToolName(part.name) === PUDDING_HANDOFF_EXECUTION ? undefined : part.phase;
        const carriesTurnActivity = index === lastToolIndex && isToolActivityPhase(activePhaseName) && unblocked && canCarryToolFollowup(part);
        const active = activePhaseName !== undefined && unblocked &&
          (phase === "running" || phase === "streaming_args" || ((activePhaseName === "awaiting_followup" || hiddenToolActive) && carriesTurnActivity));
        return [
          {
            type: "tool_use",
            active,
            carriesTurnActivity,
            attachments: part.attachments,
            args: saved?.args,
            argsText: part.argsText,
            toolKind: part.toolKind ?? saved?.toolKind,
            id: part.callID,
            approval: part.approval ?? (pending ? {
              source: "user",
              status: pending.status ?? "pending",
              reason: toolApproval.shape.reason.safeParse(asPlainRecord(pending.payload)?.approvalReason).data,
              review: toolApproval.shape.review.safeParse(asPlainRecord(pending.payload)?.modelReview).data,
            } : undefined),
            turnID: overlay.turnID,
            liveStderr: part.liveStderr,
            liveStdout: part.liveStdout,
            name: part.name,
            phase,
            startedAt: active ? part.startedAt : undefined,
            resultContent: part.resultContent,
            resultOk: part.resultOk,
            summaryCount: part.summaryCount,
            summaryKind: part.summaryKind,
          },
          ...(toolAttachmentsRenderInside(part.name)
            ? []
            : (part.attachments || []).map((attachment) => ({ type: "attachment" as const, attachment }))),
        ];
      }),
      ...(hasTextPart || !streamedText ? [] : [{ type: "text" as const, text: streamedText, active: streamingText }]),
    ]),
    overlay.status === "completed",
  );
}

function partFromContentPart(part: ContentPart): TurnPartVM | null {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.text };
    case "thought":
      return { type: "thought", text: part.text };
    case "tool_use":
      return { type: "tool_use", args: part.args, id: part.id, name: part.name, toolKind: part.toolKind };
    case "tool_result":
      return {
        attachments: part.attachments,
        type: "tool_result",
        approval: part.approval,
        content: part.content,
        id: part.id,
        name: part.name,
        ok: part.ok,
        summaryCount: part.summaryCount,
        summaryKind: part.summaryKind,
      };
    case "attachment":
      return { type: "attachment", attachment: part };
    case "local_folder":
    case "project_reference":
    case "ui_context":
    case "form_result":
      return null;
  }
}

function mergeToolParts(parts: TurnPartVM[]): TurnPartVM[] {
  const out: TurnPartVM[] = [];
  // Older handoffs can wrap an executor call with the same provider ID.
  // The inner call finishes first. Keep the original IDs for approvals.
  const toolIndicesByID = new Map<string, number[]>();
  for (const part of parts) {
    if (part.type === "tool_use") {
      const indices = part.id && toolIndicesByID.get(part.id);
      if (indices) indices.push(out.length);
      else if (part.id) toolIndicesByID.set(part.id, [out.length]);
      out.push(indices ? { ...part, key: `repeated-tool:${out.length}:${part.id}` } : part);
      continue;
    }
    if (part.type === "tool_result") {
      const index = part.id ? toolIndicesByID.get(part.id)?.pop() : undefined;
      const existing = typeof index === "number" ? out[index] : undefined;
      if (typeof index === "number" && existing?.type === "tool_use") {
        out[index] = {
          ...existing,
          approval: part.approval,
          attachments: part.attachments,
          resultContent: part.content,
          resultName: part.name,
          resultOk: part.ok,
          summaryCount: part.summaryCount,
          summaryKind: part.summaryKind,
        };
      } else {
        out.push({
          type: "tool_use",
          approval: part.approval,
          attachments: part.attachments,
          id: part.id,
          name: part.name,
          resultContent: part.content,
          resultName: part.name,
          resultOk: part.ok,
          summaryCount: part.summaryCount,
          summaryKind: part.summaryKind,
        });
      }
      const toolName = existing?.type === "tool_use" ? existing.name || part.name : part.name;
      if (!toolAttachmentsRenderInside(toolName)) {
        out.push(...(part.attachments || []).map((attachment) => ({ type: "attachment" as const, attachment })));
      }
      continue;
    }
    out.push(part);
  }
  return out;
}

function dedupeAttachmentParts(parts: TurnPartVM[]): TurnPartVM[] {
  const inspectionAttachments = new Set<string>();
  for (const part of parts) {
    if (part.type !== "tool_use" || !toolAttachmentsRenderInside(part.name || part.resultName)) {
      continue;
    }
    for (const attachment of part.attachments || []) {
      inspectionAttachments.add(attachmentIdentity(attachment));
    }
  }
  const seen = new Set<string>();
  return parts.filter((part) => {
    if (part.type === "tool_use" && !toolAttachmentsRenderInside(part.name || part.resultName)) {
      // A delivered image remains visible even if a later tool reads it. Drop
      // earlier context copies, then display the attachment at its delivery.
      for (const attachment of part.attachments || []) {
        inspectionAttachments.delete(attachmentIdentity(attachment));
      }
    }
    if (part.type !== "attachment") {
      return true;
    }
    const key = attachmentIdentity(part.attachment);
    if (inspectionAttachments.has(key) || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

// Older daemons closed even a question delivered in chat with this synthetic error.
// Keep its original output inspectable, and only relabel a question actually shown.
function legacyQuestionWasShown(part: Extract<TurnPartVM, { type: "tool_use" }>, index: number, parts: TurnPartVM[]) {
  if ((part.name || part.resultName) !== "antigravity.ask_question" || part.resultOk !== false ||
    part.resultContent !== "Antigravity ended before this tool returned") return false;
  const args = normalizeRawToolValue(part.argsText || part.args) as { questions?: { question?: string }[] } | null;
  if (!Array.isArray(args?.questions) || !args.questions.length) return false;
  const displayed = parts.slice(index + 1).flatMap(next => next.type === "text" ? [next.text] : []).join("\n");
  return args.questions.every(item => typeof item?.question === "string" && !!item.question.trim() && displayed.includes(item.question.trim()));
}

// Older receipts had no summary kind. Only recognize known host outcomes,
// never treat an arbitrary blocked receipt (e.g. a denial) as a user pause.
function legacyHandoffKind(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  if (part.resultOk !== false || (part.name !== PUDDING_HANDOFF_EXECUTION && part.name !== PUDDING_SUBMIT_REVIEW)) return;
  const receipt = asPlainRecord(normalizeRawToolValue(part.resultContent));
  if (part.name === PUDDING_SUBMIT_REVIEW) {
    const submitted = asPlainRecord(normalizeRawToolValue(part.argsText || part.args));
    if (receipt?.status === "blocked" && submitted?.status === "completed") return "handoff_unverified";
    return;
  }
  if (receipt?.status === "cancelled") return "cancelled";
  if (receipt?.status !== "blocked" || typeof receipt.summary !== "string") return;
  if (receipt.summary === "Execution paused for updated user guidance.") return "handoff_steered";
  if (receipt.summary.startsWith("Verification needs successful checks or post-edit reads. Executor reported: ")) return "handoff_unverified";
}

// Older histories sometimes have the category only in the last native update.
// Leave an untyped call alone if all we have is its free-form title.
function legacyACPToolKind(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  if (!isACPTool(part.name || part.resultName || "") || !part.resultContent?.includes('"kind"')) return;
  const update = asPlainRecord(normalizeRawToolValue(part.resultContent));
  if ((update?.sessionUpdate === "tool_call" || update?.sessionUpdate === "tool_call_update") &&
    typeof update.kind === "string" && update.kind) return update.kind;
}

function prepareTranscriptParts(parts: TurnPartVM[], completed: boolean) {
  let textIndex = 0;
  let attachmentIndex = 0;
  let thoughtIndex = 0;
  let toolIndex = 0;
  let resultIndex = 0;
  return parts.map((part, index) => {
    switch (part.type) {
      case "text":
        return { ...part, key: `text:${textIndex++}` };
      case "attachment":
        return { ...part, key: part.attachment.id ? `attachment:${part.attachment.id}` : `attachment:${attachmentIndex++}` };
      case "thought":
        return { ...part, key: `thought:${thoughtIndex++}` };
      case "approval":
        return { ...part, key: `approval:${part.approvalID}` };
      case "tool_use":
        return { ...part, key: part.key ?? (part.id ? `tool:${part.id}` : `tool:${toolIndex++}`),
          toolKind: part.toolKind ?? legacyACPToolKind(part),
          summaryKind: completed && legacyQuestionWasShown(part, index, parts) ? "question_asked" : part.summaryKind || legacyHandoffKind(part) };
      case "tool_result":
        return { ...part, key: part.id ? `tool-result:${part.id}` : `tool-result:${resultIndex++}` };
    }
  });
}

function orderedOverlayParts(overlay: AssistantOverlay): AssistantOverlayPart[] {
  return overlay.parts;
}

function findLastOverlayPartIndex(parts: AssistantOverlayPart[], type: AssistantOverlayPart["type"]) {
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].type === type) {
      return i;
    }
  }
  return -1;
}

function findLastVisibleToolIndex(parts: AssistantOverlayPart[]) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.type === "text" && part.text.trim().length > 0) {
      return -1;
    }
    if (part.type === "tool" && !isComposerOnlyToolName(part.name)) {
      return i;
    }
  }
  return -1;
}

function AttachmentPart({ attachment, token }: { attachment: Extract<TurnPartVM, { type: "attachment" }>["attachment"]; token: string }) {
  const [imagePreviewIndex, setImagePreviewIndex] = useState<number | null>(null);
  const url = attachmentResourceURL(attachment, token);

  if (isImageAttachment(attachment.mime, attachment.name)) {
    const image: ImageLightboxItem = {
      id: attachment.id,
      name: attachment.name,
      size: attachment.size,
      url,
    };
    return (
      <>
        <MarkdownImageCard image={image} onOpen={() => setImagePreviewIndex(0)} />
        <ImageLightbox images={[image]} openIndex={imagePreviewIndex} onOpenIndexChange={setImagePreviewIndex} />
      </>
    );
  }

  if (isAudioAttachment(attachment.mime, attachment.name)) {
    return <AudioAttachmentPreview label={attachment.name} src={url} />;
  }

  return (
    <a
      className="pudding-transcript-card pudding-round-action inline-flex max-w-full items-center gap-1 px-2 py-1 text-xs leading-5 text-muted-foreground no-underline hover:bg-interactive-hover hover:text-foreground"
      href={url}
      rel="noreferrer"
      target="_blank"
    >
      <Paperclip className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{attachment.name}</span>
    </a>
  );
}

function AudioAttachmentPreview({ label, src }: { label: string; src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  return (
    <div className="pudding-transcript-card inline-flex h-10 min-w-44 max-w-full items-center gap-2 rounded-full px-2 text-xs text-muted-foreground">
      <button
        aria-label={label}
        className="pudding-round-action grid size-7 shrink-0 place-items-center bg-muted/70 hover:bg-interactive-selected hover:text-foreground"
        disabled={!src}
        type="button"
        onClick={() => {
          const audio = audioRef.current;
          if (!audio) {
            return;
          }
          if (audio.paused) {
            void audio.play();
          } else {
            audio.pause();
          }
        }}
      >
        {playing ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4" fill="currentColor" />}
      </button>
      <span className="min-w-0 truncate">{label}</span>
      {src ? (
        <audio
          ref={audioRef}
          preload="none"
          src={src}
          onEnded={() => setPlaying(false)}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
        />
      ) : null}
    </div>
  );
}

function isImageAttachment(mime: string | undefined, name: string) {
  const cleaned = (mime || "").toLowerCase();
  if (cleaned.startsWith("image/") && cleaned !== "image/svg+xml") {
    return true;
  }
  return /\.(png|jpe?g|gif|webp)$/i.test(name);
}

function isAudioAttachment(mime: string | undefined, name: string) {
  return (mime || "").toLowerCase().startsWith("audio/") || /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav|webm)$/i.test(name);
}

function ThoughtPart({
  active = false,
  defaultOpen,
  showActivitySpinner = false,
  showContent = true,
  text,
  onOpenChange,
}: {
  active?: boolean;
  defaultOpen: boolean;
  showActivitySpinner?: boolean;
  showContent?: boolean;
  text: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const canShowContent = showContent && text.trim().length > 0;
  const { handleSummaryClick, handleSummaryKeyDown, handleToggle, open } = useLocalDisclosure(
    canShowContent ? defaultOpen : false,
    onOpenChange,
  );

  function handleThoughtSummaryClick(event: MouseEvent<HTMLElement>) {
    if (!canShowContent) {
      event.preventDefault();
      return;
    }
    handleSummaryClick(event);
  }

  function handleThoughtSummaryKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!canShowContent) {
      return;
    }
    handleSummaryKeyDown(event);
  }

  useEffect(() => {
    if (!active || !open || !bodyRef.current) {
      return;
    }
    bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [active, open, text]);

  return (
    <TranscriptDisclosure
      icon={<ProcessActivityGlyph active={showActivitySpinner || active} icon={Lightbulb} />}
      shimmerTitle={showActivitySpinner || active}
      open={canShowContent ? open : undefined}
      title={active ? t("transcript.thinking") : t("transcript.thought")}
      onSummaryClick={handleThoughtSummaryClick}
      onSummaryKeyDown={handleThoughtSummaryKeyDown}
      onToggle={handleToggle}
    >
      {canShowContent ? (
        <div
          ref={bodyRef}
          className="pudding-transcript-card max-h-72 overflow-y-auto whitespace-pre-wrap break-words p-2 text-[13px] leading-6 italic"
        >
          {text}
        </div>
      ) : undefined}
    </TranscriptDisclosure>
  );
}

function ProcessCompactPart({
  defaultOpen,
  hiddenParts,
  renderPart,
  onOpenChange,
}: {
  defaultOpen: boolean;
  hiddenParts: TurnPartVM[];
  renderPart: (part: TurnPartVM, index: number, showActivitySpinner: boolean) => ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const { locale, t } = useI18n();
  const { handleSummaryClick, handleSummaryKeyDown, handleToggle, open } = useLocalDisclosure(defaultOpen, onOpenChange);
  const summary = groupProcessTools(hiddenParts, t);
  const activePart = currentProcessPart(hiddenParts);
  const activeTool = activePart?.type === "tool_use" ? activePart : undefined;
  const elapsed = useElapsedDuration(activeTool?.startedAt, locale);
  const title = processCompactTitle(hiddenParts, activePart, elapsed, t, summary);
  const showHeaderActivity = title.active && !open;
  const { tools, groups } = summary;
  const Icon = tools.length === 0 ? Lightbulb : groups.size === 1 ? toolPartIcon(tools[0]) : ListChecks;
  const appID = sharedProcessDesktopAppID(tools);
  return (
    <TranscriptDisclosure
      contentClassName="py-0"
      icon={<ProcessCompactActivityGlyph active={showHeaderActivity} appID={appID} icon={Icon} />}
      open={open}
      shimmerTitle={showHeaderActivity}
      summary={title.summary || undefined}
      title={title.label}
      truncateTitleFirst={!title.active}
      warning={title.warning}
      onSummaryClick={handleSummaryClick}
      onSummaryKeyDown={handleSummaryKeyDown}
      onToggle={handleToggle}
    >
      {hiddenParts.length > 0 ? (
        <div className="ml-[8.5px] mt-0.5 mb-1.5 min-w-0 max-w-full border-l border-border pl-3.5 dark:border-foreground/18">
          {hiddenParts.map((part, index) => renderPart(part, index, part === activePart))}
        </div>
      ) : undefined}
    </TranscriptDisclosure>
  );
}

function currentProcessPart(parts: TurnPartVM[]) {
  let latestActive: TurnPartVM | undefined;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part.type === "tool_use" && isExecutingTool(part)) {
      return part;
    }
    if (!latestActive && isActiveProcessPart(part)) latestActive = part;
  }
  return latestActive;
}

function processCompactTitle(
  statusParts: TurnPartVM[],
  activePart: ReturnType<typeof currentProcessPart>,
  elapsed: string,
  t: TranscriptTranslate,
  summary: ReturnType<typeof groupProcessTools>,
) {
  if (activePart?.type === "thought") {
    return { active: true, failed: false, label: t("transcript.thinking"), summary: "" };
  }
  if (activePart?.type === "tool_use") {
    const result = formatToolResult(activePart.resultContent);
    const title = toolTitle(activePart, result, elapsed, t);
    return { active: true, failed: false, label: title.label, summary: title.unknownACP ? "" : title.summary };
  }

  const failed = statusParts.some((part) => part.type === "tool_use" && toolFailed(part));
  const cancelled = statusParts.some((part) => part.type === "tool_use" && acpToolCancelled(part));
  const decision = statusParts.some((part) => part.type === "tool_use" && part.summaryKind === "handoff_decision");
  const missingPath = summary.tools.some(toolMissingPath);
  const warning = failed ? undefined : decision ? t("transcript.handoffDecision") : missingPath ? t("transcript.codePathNotFound") : undefined;
  return {
    active: false,
    failed,
    label: processCompactLabel(summary, t),
    warning,
    summary: failed ? t("transcript.processHasErrors") : cancelled ? t("transcript.codeCancelled") : warning ?? "",
  };
}

// Count displayed operations after pairing MCP calls and folding command polls.
// Keep every original row available for status, approvals and expanded details.
function groupProcessTools(parts: TurnPartVM[], t: TranscriptTranslate) {
  const all = parts.filter((part): part is ProcessTool => part.type === "tool_use");
  const executions = all.filter(tool => !isForwardOnly(tool));
  const hasBusinessTools = executions.some(tool => !partHostToolKind(tool));
  const tools = hasBusinessTools
    ? executions.filter(tool => partHostToolKind(tool) !== "tools" || tool.resultOk !== true)
    : all;
  const groups = new Map<string, { name: string; count: number }>();
  for (const tool of tools) {
    const name = tool.name || tool.resultName || "";
    const args = tool.argsText || tool.args;
    const label = processToolLabels[name] ?? acpOperation(tool)?.nameKey ?? toolDisplayNameKey(name, args, tool.toolKind);
    const key = label ?? `tool:${name}`;
    const existing = groups.get(key);
    if (existing) existing.count++;
    else groups.set(key, { name: label ? t(label) : toolDisplayName(name, t("transcript.tool"), t, args), count: 1 });
  }
  const counted = hasBusinessTools && tools.length > 1 && tools.some(tool => tool.toolKind || tool.mcpCall?.toolKind);
  return { tools, groups, counted };
}

function processCompactLabel({ tools, groups, counted }: ReturnType<typeof groupProcessTools>, t: TranscriptTranslate) {
  if (!tools.length) return t("transcript.processThought");
  // Keep existing file summaries for Codex and untyped historical records.
  if (!counted) {
    const fileLabel = processFileToolsLabel(tools, t);
    if (fileLabel) return fileLabel;
  }
  return Array.from(groups, ([key, { name, count }]) => {
    if (counted || (key === "transcript.toolCommandRun" && count > 1)) return t("transcript.processToolCount", { name, count });
    if (key === "transcript.toolAgentCall" && count > 1) return t("transcript.processMultipleTools");
    return name;
  }).join(" · ");
}

function processFileToolsLabel(
  tools: Array<Extract<TurnPartVM, { type: "tool_use" }>>,
  t: (key: string) => string,
) {
  const names = tools.map((tool) => tool.name || tool.resultName || "");
  if (!names.every((name) => processFileToolNames.has(name))) {
    return "";
  }

  const paths: string[] = [];
  tools.forEach((tool) => addUniqueToolPath(paths, fileToolTargetPath(tool)));
  const multiple = paths.length > 1;
  const operations = new Set(names.map(fileToolOperation));
  const operation = operations.size === 1 ? operations.values().next().value : "process";
  const keys: Record<string, [string, string]> = {
    copy: ["transcript.processFileCopy", "transcript.processFilesCopy"],
    delete: ["transcript.processFileDelete", "transcript.processFilesDelete"],
    list: ["transcript.processFileList", "transcript.processFileList"],
    move: ["transcript.processFileMove", "transcript.processFilesMove"],
    process: ["transcript.processFileHandle", "transcript.processFilesHandle"],
    read: ["transcript.processFileRead", "transcript.processFilesRead"],
    search: ["transcript.processFileSearch", "transcript.processFileSearch"],
    stat: ["transcript.processFileStat", "transcript.processFilesStat"],
    update: ["transcript.processFileUpdate", "transcript.processFilesUpdate"],
    write: ["transcript.processFileWrite", "transcript.processFilesWrite"],
  };
  const pair = keys[operation || "process"] || keys.process;
  return t(pair[multiple ? 1 : 0]);
}

function fileToolOperation(name: string) {
  switch (name) {
    case "builtin_file_read":
    case "builtin_file_slice":
      return "read";
    case "builtin_file_write":
      return "write";
    case "builtin_file_copy":
      return "copy";
    case "builtin_file_move":
      return "move";
    case "builtin_file_delete":
      return "delete";
    case "builtin_file_list":
      return "list";
    case "builtin_file_search":
      return "search";
    case "builtin_file_stat":
      return "stat";
    default:
      return "process";
  }
}

function fileToolTargetPath(tool: Extract<TurnPartVM, { type: "tool_use" }>) {
  const value = tool.argsText || tool.args;
  let args: Record<string, unknown> | null = null;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    args = value as Record<string, unknown>;
  } else if (typeof value === "string") {
    const parsed = parseJSON(value.trim());
    if (parsed.ok && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)) {
      args = parsed.value as Record<string, unknown>;
    }
  }
  if ((tool.name || tool.resultName) === "builtin_file_copy") {
    const from = args?.from;
    return from && typeof from === "object" && "path" in from && typeof from.path === "string" ? from.path : "";
  }
  const key = (tool.name || tool.resultName) === "builtin_file_move"
    ? "from_path"
    : "path";
  return typeof args?.[key] === "string" ? String(args[key]) : "";
}

function addUniqueToolPath(paths: string[], value: string) {
  const normalized = value.trim().replaceAll("\\", "/").replace(/\/{2,}/g, "/").replace(/\/$/, "");
  if (!normalized) {
    return;
  }
  const absolute = /^(?:[A-Za-z]:\/|\/)/.test(normalized);
  const duplicate = paths.some((existing) => {
    if (existing === normalized) {
      return true;
    }
    const existingAbsolute = /^(?:[A-Za-z]:\/|\/)/.test(existing);
    if (absolute === existingAbsolute) {
      return false;
    }
    const longer = absolute ? normalized : existing;
    const shorter = absolute ? existing : normalized;
    return longer.endsWith(`/${shorter}`);
  });
  if (!duplicate) {
    paths.push(normalized);
  }
}

const processToolLabels: Record<string, string> = {
  builtin_browser_back: "transcript.processToolBrowser",
  builtin_browser_click: "transcript.processToolBrowser",
  builtin_browser_close: "transcript.processToolBrowser",
  builtin_browser_forward: "transcript.processToolBrowser",
  builtin_browser_observe: "transcript.processToolBrowser",
  builtin_browser_open: "transcript.processToolBrowser",
  builtin_browser_reload: "transcript.processToolBrowser",
  builtin_browser_screenshot: "transcript.processToolBrowser",
  builtin_browser_scroll: "transcript.processToolBrowser",
  builtin_browser_status: "transcript.processToolBrowser",
  builtin_browser_press_key: "transcript.processToolBrowser",
  builtin_browser_drag: "transcript.processToolBrowser",
  builtin_browser_hover: "transcript.processToolBrowser",
  builtin_browser_wait: "transcript.processToolBrowser",
  builtin_browser_select: "transcript.processToolBrowser",
  builtin_browser_type: "transcript.processToolBrowser",
  builtin_computer_list_apps: "transcript.processToolComputer",
  builtin_computer_use_app: "transcript.processToolComputer",
  builtin_computer_quit_app: "transcript.processToolComputer",
  builtin_computer_observe: "transcript.processToolComputer",
  builtin_computer_act: "transcript.processToolComputer",
  builtin_graphql_request: "transcript.processToolData",
  builtin_rest_request: "transcript.processToolData",
  builtin_web_fetch: "transcript.processToolBrowser",
  builtin_web_search: "transcript.processToolWebSearch",
};

function toolMarkdown(name: string, args: unknown, output: unknown, t: (key: string) => string) {
  if (name === ANTIGRAVITY_EXIT_PLAN_MODE || currentDisplayToolName(name) === PUDDING_HANDOFF_EXECUTION) {
    return antigravityPlanMarkdown(normalizeRawToolValue(args), output);
  }
  if (name !== PUDDING_SUBMIT_REVIEW) return;
  const input = asPlainRecord(normalizeRawToolValue(args));
  const summary = input?.summary;
  const text = Array.isArray(summary) && summary.every(line => typeof line === "string") ? summary.join("\n") : summary;
  if (typeof text !== "string" || !text.trim()) return;
  const remaining = input?.remaining;
  if (!Array.isArray(remaining) || !remaining.length || !remaining.every(item => typeof item === "string")) return text;
  return `${text}\n\n### ${t("transcript.handoffRemaining")}\n\n- ${remaining.join("\n- ")}`;
}

function ToolUsePart({
  defaultOpen,
  part,
  sessionID,
  showActivitySpinner,
  showRawInfo,
  token,
  onOpenChange,
}: {
  defaultOpen: boolean;
  part: Extract<TurnPartVM, { type: "tool_use" }>;
  sessionID?: string;
  showActivitySpinner?: boolean;
  showRawInfo: boolean;
  token: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const { locale, t } = useI18n();
  const { handleSummaryClick, handleSummaryKeyDown, handleToggle, open } = useLocalDisclosure(defaultOpen, onOpenChange);
  const result = useMemo(() => formatToolResult(part.resultContent), [part.resultContent]);
  const liveResult = result;
  const toolName = part.name || part.resultName || "";
  const markdown = toolMarkdown(toolName, part.argsText || part.args, result?.value, t);
  const mcpCall = part.mcpCall ?? (partHostToolKind(part) ? part : undefined);
  const codeTool = isCodeToolName(toolName);
  const hasMediaPreview = toolAttachmentsRenderInside(toolName) && Boolean(part.attachments?.length);
  const screenshotTool = isInspectionScreenshotTool(toolName);
  const elapsed = useElapsedDuration(part.startedAt, locale);
  const Icon = toolPartIcon(part);
  const appID = computerToolAppID(part);
  const failed = toolFailed(part, result);
  const patch = useMemo(() => {
    if (toolName !== "codex.fileChange" || !part.resultOk || failed) return;
    return nativeFilePatch(normalizeRawToolValue(part.argsText || part.args), result?.value);
  }, [toolName, part.resultOk, failed, part.argsText, part.args, result]);
  const title = toolTitle(part, liveResult, elapsed, t, markdown, failed, patch);
  const unconfirmed = toolName === "builtin_computer_act" && asPlainRecord(result?.value)?.outcome === "unknown";
  const failureLabel = failed ? t(unconfirmed ? "computer.action.unknown" : "transcript.toolFailed") : undefined;
  const showCodeDetails = codeTool || Boolean(title.nativeCommand || title.nativeFiles);
  const activityActive = isExecutingTool(part) || (showActivitySpinner ?? part.active ?? false);
  const missingPath = codeTool && isMissingPathResult(result?.value);
  const warning = part.summaryKind === "handoff_decision" ? t("transcript.handoffDecision") : missingPath ? t("transcript.codePathNotFound") : undefined;
  let inputAction: ReactNode;
  const hasExecution = !mcpCall || part.id !== mcpCall.id;
  const observationDetails = useMemo(() => {
    if (!hasExecution || !result) return "";
    if (toolName === "builtin_browser_observe" || toolName === "builtin_browser_scroll" ||
        toolName === "builtin_browser_open" || toolName === "builtin_browser_wait") return formatBrowserToolResult(result.value);
    if (!computerUseProcessToolNames.has(toolName)) return "";
    return result.value == null && failed ? result.text : formatComputerToolResult(result.value, locale);
  }, [failed, hasExecution, locale, result, toolName]);
  const showDetails = title.genericACP || showCodeDetails || hasMediaPreview || Boolean(observationDetails) || Boolean(markdown) || Boolean(title.taskList);
  const nativeQuestionPending = isACPQuestion(toolName) && part.resultOk === undefined && !result && !failed;
  if ((toolName === "builtin_request_user_input" || nativeQuestionPending) && hasExecution && sessionID && part.phase !== "streaming_args" && !failed) {
    const value = (result?.value && typeof result.value === "object" ? result.value : {}) as Record<string, unknown>;
    const requestID = typeof value.requestID === "string" ? value.requestID : part.turnID && part.id ? `${part.turnID}:${part.id}` : undefined;
    if (requestID) inputAction = <InputFlowToolAction token={token} sessionID={sessionID} requestID={requestID} status={String(value.status ?? "waiting")} liveOnly={nativeQuestionPending} />;
  }
  const rawDataAction = showRawInfo ? (
    <RawToolDataButton
      args={part.argsText || part.args}
      result={liveResult?.value ?? liveResult?.text}
      title={title.label}
      toolName={toolName}
      mcpCall={mcpCall}
      hasExecution={hasExecution}
    />
  ) : null;
  const approval = part.approval ?? mcpCall?.approval;
  const headerAction = approval || (inputAction && rawDataAction) ? (
    <span className="inline-flex items-center gap-1">
      {approval ? <ToolApprovalButton approval={approval} /> : null}
      {inputAction}
      {rawDataAction}
    </span>
  ) : (inputAction ?? rawDataAction ?? undefined);
  const disclosure = !showDetails ? (
    <TranscriptDisclosure
      action={headerAction}
      failure={failureLabel}
      warning={warning}
      icon={<ToolActivityGlyph active={activityActive} appID={appID} icon={Icon} />}
      shimmerTitle={activityActive}
      summary={unconfirmed ? failureLabel : title.summary || undefined}
      title={title.label}
    />
  ) : (
    <TranscriptDisclosure
      action={headerAction}
      failure={failureLabel}
      warning={warning}
      icon={<ToolActivityGlyph active={activityActive} appID={appID} icon={Icon} />}
      open={open}
      shimmerTitle={activityActive}
      summary={unconfirmed ? failureLabel : title.summary || undefined}
      summaryTabIndex={markdown || title.genericACP || title.nativeFiles || title.taskList ? 0 : undefined}
      title={title.label}
      onSummaryClick={handleSummaryClick}
      onSummaryKeyDown={handleSummaryKeyDown}
      onToggle={handleToggle}
    >
      <div className="grid min-w-0 max-w-full gap-2">
        {title.genericACP ? <ACPToolDetails part={part} showRawInfo={showRawInfo} /> : null}
        {title.taskList ? <ScheduledTaskToolDetails {...title.taskList} /> : null}
        {markdown ? (
          <div className="pudding-markdown">
            <MarkdownCodeBlock allowHtmlImages={false} sessionID={sessionID} text={markdown} token={token} />
          </div>
        ) : null}
        {hasMediaPreview ? <ToolAttachmentMediaPreview attachments={part.attachments || []} imageVariant={screenshotTool ? "screenshot" : "content"} token={token} /> : null}
        {observationDetails ? (
          <pre className={cn("pudding-transcript-card min-w-0 max-h-64 overflow-auto p-2 font-mono text-xs",
            toolName === "builtin_computer_observe" || toolName === "builtin_computer_act" || toolName === "builtin_browser_observe" ? "whitespace-pre" : "whitespace-pre-wrap break-words")}>{observationDetails}</pre>
        ) : null}
        {showCodeDetails ? (
          <CodeToolDetails
            args={part.argsText || part.args}
            callID={part.id}
            liveStderr={part.liveStderr}
            liveStdout={part.liveStdout}
            name={toolName}
            nativeCommand={title.nativeCommand}
            nativeFiles={title.nativeFiles}
            result={liveResult?.value}
            sessionID={sessionID}
          />
        ) : null}
      </div>
    </TranscriptDisclosure>
  );
  return disclosure;
}

export function ToolAttachmentMediaPreview({
  attachments,
  imageVariant = "content",
  token,
}: {
  attachments: NonNullable<Extract<TurnPartVM, { type: "tool_use" }>["attachments"]>;
  imageVariant?: MarkdownImageCardVariant;
  token: string;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const images = attachments
    .filter((attachment) => isImageAttachment(attachment.mime, attachment.name))
    .map((attachment): ImageLightboxItem => ({
      id: attachment.id,
      name: attachment.name,
      size: attachment.size,
      url: attachmentResourceURL(attachment, token),
    }));
  const otherMedia = attachments.filter((attachment) => !isImageAttachment(attachment.mime, attachment.name));

  if (images.length === 0 && otherMedia.length === 0) {
    return null;
  }
  return (
    <>
      <div className="flex min-w-0 flex-wrap gap-2">
        {images.map((image, index) => (
          <MarkdownImageCard key={image.id || image.url} image={image} variant={imageVariant} onOpen={() => setOpenIndex(index)} />
        ))}
        {otherMedia.map((attachment) => (
          <AttachmentPart key={attachment.attachmentKey || attachment.url || attachment.id} attachment={attachment} token={token} />
        ))}
      </div>
      <ImageLightbox images={images} openIndex={openIndex} onOpenIndexChange={setOpenIndex} />
    </>
  );
}

type MarkdownSegment = { type: "markdown"; text: string } | { type: "image"; image: SafeHtmlImage };

type SafeHtmlImage = {
  alt: string;
  src: string;
  style: CSSProperties;
  title?: string;
};

type MarkdownImageItem = ImageLightboxItem & {
  sourceKey: string;
};

const MarkdownRenderContext = createContext<{
  codePreviewOptions?: Omit<MarkdownBodyProps, "text" | "messageID">;
  onResolvedLinkClick?: (href: string) => boolean;
  resolveImageURL?: (raw: string) => string;
  markdownImages: MarkdownImageItem[];
  imageIndexBySource: Map<string, number>;
  token: string;
  setImagePreviewIndex: (index: number | null) => void;
} | null>(null);

// Stable element types preserve code/image subtrees across streamed updates.
const markdownComponents: Components = {
  a({ children, href, node: _node, ...props }) {
    const { onResolvedLinkClick } = useContext(MarkdownRenderContext)!;
    const filePath = useMemo(() => extractFilePathFromHref(href), [href]);
    const hasMediaChild = useMemo(() => (
      Children.toArray(children).some(
        (child) => isValidElement(child) && (child.type === "img" || (typeof child.type === "string" && child.type === "img")),
      )
    ), [children]);
    const isFileLink = Boolean(filePath && !hasMediaChild);
    return (
      <a
        {...props}
        data-file-link={isFileLink ? "" : undefined}
        data-chat-image-path={chatImageLinkPath(href)}
        data-chat-text-path={chatTextLinkPath(href)}
        href={href ? markdownLinkHref(href) : undefined}
        role="link"
        tabIndex={0}
        target="_blank"
        rel="noreferrer noopener"
        className={cn(
          isFileLink
            ? "rounded-md px-1 py-0.5 -mx-0.5 font-sans font-medium text-[var(--markdown-link)] no-underline transition-colors hover:bg-[color-mix(in_oklch,var(--markdown-link)_12%,transparent)] hover:text-[var(--markdown-link-hover)] hover:no-underline [overflow-wrap:anywhere]"
            : undefined,
          props.className,
        )}
        onClick={(event) => {
          event.preventDefault();
          if (href) onResolvedLinkClick?.(href);
        }}
        onAuxClick={(event) => { event.preventDefault(); if (event.button === 1 && href) onResolvedLinkClick?.(href); }}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (href) onResolvedLinkClick?.(href); } }}
      >
        {isFileLink ? (
          // Keep both elements inline so Chromium's triple-click selection crosses the icon.
          <ProjectFileTypeIcon
            className="mr-1 inline select-none [&>svg]:inline [&>svg]:size-3.5 [&>svg]:align-[-0.125em]"
            path={filePath!}
          />
        ) : null}
        {children}
      </a>
    );
  },
  img({ alt, node: _node, src }) {
    const { onResolvedLinkClick, resolveImageURL, imageIndexBySource, markdownImages, token, setImagePreviewIndex } = useContext(MarkdownRenderContext)!;
    const label = alt || src || "";
    if (!src) {
      return label ? <span>{label}</span> : null;
    }
    if (resolveImageURL) {
      return (
        <img
          alt={label}
          className="my-3 max-h-[70vh] max-w-full rounded-md border object-contain"
          decoding="async"
          loading="lazy"
          src={src}
        />
      );
    }
    const sourceKey = attachmentPathFromMarkdownURL(src);
    if (sourceKey) {
      const imageIndex = imageIndexBySource.get(sourceKey);
      const image =
        imageIndex !== undefined
          ? markdownImages[imageIndex]
          : {
              id: sourceKey,
              name: label || attachmentNameFromPath(sourceKey),
              sourceKey,
              url: attachmentResourceURL({ url: sourceKey }, token),
            };
      if (image.url) {
        return (
          <MarkdownImageCard
            image={image}
            onOpen={() => {
              if (imageIndex !== undefined) {
                setImagePreviewIndex(imageIndex);
              }
            }}
          />
        );
      }
    }
    return (
      <a href={markdownLinkHref(src)} data-chat-image-path={chatImageLinkPath(src)} role="link" tabIndex={0} target="_blank" rel="noreferrer noopener"
        onClick={(event) => { event.preventDefault(); onResolvedLinkClick?.(src); }}
        onAuxClick={(event) => { event.preventDefault(); if (event.button === 1) onResolvedLinkClick?.(src); }}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onResolvedLinkClick?.(src); } }}>
        {label}
      </a>
    );
  },
  pre({ children }) {
    const { codePreviewOptions } = useContext(MarkdownRenderContext)!;
    const block = getCodeBlock(children);
    if (!block) {
      return <pre tabIndex={-1}>{children}</pre>;
    }
    if (codePreviewOptions && /^(?:md|markdown)$/i.test(block.lang ?? "")) {
      return <MarkdownCodeBlock {...codePreviewOptions} lang={block.lang} text={block.code} />;
    }
    return <CodeBlock code={block.code} lang={block.lang} />;
  },
  table({ children, node: _node, ...props }) {
    return (
      <div className="table-wrap pudding-transcript-card">
        <table {...props}>{children}</table>
      </div>
    );
  },
};

type MarkdownBodyProps = {
  allowHtmlImages?: boolean;
  messageBody?: boolean;
  messageID?: string;
  onResolvedLinkClick?: (href: string) => boolean;
  previewCodeFences?: boolean;
  resolveImageURL?: (raw: string) => string;
  resolveLinkURL?: (raw: string) => string;
  sessionID?: string;
  streaming?: boolean;
  text: string;
  token?: string;
};

export function MarkdownCodeBlock({
  lang = "markdown",
  text,
  ...options
}: Omit<MarkdownBodyProps, "messageID" | "previewCodeFences"> & { lang?: string }) {
  return <CodeBlock code={text} lang={lang} preview={<MarkdownBody {...options} text={text} previewCodeFences={false} />} />;
}

export const MarkdownBody = memo(function MarkdownBody({
  allowHtmlImages = true,
  messageBody,
  messageID,
  onResolvedLinkClick,
  previewCodeFences = true,
  resolveImageURL,
  resolveLinkURL,
  sessionID,
  streaming = false,
  text,
  token = "",
}: MarkdownBodyProps) {
  const [imagePreviewIndex, setImagePreviewIndex] = useState<number | null>(null);
  const markdownImages = useMemo(() => extractMarkdownImageItems(text, token), [text, token]);
  const imageIndexBySource = useMemo(() => new Map(markdownImages.map((item, index) => [item.sourceKey, index])), [markdownImages]);
  const openLink = useMarkdownLink({ sessionID, token, previewSessionImages: true });
  const handleLink = useCallback((href: string) => onResolvedLinkClick?.(href) || openLink(href), [onResolvedLinkClick, openLink]);
  const context = useMemo(() => ({
    onResolvedLinkClick: handleLink, resolveImageURL, markdownImages, imageIndexBySource, token, setImagePreviewIndex,
    codePreviewOptions: previewCodeFences ? { allowHtmlImages, onResolvedLinkClick, resolveImageURL, resolveLinkURL, sessionID, streaming, token } : undefined,
  }), [handleLink, resolveImageURL, markdownImages, imageIndexBySource, token, previewCodeFences, allowHtmlImages, onResolvedLinkClick, resolveLinkURL, sessionID, streaming]);
  const segments = allowHtmlImages ? splitMarkdownHtmlImages(text) : [{ type: "markdown" as const, text }];
  const hasHtmlImage = segments.some((segment) => segment.type === "image");
  const urlTransform: UrlTransform = (raw, key, node) => {
    if ((key === "src" || node.tagName === "img") && resolveImageURL) {
      return resolveImageURL(raw);
    }
    if (key === "href" && resolveLinkURL) {
      return resolveLinkURL(raw);
    }
    return markdownUrlTransform(raw, key, node);
  };

  return (
    <MarkdownRenderContext.Provider value={context}>
      <div
        className={cn("pudding-markdown pudding-markdown-transcript", hasHtmlImage && "pudding-markdown-html-images")}
        data-transcript-message-text={messageBody}
        data-transcript-message-id={messageID}
        data-chat-image-session={resolveImageURL ? undefined : sessionID}
      >
        {segments.map((segment, index) => {
          if (segment.type === "image") {
            return (
              <img
                key={`html-img-${index}`}
                alt={segment.image.alt}
                decoding="async"
                loading="lazy"
                src={segment.image.src}
                style={segment.image.style}

              />
            );
          }
          if (!segment.text) {
            return null;
          }
          return (
            <ReactMarkdown
              key={`md-${index}`}
              components={markdownComponents}
              remarkPlugins={streaming && index === segments.length - 1 ? [remarkGfm, remarkStreamingLink] : [remarkGfm]}
              urlTransform={urlTransform}
            >
              {segment.text}
            </ReactMarkdown>
          );
        })}
      </div>
      <ImageLightbox images={markdownImages} openIndex={imagePreviewIndex} onOpenIndexChange={setImagePreviewIndex} />
    </MarkdownRenderContext.Provider>
  );
});

type MarkdownImageCardVariant = "content" | "screenshot" | "call";

function MarkdownImageCard({
  image,
  onOpen,
  variant = "content",
}: {
  image: ImageLightboxItem;
  onOpen: () => void;
  variant?: MarkdownImageCardVariant;
}) {
  const { t } = useI18n();
  const [downloading, setDownloading] = useState(false);

  return (
    <span
      className={cn(
        "pudding-transcript-card group/image relative my-2 overflow-hidden",
        variant === "screenshot" ? "block aspect-video w-36" : "inline-flex shrink-0",
        variant === "call" && "size-20",
        variant === "content" && "size-36",
      )}
    >
      <button
        className="block h-full w-full"
        type="button"
        onClick={onOpen}
      >
        <img
          alt={image.name}
          className="h-full w-full object-contain"
          decoding="async"
          loading="lazy"
          src={image.url}
        />
      </button>
      <button
        aria-label={t("imageLightbox.download")}
        className="pudding-round-action absolute top-1.5 right-1.5 inline-flex size-6 items-center justify-center bg-black/55 text-white opacity-0 shadow-sm backdrop-blur-xs transition-opacity hover:bg-black/75 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50 group-hover/image:opacity-100"
        disabled={downloading}
        title={t("imageLightbox.download")}
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          if (downloading) return;
          setDownloading(true);
          void downloadImageWithToast(image, t).finally(() => setDownloading(false));
        }}
      >
        <Download className="size-3.5" />
      </button>
    </span>
  );
}

function extractMarkdownImageItems(text: string, token: string): MarkdownImageItem[] {
  const out: MarkdownImageItem[] = [];
  const pattern = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const sourceKey = attachmentPathFromMarkdownURL(stripMarkdownImageURL(match[2] || ""));
    if (!sourceKey) {
      continue;
    }
    const name = (match[1] || "").trim() || attachmentNameFromPath(sourceKey);
    out.push({
      id: `markdown-image:${out.length}:${sourceKey}`,
      name,
      sourceKey,
      url: attachmentResourceURL({ url: sourceKey }, token),
    });
  }
  return out;
}

function stripMarkdownImageURL(value: string): string {
  return value.trim().replace(/^<|>$/g, "");
}

function attachmentPathFromMarkdownURL(value: string | undefined): string {
  const raw = (value || "").trim();
  if (!raw) {
    return "";
  }
  if (isAttachmentPath(raw)) {
    return raw;
  }
  try {
    const url = new URL(raw, window.location.href);
    const path = `${url.pathname}${url.search}`;
    return isAttachmentPath(path) ? path : "";
  } catch {
    return "";
  }
}

function isAttachmentPath(value: string): boolean {
  return /^\/sessions\/[^/]+\/attachments\//.test(value);
}

function attachmentNameFromPath(path: string): string {
  const clean = path.split("?")[0] || "";
  const name = clean.split("/").filter(Boolean).pop() || "image";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

const htmlImageParser = unified().use(remarkParse).use(remarkGfm);

function splitMarkdownHtmlImages(text: string): MarkdownSegment[] {
  if (!/<img\b/i.test(text)) return [{ type: "markdown", text }];
  const segments: MarkdownSegment[] = [];
  let lastIndex = 0;

  function visit(node: Nodes) {
    if ("children" in node) {
      node.children.forEach(visit);
      return;
    }
    if (node.type !== "html") return;
    const start = node.position!.start.offset!;
    const html = text.slice(start, node.position!.end.offset);
    for (const match of html.matchAll(/<img\b([^>]*)\/?>/gi)) {
      const image = parseSafeHtmlImage(match[1]);
      if (!image) continue;
      const index = start + match.index;
      if (index > lastIndex) segments.push({ type: "markdown", text: text.slice(lastIndex, index) });
      segments.push({ type: "image", image });
      lastIndex = index + match[0].length;
    }
  }
  visit(htmlImageParser.parse(text));
  const after = text.slice(lastIndex);
  if (after || segments.length === 0) {
    segments.push({ type: "markdown", text: after });
  }
  return segments;
}

function parseSafeHtmlImage(attrs: string): SafeHtmlImage | null {
  const src = safeHtmlImageSrc(readHtmlAttr(attrs, "src") || "");
  if (!src) {
    return null;
  }
  const title = decodeBasicHtmlEntities(readHtmlAttr(attrs, "title") || "").trim();
  return {
    alt: decodeBasicHtmlEntities(readHtmlAttr(attrs, "alt") || "").trim(),
    src,
    style: readSafeHtmlImageStyle(attrs),
    ...(title ? { title } : {}),
  };
}

function readHtmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
  const match = re.exec(attrs);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function safeHtmlImageSrc(raw: string): string | null {
  const src = decodeBasicHtmlEntities(raw).trim();
  if (!src) {
    return null;
  }
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(src)) {
    return src;
  }
  if (src.startsWith("/files/") || src.startsWith("/captures/") || src.startsWith("/attachments/")) {
    return src;
  }
  try {
    const url = new URL(src);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return src;
    }
  } catch {
    return null;
  }
  return null;
}

function readSafeHtmlImageStyle(attrs: string): CSSProperties {
  const style: CSSProperties = { maxWidth: "100%" };
  const attrWidth = safeHtmlImageLength(readHtmlAttr(attrs, "width"));
  const attrHeight = safeHtmlImageLength(readHtmlAttr(attrs, "height"));
  if (attrWidth) {
    style.width = attrWidth;
  }
  if (attrHeight) {
    style.height = attrHeight;
  }

  for (const part of decodeBasicHtmlEntities(readHtmlAttr(attrs, "style") || "").split(";")) {
    const [rawName, ...rawValue] = part.split(":");
    const name = rawName?.trim().toLowerCase();
    const value = rawValue.join(":").trim();
    if (!name || !value) {
      continue;
    }
    if (name === "width") {
      const safe = safeHtmlImageLength(value);
      if (safe) style.width = safe;
    } else if (name === "height") {
      const safe = safeHtmlImageLength(value);
      if (safe) style.height = safe;
    } else if (name === "border-radius") {
      const safe = safeHtmlImageSpacing(value);
      if (safe) style.borderRadius = safe;
    } else if (name === "float") {
      if (value === "left" || value === "right" || value === "none") {
        style.float = value;
      }
    } else if (name === "margin") {
      const safe = safeHtmlImageSpacing(value);
      if (safe) style.margin = safe;
    } else if (name === "margin-left") {
      const safe = safeHtmlImageLength(value);
      if (safe) style.marginLeft = safe;
    } else if (name === "margin-right") {
      const safe = safeHtmlImageLength(value);
      if (safe) style.marginRight = safe;
    } else if (name === "margin-top") {
      const safe = safeHtmlImageLength(value);
      if (safe) style.marginTop = safe;
    } else if (name === "margin-bottom") {
      const safe = safeHtmlImageLength(value);
      if (safe) style.marginBottom = safe;
    } else if (name === "object-fit" && /^(contain|cover|fill|none|scale-down)$/i.test(value)) {
      style.objectFit = value.toLowerCase() as CSSProperties["objectFit"];
    }
  }
  return style;
}

function safeHtmlImageSpacing(raw: string | undefined): string | undefined {
  const parts = decodeBasicHtmlEntities(raw || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 4) {
    return undefined;
  }
  const safeParts = parts.map(safeHtmlImageLength);
  return safeParts.every(Boolean) ? safeParts.join(" ") : undefined;
}

function safeHtmlImageLength(raw: string | undefined): string | undefined {
  const value = decodeBasicHtmlEntities(raw || "").trim().toLowerCase();
  if (!value) {
    return undefined;
  }
  if (/^\d{1,4}$/.test(value)) {
    return `${value}px`;
  }
  if (/^\d{1,4}px$/.test(value) || /^(?:100|[1-9]?\d)%$/.test(value)) {
    return value;
  }
  return undefined;
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

const markdownUrlTransform: UrlTransform = (raw, key, node) => {
  if (key === "src" || node.tagName === "img") {
    return attachmentPathFromMarkdownURL(raw);
  }
  // The custom anchor component sanitizes its DOM href and dispatches the raw
  // target. Do not resolve it against the application's own origin here.
  return key === "href" ? raw : undefined;
};

type CodeElementProps = {
  children?: ReactNode;
  className?: string;
};

function getCodeBlock(children: ReactNode) {
  const child = Children.toArray(children)[0];
  if (!isValidElement<CodeElementProps>(child) || child.type !== "code") {
    return null;
  }
  const lang = /language-([^\s]+)/.exec(child.props.className || "")?.[1];
  return {
    code: codeText(child.props.children).replace(/\n$/, ""),
    lang,
  };
}

function codeText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => (typeof child === "string" || typeof child === "number" ? String(child) : ""))
    .join("");
}

const CodeBlock = memo(function CodeBlock({
  code,
  lang,
  preview,
  actionTabIndex = -1,
}: {
  code: string;
  lang?: string;
  preview?: ReactNode;
  actionTabIndex?: number;
}) {
  const { t } = useI18n();
  const [wrapLines, setWrapLines] = useState(true);
  const [showSource, setShowSource] = useState(false);
  const showingPreview = Boolean(preview) && !showSource;
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (resetTimer.current) {
        window.clearTimeout(resetTimer.current);
      }
    };
  }, []);
  const langLabel = lang?.trim() || "";
  const wrapActionLabel = t(wrapLines ? "transcript.codeNoWrap" : "transcript.codeWrap");
  const viewActionLabel = t(showingPreview ? "project.browserSource" : "editor.preview");
  return (
    <div className={cn("pudding-transcript-card code-block-wrap", preview && "max-h-[min(20rem,50dvh)]")} data-wrap={preview ? undefined : wrapLines}>
      <div className="pudding-transcript-card-header code-block-header">
        <span className="code-block-lang">{langLabel}</span>
        <div className="code-block-actions">
          {preview ? (
            <Button
              aria-label={viewActionLabel}
              className="pudding-round-action code-block-action"
              size="icon-xs"
              title={viewActionLabel}
              type="button"
              variant="ghost"
              onClick={() => setShowSource(current => !current)}
            >
              {showingPreview ? <Code2 className="size-3" /> : <Eye className="size-3" />}
            </Button>
          ) : (
            <Button
              aria-label={wrapActionLabel}
              aria-pressed={wrapLines}
              className="pudding-round-action code-block-action"
              size="icon-xs"
              tabIndex={actionTabIndex}
              title={wrapActionLabel}
              type="button"
              variant="ghost"
              onClick={() => setWrapLines((current) => !current)}
            >
              <WrapText className="size-3" />
            </Button>
          )}
          <Button
            aria-label={t(copied ? "common.copied" : "common.copy")}
            className="pudding-round-action code-block-action"
            data-copied={copied ? "1" : undefined}
            size="icon-xs"
            tabIndex={actionTabIndex}
            title={t(copied ? "common.copied" : "common.copy")}
            type="button"
            variant="ghost"
            onClick={() => {
              void copyText(code).then(() => {
                setCopied(true);
                if (resetTimer.current) {
                  window.clearTimeout(resetTimer.current);
                }
                resetTimer.current = window.setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
          </Button>
        </div>
      </div>
      {showingPreview ? (
        <div className="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto px-3.5 py-2">{preview}</div>
      ) : (
        <div className="code-block-scroll">
          <HighlightedCode code={code} lang={lang} />
        </div>
      )}
    </div>
  );
});

function formatToolResult(content: string | undefined) {
  if (!content) {
    return null;
  }
  const trimmed = content.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = parseJSON(trimmed);
  if (parsed.ok) {
    return {
      fieldCount: fieldCount(parsed.value),
      text: JSON.stringify(parsed.value, null, 2),
      value: parsed.value,
    };
  }
  return { fieldCount: null, text: trimmed, value: null };
}

function parseJSON(value: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(value) };
  } catch {
    return { ok: false };
  }
}

function fieldCount(value: unknown): number | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.keys(value).length;
  }
  if (Array.isArray(value)) {
    return value.length;
  }
  return null;
}

function toolTitle(
  part: Extract<TurnPartVM, { type: "tool_use" }>,
  result: ReturnType<typeof formatToolResult>,
  elapsed: string,
  t: TranscriptTranslate,
  markdown?: string,
  failed = toolFailed(part, result),
  patch?: ReturnType<typeof nativeFilePatch>,
) {
  const name = part.name || part.resultName || "";
  const operation = acpOperation(part);
  const command = result && !failed && !acpToolCancelled(part) ? completedCommand(part, result.value) : undefined;
  const runningCommand = part.phase === "running" && (!part.approval || part.approval.status === "approved") &&
    (name === "builtin_command_run" || acpToolDisplayMetadata[name]?.commandResult || operation?.commandResult);
  if (runningCommand || (command && !isCodeToolName(name))) {
    const terminal = nativeCommandPresentation(normalizeRawToolValue(part.argsText || part.args), result?.value, command);
    const label = operation ? t(operation.nameKey) : toolDisplayName(name, t("transcript.tool"), t);
    if (terminal.output) {
      const summary = terminal.preview || commandExitLabel(terminal.output.exitCode, t);
      return { label, summary, nativeCommand: terminal };
    }
    if (terminal.preview) {
      return {
        label: t("transcript.toolRunningName").replace("{name}", label),
        summary: [elapsed, terminal.preview].filter(Boolean).join(" · "),
        nativeCommand: name === "builtin_command_run" ? undefined : terminal,
      };
    }
  }
  if (operation) {
    const unknownACP = operation.kind === "other";
    const label = t(operation.nameKey);
    const target = acpOperationSummary(operation, name, normalizeRawToolValue(part.argsText || part.args), result?.value, t);
    const status = acpToolCancelled(part) ? t("transcript.codeCancelled")
      : failed ? t("transcript.toolFailed")
      : part.phase === "running" ? elapsed : "";
    return {
      label: !unknownACP && part.phase === "running" ? t("transcript.toolRunningName").replace("{name}", label) : label,
      summary: [status, target].filter(Boolean).join(" · "),
      genericACP: true, unknownACP,
    };
  }
  const args = part.argsText || part.args;
  const scheduled = name === "builtin_scheduled_task";
  const scheduleInput = scheduled ? asPlainRecord(normalizeRawToolValue(args)) : null;
  const scheduleReceipt = scheduled ? asPlainRecord(result?.value) : null;
  const baseTitle = toolDisplayName(name, t("transcript.tool"), t, scheduled ? scheduleInput ?? scheduleReceipt : args, part.toolKind);
  if (part.phase === "streaming_args") {
    return { label: t("transcript.toolPreparingName").replace("{name}", baseTitle), summary: "" };
  }
  if (part.phase === "running") {
    const target = scheduleInput?.action === "delete_many" && Array.isArray(scheduleInput.tasks)
      ? t("schedule.tool.count", { count: scheduleInput.tasks.length })
      : typeof scheduleInput?.name === "string" ? scheduleInput.name : "";
    return {
      label: t("transcript.toolRunningName").replace("{name}", baseTitle),
      summary: target ? [elapsed, target].filter(Boolean).join(" · ") : elapsed,
    };
  }
  if (acpToolCancelled(part)) return { label: baseTitle, summary: t("transcript.codeCancelled") };
  if (scheduled) {
    if (failed) {
      if (scheduleReceipt?.error === "schedule_conflict") {
        return { label: baseTitle, summary: t(scheduleInput?.action === "delete_many" ? "schedule.tool.conflict" : "schedule.conflict") };
      }
      return { label: baseTitle, summary: t("transcript.toolFailed") };
    }
    const items = scheduleReceipt?.result;
    if (Array.isArray(items)) {
      const deleted = scheduleReceipt?.action === "delete_many";
      return {
        label: baseTitle,
        summary: t(deleted ? "schedule.tool.deletedCount" : "schedule.tool.count", { count: items.length }),
        taskList: items.length ? { items, deleted } : undefined,
      };
    }
    return { label: baseTitle, summary: items ? <ScheduledTaskToolSummary result={items} /> : "" };
  }
  if (patch) return { label: baseTitle, summary: patchSummary(patch, t, patch.target), nativeFiles: patch.files };
  if (command && name === "builtin_command_run") {
    const input = asPlainRecord(normalizeRawToolValue(part.argsText || part.args));
    const text = command.command || input?.command;
    if (typeof text === "string" && text.trim()) return { label: baseTitle, summary: text.trim().replace(/\s+/g, " ").slice(0, 100) };
  }
  if (name === "antigravity.ask_question" && (part.summaryKind === "question_asked" ||
    (part.resultOk && (result?.value as { status?: string } | undefined)?.status === "awaiting_user"))) {
    return { label: baseTitle, summary: t("transcript.toolQuestionAsked") };
  }
  if (currentDisplayToolName(name) === PUDDING_HANDOFF_EXECUTION || name === PUDDING_SUBMIT_REVIEW) {
    if (part.summaryKind === "handoff_unverified") return { label: baseTitle, summary: t("transcript.handoffUnverified") };
    const notice = handoffNotice(part);
    if (notice) return { label: baseTitle, summary: t(notice) };
    const status = asPlainRecord(result?.value)?.status;
    if (status === "blocked") return { label: baseTitle, summary: t("transcript.handoffBlocked") };
    if (status === "failed" || failed) return { label: baseTitle, summary: t(name === PUDDING_SUBMIT_REVIEW ? "transcript.toolFailed" : "transcript.handoffFailed") };
    return { label: baseTitle, summary: markdown ? markdownToolSummary(markdown) : "" };
  }
  const semanticSummary = semanticToolSummary(part, result);
  if (failed) {
    const unknownName = unknownToolName(part, result);
    if (unknownName) {
      return { label: t("transcript.toolUnknown"), summary: unknownName };
    }
    const capabilitySummary = capabilityToolSummary(part, result, t);
    const codeSummary = codeToolSummary(part.name || part.resultName || "", part.argsText || part.args, result?.value, t);
    return { label: baseTitle, summary: capabilitySummary || codeSummary || semanticSummary || t("transcript.toolFailed") };
  }
  if (name === PLAN_UPDATE_TOOL) {
    const steps = builtinPlanSteps(args, result?.value);
    return {
      label: baseTitle,
      summary: steps ? t("transcript.toolAgentStepsProgress", {
        done: steps.filter(step => step.status === "completed").length, total: steps.length,
      }) : "",
    };
  }
  const hostTool = partHostToolKind(part);
  if (hostTool) {
    const args = puddingHostToolArgs(part.name || part.resultName, normalizeRawToolValue(part.argsText || part.args));
    const target = args?.[hostTool === "tools" ? "query" : "tool"];
    // ACP rawOutput contains protocol fields; their count is not a tool result.
    return { label: baseTitle, summary: typeof target === "string" ? toolDisplayName(target, "", t) : "" };
  }
  if (name.startsWith("codex.")) {
    return { label: baseTitle, summary: acpToolSummary(name, normalizeRawToolValue(part.argsText || part.args), result?.value, t) };
  }
  if (isACPTool(name)) {
    const args = markdown ? { plan: markdown } : normalizeRawToolValue(part.argsText || part.args);
    const value = result?.value as { rawOutput?: unknown } | null;
    return { label: baseTitle, summary: acpToolSummary(name, args, normalizeRawToolValue(value?.rawOutput), t) };
  }
  if ((part.name || part.resultName) === "builtin_request_user_input" ||
    (part.name || part.resultName || "").startsWith("builtin_assistant_")) {
    // Answer state comes from the question resource, not the immutable
    // historical awaiting_user result (a late answer can follow that result).
    // Profile/task receipts should not count metadata as information retrieved.
    return { label: baseTitle, summary: "" };
  }
  const capabilitySummary = capabilityToolSummary(part, result, t);
  if (capabilitySummary) {
    return { label: baseTitle, summary: capabilitySummary };
  }
  const codeSummary = codeToolSummary(part.name || part.resultName || "", part.argsText || part.args, result?.value, t);
  if (codeSummary) {
    return { label: baseTitle, summary: codeSummary };
  }
  if (semanticSummary) {
    return { label: baseTitle, summary: semanticSummary };
  }
  const summary = toolProtocolSummary(part, t);
  if (summary) {
    return { label: baseTitle, summary };
  }
  const structuralSummary = toolStructuralSummary(result, t);
  if (structuralSummary) {
    return { label: baseTitle, summary: structuralSummary };
  }
  return { label: baseTitle, summary: "" };
}

function semanticToolSummary(
  part: Extract<TurnPartVM, { type: "tool_use" }>,
  result: ReturnType<typeof formatToolResult>,
) {
  const name = part.name || part.resultName || "";
  const normalizedArgs = normalizeRawToolValue(part.argsText || part.args);
  const args = normalizedArgs && typeof normalizedArgs === "object" && !Array.isArray(normalizedArgs)
    ? (normalizedArgs as Record<string, unknown>)
    : null;
  const readArg = (key: string) => {
    const value = args?.[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const compact = (value: string, limit = 72) => (value.length > limit ? `${value.slice(0, limit)}…` : value);
  const compactURL = (raw: string) => {
    const cleaned = raw.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
    return compact(cleaned, 72);
  };

  if (pluginLoadToolNames.has(name)) {
    const pluginID = readArg("plugin_id") || readArg("app_id");
    const skillID = readArg("skill_id");
    const connectionID = readArg("connection_id");
    const parts = [pluginID];
    if (skillID && skillID !== pluginID) parts.push(skillID);
    if (connectionID) parts.push(connectionID);
    return compact(parts.filter(Boolean).join(" · "));
  }

  if (name === "builtin_rest_request") {
    const method = (readArg("method") || "GET").toUpperCase();
    const endpoint = readArg("endpoint");
    const connection = readArg("connection");
    const path = readArg("path");
    const target = [endpoint, connection].filter(Boolean).join(":");
    const status = result?.value && typeof result.value === "object" && !Array.isArray(result.value)
      ? (result.value as Record<string, unknown>).status
      : undefined;
    const statusSuffix = typeof status === "number" && status >= 400 ? ` · ${status}` : "";
    const summary = [method, target, path].filter(Boolean).join(" ");
    return summary ? compact(`${summary}${statusSuffix}`, 84) : "";
  }

  if (name === "builtin_graphql_request") {
    const endpoint = readArg("endpoint");
    const connection = readArg("connection");
    const query = readArg("query");
    const opName = /(?:query|mutation|subscription)\s+([A-Za-z_]\w*)/.exec(query)?.[1] || "";
    const target = [endpoint, connection].filter(Boolean).join(":");
    return compact([target, opName].filter(Boolean).join(" · "));
  }

  if (name === "builtin_graphql_introspect") {
    return compact([readArg("endpoint"), readArg("type_name")].filter(Boolean).join(" · "));
  }

  if (name === "builtin_graphql_search") {
    return compact([readArg("endpoint"), readArg("query")].filter(Boolean).join(" · "));
  }

  if (name === "builtin_web_search" || name === "builtin_history_search") {
    return compact(readArg("query"));
  }

  if (name === "builtin_web_fetch" || name === "builtin_browser_open") {
    return compactURL(readArg("url"));
  }

  if (name === "builtin_skill_read" || name === "builtin_skill_validate") {
    return compact(readArg("skill_id"));
  }

  if (name === "builtin_weather_get") {
    return compact(readArg("location"));
  }

  if (name === "builtin_session_read" || name === "builtin_session_send") {
    return compact(readArg("session_id"));
  }

  if (name === "builtin_session_list") {
    return compact([readArg("project_id"), readArg("query")].filter(Boolean).join(" · "));
  }

  if (name === "builtin_plugin_save") {
    return compact([readArg("operation"), readArg("plugin_id")].filter(Boolean).join(" "));
  }

  return "";
}

function unknownToolName(part: Extract<TurnPartVM, { type: "tool_use" }>, result: ReturnType<typeof formatToolResult>) {
  const value = result?.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "";
  }
  const record = value as Record<string, unknown>;
  if (record.reason !== "unknown_tool") {
    return "";
  }
  const toolName = typeof record.tool === "string" ? record.tool : "";
  return toolName || part.name || part.resultName || "";
}

function capabilityToolSummary(
  part: Extract<TurnPartVM, { type: "tool_use" }>,
  result: ReturnType<typeof formatToolResult>,
  t: (key: string) => string,
) {
  if (currentDisplayToolName(part.name || part.resultName) !== "builtin_request_capability") {
    return "";
  }
  const value = result?.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "";
  }
  const status = String((value as Record<string, unknown>).status || "");
  switch (status) {
    case "approved":
      return t("transcript.approvalApproved");
    case "denied":
      return t("transcript.approvalDenied");
    case "already_available":
      return t("transcript.capabilityAlreadyAvailable");
    default:
      return "";
  }
}

function toolProtocolSummary(part: Extract<TurnPartVM, { type: "tool_use" }>, t: (key: string) => string) {
  if (!part.summaryKind) {
    return "";
  }
  const count = String(part.summaryCount ?? 0);
  switch (part.summaryKind) {
    case "returned_fields":
      return t("transcript.toolReturnedFields").replace("{count}", count);
    case "returned_items":
      return t("transcript.toolReturnedItems").replace("{count}", count);
    case "read_chars":
      return t("transcript.toolReadChars").replace("{count}", count);
    case "read_files":
      return t("transcript.toolReadFiles").replace("{count}", count);
    case "changed_lines":
      return t("transcript.toolChangedLines").replace("{count}", count);
    default:
      return "";
  }
}

function toolMissingPath(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  return isCodeToolName(part.name || part.resultName || "") && isMissingPathResult(formatToolResult(part.resultContent)?.value);
}

function acpToolCancelled(part: Extract<TurnPartVM, { type: "tool_use" }>): boolean {
  const name = part.name || part.resultName || "";
  return Boolean(part.mcpCall && part.resultOk !== false && part.phase !== "error" && acpToolCancelled(part.mcpCall)) || (isACPTool(name) || name.startsWith("codex.") || Boolean(part.toolKind)) &&
    (part.summaryKind === "cancelled" || part.resultContent === "cancelled");
}

function handoffNotice(part: Extract<TurnPartVM, { type: "tool_use" }>) {
  if (part.summaryKind === "handoff_steered") return "transcript.handoffSteered";
  if (part.summaryKind === "handoff_decision") return "transcript.handoffDecision";
  if (part.summaryKind === "cancelled" && currentDisplayToolName(part.name || part.resultName) === PUDDING_HANDOFF_EXECUTION) {
    return "transcript.codeProcessStatus.stopped";
  }
}

function toolFailed(part: ProcessTool, result?: ReturnType<typeof formatToolResult>): boolean {
  if (part.mcpCall && toolFailed(part.mcpCall)) {
    // Codex reports a non-OK review as a failed MCP call too. Only suppress
    // that duplicate when the wrapper actually delivered the same receipt.
    if (part.summaryKind !== "handoff_decision") return true;
    const wrapper = asPlainRecord(normalizeRawToolValue(part.mcpCall.resultContent));
    const content = asPlainRecord(wrapper?.result)?.content;
    return Boolean(wrapper?.error) || !Array.isArray(content) || !content.some(item => item?.text === part.resultContent);
  }
  if (part.resultOk !== false && part.phase !== "error") return false;
  if (part.summaryKind === "question_asked" || handoffNotice(part)) return false;
  if (toolMissingPath(part) || acpToolCancelled(part)) return false;
  if (part.approval && part.approval.status !== "approved") return true;
  const command = completedCommand(part, result ? result.value : normalizeRawToolValue(part.resultContent));
  return !command || commandExitCode(command) === 0;
}

function toolStructuralSummary(result: ReturnType<typeof formatToolResult>, t: (key: string) => string) {
  const value = result?.value;
  if (Array.isArray(value)) {
    return t("transcript.toolReturnedItems").replace("{count}", String(value.length));
  }
  if (!value || typeof value !== "object") {
    return "";
  }
  const recordCount = resultRecordCount(value as Record<string, unknown>);
  if (recordCount != null) {
    return t("transcript.toolReturnedItems").replace("{count}", String(recordCount));
  }
  const count = Object.keys(value).length;
  return count > 0 ? t("transcript.toolReturnedFields").replace("{count}", String(count)) : "";
}

function resultRecordCount(value: Record<string, unknown>) {
  const preferredKeys = ["results", "items", "records", "data", "rows", "files", "matches"];
  for (const key of preferredKeys) {
    if (Array.isArray(value[key])) {
      return value[key].length;
    }
  }
  const arrays = Object.values(value).filter(Array.isArray);
  return arrays.length === 1 ? arrays[0].length : null;
}

function normalizeRawToolValue(value: unknown) {
  if (typeof value !== "string") {
    return value ?? null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = parseJSON(trimmed);
  return parsed.ok ? parsed.value : trimmed;
}

function rawToolJSON(toolName: string, args: unknown, result: unknown) {
  return JSON.stringify(
    {
      tool: toolName,
      input: normalizeRawToolValue(args),
      output: normalizeRawToolValue(result),
    },
    null,
    2,
  );
}

function ACPToolDetails({ part, showRawInfo }: {
  part: Extract<TurnPartVM, { type: "tool_use" }>;
  showRawInfo: boolean;
}) {
  const name = part.name || part.resultName || "";
  return (
    <pre className="pudding-transcript-card min-w-0 max-h-64 overflow-auto whitespace-pre-wrap break-words p-2 font-mono text-xs">
      {showRawInfo ? rawToolJSON(name, part.argsText || part.args, part.resultContent) : name}
    </pre>
  );
}

function RawToolDataButton({
  args,
  result,
  title,
  toolName,
  mcpCall,
  hasExecution,
}: {
  args: unknown;
  result: unknown;
  title: string;
  toolName: string;
  mcpCall?: Extract<TurnPartVM, { type: "tool_use" }>;
  hasExecution: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState("tool");
  const showTabs = Boolean(mcpCall && hasExecution);
  const showMCP = !hasExecution || view === "mcp";
  const actionLabel = hasExecution ? t("transcript.codeRawData") : t("transcript.mcpCallRecord");
  const rawJSON = useMemo(() => {
    if (!open) return "";
    return showMCP && mcpCall
      ? rawToolJSON(mcpCall.name || mcpCall.resultName || "", mcpCall.argsText || mcpCall.args, mcpCall.resultContent)
      : rawToolJSON(toolName, args, result);
  }, [open, showMCP, toolName, args, result, mcpCall]);
  return (
    <>
      <Button
        aria-label={actionLabel}
        aria-haspopup="dialog"
        className={cn(
          "pudding-round-action size-5 text-muted-foreground/70 opacity-0 transition-opacity group-hover/disclosure:opacity-100 hover:bg-interactive-hover hover:text-foreground focus-visible:opacity-100",
          open && "bg-interactive-selected text-foreground opacity-100",
        )}
        size="icon-xs"
        tabIndex={mcpCall ? 0 : -1}
        title={actionLabel}
        type="button"
        variant="ghost"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setView(hasExecution ? "tool" : "mcp");
          setOpen(true);
        }}
      >
        {hasExecution ? <Braces className="size-3" /> : <Plug className="size-3" />}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          aria-describedby={undefined}
          className={cn("pudding-dialog-content flex max-h-[82vh] flex-col gap-3 sm:max-w-2xl", showTabs && "h-[82vh]")}
        >
          <DialogHeader className="shrink-0 pr-8">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <span className="truncate">{title}</span>
              <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                {actionLabel}
              </span>
            </DialogTitle>
          </DialogHeader>
          {showTabs ? (
            <Tabs value={view} onValueChange={setView} className="min-h-0 min-w-0 flex-1">
              <TabsList aria-label={t("transcript.codeRawData")} className="shrink-0">
                <TabsTrigger value="tool">{t("transcript.internalToolJSON")}</TabsTrigger>
                <TabsTrigger value="mcp">{t("transcript.mcpCallRecord")}</TabsTrigger>
              </TabsList>
              {["tool", "mcp"].map(value => (
                <TabsContent
                  key={value}
                  value={value}
                  className="pudding-markdown min-h-0 text-xs data-[state=active]:flex data-[state=active]:flex-col [&>.code-block-wrap]:flex-1 [&_.code-block-scroll]:flex-1"
                >
                  <CodeBlock code={rawJSON} lang="json" actionTabIndex={0} />
                </TabsContent>
              ))}
            </Tabs>
          ) : (
            <div className="pudding-markdown flex min-h-0 flex-col text-xs">
              <CodeBlock code={rawJSON} lang="json" actionTabIndex={0} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
