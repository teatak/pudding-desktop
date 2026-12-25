import { create } from "zustand";

import type { Attachment, ContentPart, ConversationTurn, Message, SubmitResult } from "@/api/client";
import type { SessionEvent } from "@/contracts/events";
import type { ToolApproval } from "@/contracts/api";
import type { CompactFailure } from "@/lib/compactError";

import { nextPromptForTurn, nextPromptFromParts, type NextPrompt } from "./nextPrompt";

export type MessageDelivery = {
  reasoningEffort?: string;
  onAccepted?: (result: SubmitResult) => void;
};

export type PendingUserMessage = {
  queuedSteer?: boolean;
  delivery?: MessageDelivery;
  failure?: { cause?: unknown };
  clientMessageID: string;
  sessionID: string;
  status?: "submitting" | "queued" | "editing" | "steering" | "steered";
  text: string;
  parts?: ContentPart[];
  metadata?: unknown;
  createdAt: string;
  turnID?: string;
};

export type CompactRun = {
  clientMessageID: string;
  sessionID: string;
  startedAt: string;
  hint?: string;
  error?: CompactFailure;
};

export type AssistantOverlay = {
  retryOfTurnID?: string;
  turnID: string;
  sessionID: string;
  clientMessageID?: string;
  text: string;
  parts: AssistantOverlayPart[];
  status: "streaming" | "completed" | "failed" | "cancelled";
  assistantMessageID?: string;
  interrupted?: boolean;
  error?: string;
  revealed?: boolean;
  // Already streamed segments awaiting the canonical snapshot of their input
  // boundary. Discarded on reconciliation; never used to restore history.
  previousSegments?: { beforeClientMessageID: string; overlay: Omit<AssistantOverlay, "previousSegments"> }[];
};

export type AssistantOverlayPart =
  | { type: "text"; text: string }
  | { type: "thought"; text: string }
  | {
      type: "approval";
      approvalID: string;
      approvalKind: string;
      callID?: string;
      payload?: unknown;
      reason?: string;
      risk?: string;
      sessionID: string;
      status?: "approved" | "denied" | "cancelled" | "expired";
      title?: string;
    }
  | {
      type: "tool";
      approval?: ToolApproval;
      callID: string;
      name?: string;
      toolKind?: string;
      argsText: string;
      phase?: "streaming_args" | "running" | "ok" | "error";
      startedAt?: string;
      liveStdout?: string;
      liveStderr?: string;
      resultContent?: string;
      resultOk?: boolean;
      summaryKind?: string;
      summaryCount?: number;
      attachments?: Attachment[];
    };

export type TurnPhase =
  | "submitting"
  | "awaiting_model"
  | "compacting"
  | "streaming_text"
  | "thinking"
  | "streaming_tool_args"
  | "executing_tool"
  | "awaiting_approval"
  | "awaiting_followup"
  | "error"
  | "cancelled";

export type TurnPhaseState = {
  sessionID: string;
  phase: TurnPhase;
  activity?: "steering";
  updatedAt: string;
  turnID?: string;
  clientMessageID?: string;
  error?: string;
};

const activeTurnPhases = new Set<TurnPhase>([
  "submitting",
  "awaiting_model",
  "compacting",
  "streaming_text",
  "thinking",
  "streaming_tool_args",
  "executing_tool",
  "awaiting_approval",
  "awaiting_followup",
]);

type OverlayState = {
  pendingUsers: Record<string, PendingUserMessage[]>;
  assistants: Record<string, AssistantOverlay>;
  compactRuns: Record<string, CompactRun | undefined>;
  completedSessions: Record<string, boolean | undefined>;
  runningTurns: Record<string, string | undefined>;
  turnPhases: Record<string, TurnPhaseState | undefined>;
  lastEventSeqs: Record<string, number | undefined>;
  nextPrompts: Record<string, NextPrompt | undefined>;
  addPendingUser: (message: PendingUserMessage) => void;
  startCompactRun: (sessionID: string, clientMessageID: string, hint?: string) => void;
  finishCompactRun: (sessionID: string, clientMessageID: string) => void;
  failCompactRun: (sessionID: string, clientMessageID: string, error: NonNullable<CompactRun["error"]>) => void;
  markSessionCompleted: (sessionID: string) => void;
  clearSessionCompletion: (sessionID: string) => void;
  startSubmittingTurn: (sessionID: string, clientMessageID: string) => void;
  acceptSubmittingTurn: (sessionID: string, clientMessageID: string, turnID: string) => void;
  clearSubmittingTurn: (sessionID: string, clientMessageID: string) => void;
  removePendingUser: (sessionID: string, clientMessageID: string) => void;
  applyEvent: (event: SessionEvent) => void;
  markAssistantRevealed: (turnID: string) => void;
  reconcileMessages: (sessionID: string, messages: Message[]) => void;
  reconcileTurns: (sessionID: string, turns: ConversationTurn[], sessionRunning: boolean) => void;
  clearSession: (sessionID: string) => void;
};

function isSessionMetadata(event: SessionEvent): event is Extract<SessionEvent, { kind: `session.${string}` }> {
  return event.kind.startsWith("session.");
}

function recordEventSeq(lastEventSeqs: Record<string, number | undefined>, event: SessionEvent) {
  if (!("seq" in event)) {
    return lastEventSeqs;
  }
  const previous = lastEventSeqs[event.sessionID] || 0;
  if (event.seq <= previous) {
    return lastEventSeqs;
  }
  return { ...lastEventSeqs, [event.sessionID]: event.seq };
}

export function isStaleSessionEvent(state: Pick<OverlayState, "lastEventSeqs" | "runningTurns" | "assistants">, event: SessionEvent) {
  if ("seq" in event && event.seq <= (state.lastEventSeqs[event.sessionID] || 0)) return true;
  if (event.kind === "turn.delta" || event.kind === "turn.tool" || event.kind === "turn.compaction") {
    const running = state.runningTurns[event.sessionID];
    const overlay = state.assistants[event.turnID];
    return Boolean((running && running !== event.turnID) || (overlay && overlay.status !== "streaming"));
  }
  return false;
}

export function isTurnPhaseActive(phase: TurnPhaseState | undefined) {
  return Boolean(phase && activeTurnPhases.has(phase.phase));
}

function makePhase(input: Omit<TurnPhaseState, "updatedAt">): TurnPhaseState {
  return { ...input, updatedAt: new Date().toISOString() };
}

function phaseForTurn(
  current: TurnPhaseState | undefined,
  input: Omit<TurnPhaseState, "updatedAt">,
): TurnPhaseState {
  if (
    current?.sessionID === input.sessionID &&
    current.phase === input.phase &&
    current.activity === input.activity &&
    current.turnID === input.turnID &&
    current.clientMessageID === input.clientMessageID &&
    current.error === input.error
  ) {
    return current;
  }
  return makePhase(input);
}

function emptyAssistantOverlay(
  turnID: string,
  sessionID: string,
  status: AssistantOverlay["status"] = "streaming",
): AssistantOverlay {
  return {
    turnID,
    sessionID,
    text: "",
    parts: [],
    status,
    revealed: false,
  };
}

function overlayWithDefaults(overlay: AssistantOverlay | undefined, turnID: string, sessionID: string): AssistantOverlay {
  if (!overlay) {
    return emptyAssistantOverlay(turnID, sessionID);
  }
  return { ...overlay, revealed: overlay.revealed || false };
}

function upsertPendingUser(
  pendingUsers: Record<string, PendingUserMessage[]>,
  message: PendingUserMessage,
): Record<string, PendingUserMessage[]> {
  const existing = (pendingUsers[message.sessionID] || []).find(
    (item) => item.clientMessageID === message.clientMessageID,
  );
  const next: PendingUserMessage = existing
    ? {
        ...existing,
        ...message,
        delivery: message.delivery,
        failure: message.failure,
        createdAt: existing.createdAt,
        parts: message.parts ?? existing.parts,
        status:
          existing.status === "steered" && message.status === "steering"
            ? existing.status
            : message.status,
      }
    : message;
  return {
    ...pendingUsers,
    [message.sessionID]: [
      ...(pendingUsers[message.sessionID] || []).filter((item) => item.clientMessageID !== message.clientMessageID),
      next,
    ],
  };
}

function resolveOverlayClientID(
  currentClientID: string | undefined,
  phase: TurnPhaseState | undefined,
  turnID: string,
  sessionID: string,
  pendingUsers: Record<string, PendingUserMessage[]>,
): string | undefined {
  if (currentClientID) {
    return currentClientID;
  }
  if (phase?.turnID === turnID && phase.clientMessageID) {
    return phase.clientMessageID;
  }
  const pending = pendingUsers[sessionID]?.find(
    (p) => !p.failure && p.status !== "steering" && (p.turnID === turnID || (!p.turnID && p.status === "submitting")),
  );
  if (pending?.clientMessageID) {
    return pending.clientMessageID;
  }
  if (phase?.clientMessageID && (!phase.turnID || phase.phase === "submitting")) {
    return phase.clientMessageID;
  }
  return undefined;
}

function appendThoughtPart(parts: AssistantOverlayPart[], delta: string): AssistantOverlayPart[] {
  if (!delta) {
    return parts;
  }
  const last = parts.length - 1;
  if (last >= 0 && parts[last].type === "thought") {
    return parts.map((part, index) =>
      index === last && part.type === "thought" ? { ...part, text: part.text + delta } : part,
    );
  }
  return [...parts, { type: "thought", text: delta }];
}

function appendTextPart(parts: AssistantOverlayPart[], delta: string): AssistantOverlayPart[] {
  if (!delta) {
    return parts;
  }
  const last = parts.length - 1;
  if (last >= 0 && parts[last].type === "text") {
    return parts.map((part, index) =>
      index === last && part.type === "text" ? { ...part, text: part.text + delta } : part,
    );
  }
  return [...parts, { type: "text", text: delta }];
}

function upsertToolPart(
  parts: AssistantOverlayPart[],
  event: Extract<SessionEvent, { kind: "turn.tool" }>,
  callID: string,
) {
  const index = parts.findIndex((part) => part.type === "tool" && part.callID === callID);
  const current: Extract<AssistantOverlayPart, { type: "tool" }> =
    index >= 0 && parts[index].type === "tool" ? parts[index] : { type: "tool", callID, argsText: "" };
  const outputEvent = event.phase === "output";
  const finished = event.phase === "ok" || event.phase === "error";
  const phase = event.phase === "output"
    ? (current.phase === "ok" || current.phase === "error" ? current.phase : "running")
    : event.phase;
  const next: AssistantOverlayPart = {
    ...current,
    callID,
    name: event.name || current.name,
    toolKind: event.toolKind ?? current.toolKind,
    phase,
    startedAt: phase === "running" ? current.startedAt ?? new Date().toISOString() : undefined,
    resultContent: outputEvent ? current.resultContent : event.content ?? current.resultContent,
    resultOk: event.ok ?? current.resultOk,
    liveStdout: finished
      ? undefined
      : event.stream === "stdout"
        ? appendLiveToolOutput(current.liveStdout, event.content)
        : current.liveStdout,
    liveStderr: finished
      ? undefined
      : event.stream === "stderr"
        ? appendLiveToolOutput(current.liveStderr, event.content)
        : current.liveStderr,
    summaryKind: event.summaryKind || current.summaryKind,
    summaryCount: event.summaryCount ?? current.summaryCount,
    approval: event.approval ?? current.approval,
    attachments: mergeToolAttachments(current.attachments, event.attachments),
    argsText: event.argsText ?? (current.argsText + (event.argsDelta || "")),
  };
  if (index < 0) {
    return [...parts, next];
  }
  return parts.map((part, i) => (i === index ? next : part));
}

function appendLiveToolOutput(current = "", incoming = "") {
  const maxChars = 1_100_000;
  const combined = current + incoming;
  if (combined.length <= maxChars) {
    return combined;
  }
  return combined.slice(0, maxChars) + "\n... live output truncated ...\n";
}

function mergeToolAttachments(current: Attachment[] | undefined, incoming: Attachment[] | undefined) {
  if (!incoming?.length) {
    return current;
  }
  const out = [...(current || [])];
  const seen = new Set(out.map(toolAttachmentIdentity));
  for (const attachment of incoming) {
    const key = toolAttachmentIdentity(attachment);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(attachment);
  }
  return out;
}

function toolAttachmentIdentity(attachment: Attachment) {
  return attachment.attachmentKey || attachment.url || attachment.id;
}

function upsertApprovalPart(
  parts: AssistantOverlayPart[],
  event: Extract<SessionEvent, { kind: "approval.requested" }>,
) {
  const index = parts.findIndex((part) => part.type === "approval" && part.approvalID === event.approvalID);
  const next: AssistantOverlayPart = {
    type: "approval",
    approvalID: event.approvalID,
    approvalKind: event.approvalKind,
    callID: event.callID,
    payload: event.payload,
    reason: event.reason,
    risk: event.risk,
    sessionID: event.sessionID,
    title: event.title,
  };
  if (index < 0) {
    return [...parts, next];
  }
  return parts.map((part, i) => (i === index ? next : part));
}

function resolveApprovalPart(
  parts: AssistantOverlayPart[],
  event: Extract<SessionEvent, { kind: "approval.resolved" }>,
) {
  return parts.map((part) =>
    part.type === "approval" && part.approvalID === event.approvalID
      ? { ...part, status: event.status }
      : part,
  );
}

export const useOverlayStore = create<OverlayState>((set) => ({
  pendingUsers: {},
  assistants: {},
  compactRuns: {},
  completedSessions: {},
  runningTurns: {},
  turnPhases: {},
  lastEventSeqs: {},
  nextPrompts: {},
  addPendingUser: (message) =>
    set((state) => ({
      pendingUsers: upsertPendingUser(state.pendingUsers, message),
    })),
  startCompactRun: (sessionID, clientMessageID, hint) =>
    set((state) => ({
      compactRuns: {
        ...state.compactRuns,
        [sessionID]: {
          clientMessageID, sessionID, hint,
          startedAt: state.compactRuns[sessionID]?.clientMessageID === clientMessageID
            ? state.compactRuns[sessionID]!.startedAt : new Date().toISOString(),
        },
      },
    })),
  failCompactRun: (sessionID, clientMessageID, error) =>
    set((state) => {
      const run = state.compactRuns[sessionID];
      if (!run || run.clientMessageID !== clientMessageID) return state;
      return { compactRuns: { ...state.compactRuns, [sessionID]: { ...run, error } } };
    }),
  finishCompactRun: (sessionID, clientMessageID) =>
    set((state) => {
      if (state.compactRuns[sessionID]?.clientMessageID !== clientMessageID) {
        return state;
      }
      const compactRuns = { ...state.compactRuns };
      delete compactRuns[sessionID];
      return { compactRuns };
    }),
  markSessionCompleted: (sessionID) =>
    set((state) =>
      state.completedSessions[sessionID]
        ? state
        : { completedSessions: { ...state.completedSessions, [sessionID]: true } },
    ),
  clearSessionCompletion: (sessionID) =>
    set((state) => {
      if (!state.completedSessions[sessionID]) {
        return state;
      }
      const completedSessions = { ...state.completedSessions };
      delete completedSessions[sessionID];
      return { completedSessions };
    }),
  startSubmittingTurn: (sessionID, clientMessageID) =>
    set((state) => ({
      nextPrompts: { ...state.nextPrompts, [sessionID]: undefined },
      turnPhases: {
        ...state.turnPhases,
        [sessionID]: makePhase({ clientMessageID, phase: "submitting", sessionID }),
      },
    })),
  acceptSubmittingTurn: (sessionID, clientMessageID, turnID) =>
    // HTTP confirms acceptance, not current execution state. SSE may already
    // have streamed or finished this turn by the time the response arrives.
    set((state) => {
      const pendingUsers = markPendingStarted(state.pendingUsers, sessionID, clientMessageID, turnID);
      const assistant = state.assistants[turnID];
      const assistants =
        assistant && !assistant.clientMessageID
          ? { ...state.assistants, [turnID]: { ...assistant, clientMessageID } }
          : state.assistants;
      const phase = state.turnPhases[sessionID];
      const turnPhases =
        phase && phase.clientMessageID === clientMessageID && !phase.turnID
          ? { ...state.turnPhases, [sessionID]: { ...phase, turnID } }
          : state.turnPhases;
      return { assistants, pendingUsers, turnPhases };
    }),
  clearSubmittingTurn: (sessionID, clientMessageID) =>
    set((state) => {
      const phase = state.turnPhases[sessionID];
      if (phase?.phase !== "submitting" || phase.clientMessageID !== clientMessageID) {
        return state;
      }
      const turnPhases = { ...state.turnPhases };
      delete turnPhases[sessionID];
      return { turnPhases };
    }),
  removePendingUser: (sessionID, clientMessageID) =>
    set((state) => ({
      pendingUsers: {
        ...state.pendingUsers,
        [sessionID]: (state.pendingUsers[sessionID] || []).filter(
          (item) => item.clientMessageID !== clientMessageID,
        ),
      },
    })),
  applyEvent: (event) =>
    set((state) => {
      if (isStaleSessionEvent(state, event)) return state;
      if (event.kind === "turn.compaction" || event.kind === "turn.compacted") {
        const current = state.turnPhases[event.sessionID];
        const starting = event.kind === "turn.compaction" && event.phase === "started";
        const lastEventSeqs = recordEventSeq(state.lastEventSeqs, event);
        if (!starting && (current?.turnID !== event.turnID || current.phase !== "compacting")) {
          return { lastEventSeqs };
        }
        return {
          lastEventSeqs,
          turnPhases: {
            ...state.turnPhases,
            [event.sessionID]: phaseForTurn(current, {
              sessionID: event.sessionID,
              turnID: event.turnID,
              clientMessageID: current?.turnID === event.turnID ? current.clientMessageID : undefined,
              phase: starting ? "compacting" : "awaiting_model",
            }),
          },
        };
      }
      if (event.kind === "widget.notice" || event.kind === "assistant.call" || event.kind === "turn.local_agent_context" || event.kind === "collaboration.changed") {
        return { lastEventSeqs: recordEventSeq(state.lastEventSeqs, event) };
      }
      if (event.kind === "ping" || isSessionMetadata(event)) {
        return state; // Session metadata lives in the query cache.
      }
      if (event.kind === "audio.bindings" || event.kind === "audio.input_level") {
        return state;
      }
      if (event.kind === "process.started" || event.kind === "process.finished" || event.kind === "process.stopped" || event.kind === "process.removed") {
        return state;
      }
      if (event.kind === "input.queued" || event.kind === "input.updated") {
        const lastEventSeqs = recordEventSeq(state.lastEventSeqs, event);
        if (event.status === "cancelled" || event.status === "promoted") {
          const current = (state.pendingUsers[event.sessionID] || []).find(
            (item) => item.clientMessageID === event.clientMessageID,
          );
          if (
            event.status === "promoted" &&
            ((current?.status === "steering" && !current.failure) || current?.status === "steered")
          ) {
            return { lastEventSeqs };
          }
          return {
            lastEventSeqs,
            pendingUsers: {
              ...state.pendingUsers,
              [event.sessionID]: (state.pendingUsers[event.sessionID] || []).filter(
                (item) => item.clientMessageID !== event.clientMessageID,
              ),
            },
          };
        }
        return {
          lastEventSeqs,
          pendingUsers: upsertPendingUser(state.pendingUsers, {
            clientMessageID: event.clientMessageID,
            createdAt: new Date().toISOString(),
            sessionID: event.sessionID,
            status: event.status,
            text: event.text,
          }),
        };
      }
      if (event.kind === "input.steered") {
        const current = state.assistants[event.turnID];
        const { previousSegments = [], ...previous } = current || emptyAssistantOverlay(event.turnID, event.sessionID);
        return {
          assistants: {
            ...state.assistants,
            [event.turnID]: {
              ...emptyAssistantOverlay(event.turnID, event.sessionID),
              clientMessageID: event.clientMessageID,
              retryOfTurnID: current?.retryOfTurnID,
              previousSegments: current ? [...previousSegments, {
                beforeClientMessageID: event.clientMessageID,
                overlay: { ...previous, status: "completed", revealed: true },
              }] : [],
            },
          },
          lastEventSeqs: recordEventSeq(state.lastEventSeqs, event),
          pendingUsers: upsertPendingUser(state.pendingUsers, {
            clientMessageID: event.clientMessageID,
            createdAt: new Date().toISOString(),
            sessionID: event.sessionID,
            status: "steered",
            text: event.text,
            parts: event.parts,
            turnID: event.turnID,
          }),
          runningTurns: { ...state.runningTurns, [event.sessionID]: event.turnID },
          turnPhases: {
            ...state.turnPhases,
            [event.sessionID]: makePhase({
              clientMessageID: event.clientMessageID,
              activity: event.parts?.some((part) => part.type === "form_result") ? undefined : "steering",
              phase: "awaiting_model",
              sessionID: event.sessionID,
              turnID: event.turnID,
            }),
          },
        };
      }
      if (event.kind === "turn.started") {
        // A retry keeps the failed attempt until its canonical history arrives.
        const assistants = { ...state.assistants };
        let pendingUsers = state.pendingUsers;
        if (!event.retryOfTurnID) {
          const retired = new Set<string>();
          for (const overlay of Object.values(assistants)) {
            if (overlay.sessionID !== event.sessionID || overlay.status === "streaming") continue;
            retired.add(overlay.turnID);
            delete assistants[overlay.turnID];
          }
          // Background chats don't load every turn. Retire accepted inputs with their
          // replies so older inputs can't reappear below the latest history page.
          const inputs = pendingUsers[event.sessionID];
          if (retired.size && inputs?.length) {
            pendingUsers = { ...pendingUsers, [event.sessionID]: inputs.filter(input =>
              !input.turnID || !retired.has(input.turnID) || input.failure ||
              (input.status !== "submitting" && input.status !== "steered"),
            ) };
          }
        }
        const current = overlayWithDefaults(assistants[event.turnID], event.turnID, event.sessionID);
        if (event.text || event.parts?.length) {
          pendingUsers = upsertPendingUser(pendingUsers, {
            clientMessageID: event.clientMessageID,
            createdAt: new Date().toISOString(),
            sessionID: event.sessionID,
            text: event.text || "",
            parts: event.parts,
            metadata: event.payload,
          });
        }
        assistants[event.turnID] = { ...current, clientMessageID: event.clientMessageID, retryOfTurnID: event.retryOfTurnID };
        return {
          nextPrompts: { ...state.nextPrompts, [event.sessionID]: { turnID: event.turnID } },
          assistants,
          lastEventSeqs: recordEventSeq(state.lastEventSeqs, event),
          pendingUsers: markPendingStarted(pendingUsers, event.sessionID, event.clientMessageID, event.turnID),
          runningTurns: { ...state.runningTurns, [event.sessionID]: event.turnID },
          turnPhases: {
            ...state.turnPhases,
            [event.sessionID]: makePhase({
              clientMessageID: event.clientMessageID,
              phase: "awaiting_model",
              sessionID: event.sessionID,
              turnID: event.turnID,
            }),
          },
        };
      }
      if (event.kind === "turn.delta") {
        const current = overlayWithDefaults(state.assistants[event.turnID], event.turnID, event.sessionID);
        const phase = state.turnPhases[event.sessionID];
        const part = event.part;
        const parts = part === "thought" ? appendThoughtPart(current.parts, event.delta) : appendTextPart(current.parts, event.delta);
        const nextPhase = part === "thought" ? "thinking" : "streaming_text";
        const nextRunningTurns =
          state.runningTurns[event.sessionID] === event.turnID
            ? state.runningTurns
            : { ...state.runningTurns, [event.sessionID]: event.turnID };
        const nextTurnPhase = phaseForTurn(phase, {
          phase: nextPhase,
          sessionID: event.sessionID,
          turnID: event.turnID,
        });
        const nextTurnPhases =
          nextTurnPhase === phase ? state.turnPhases : { ...state.turnPhases, [event.sessionID]: nextTurnPhase };
        return {
          assistants: {
            ...state.assistants,
            [event.turnID]: {
              ...current,
              text: part === "text" ? current.text + event.delta : current.text,
              parts,
              status: "streaming",
              clientMessageID: resolveOverlayClientID(
                current.clientMessageID,
                phase,
                event.turnID,
                event.sessionID,
                state.pendingUsers,
              ),
              revealed: false,
            },
          },
          runningTurns: nextRunningTurns,
          turnPhases: nextTurnPhases,
        };
      }
      if (event.kind === "turn.tool") {
        const current = overlayWithDefaults(state.assistants[event.turnID], event.turnID, event.sessionID);
        const currentPhase = state.turnPhases[event.sessionID];
        const callID = event.callID;
        let phase: TurnPhaseState["phase"] = "awaiting_followup";
        if (event.phase === "streaming_args") {
          phase = "streaming_tool_args";
        } else if (event.phase === "running" || event.phase === "output") {
          phase = "executing_tool";
        }
        const nextRunningTurns =
          state.runningTurns[event.sessionID] === event.turnID
            ? state.runningTurns
            : { ...state.runningTurns, [event.sessionID]: event.turnID };
        const nextTurnPhase = phaseForTurn(currentPhase, {
          phase,
          sessionID: event.sessionID,
          turnID: event.turnID,
        });
        const nextTurnPhases =
          nextTurnPhase === currentPhase ? state.turnPhases : { ...state.turnPhases, [event.sessionID]: nextTurnPhase };
        return {
          assistants: {
            ...state.assistants,
            [event.turnID]: {
              ...current,
              parts: upsertToolPart(current.parts, event, callID),
              status: "streaming",
              clientMessageID: resolveOverlayClientID(
                current.clientMessageID,
                currentPhase,
                event.turnID,
                event.sessionID,
                state.pendingUsers,
              ),
              revealed: false,
            },
          },
          runningTurns: nextRunningTurns,
          turnPhases: nextTurnPhases,
        };
      }
      if (event.kind === "approval.requested") {
        const current = overlayWithDefaults(state.assistants[event.turnID], event.turnID, event.sessionID);
        const currentPhase = state.turnPhases[event.sessionID];
        return {
          assistants: {
            ...state.assistants,
            [event.turnID]: {
              ...current,
              parts: upsertApprovalPart(current.parts, event),
              status: "streaming",
              clientMessageID: resolveOverlayClientID(
                current.clientMessageID,
                currentPhase,
                event.turnID,
                event.sessionID,
                state.pendingUsers,
              ),
              revealed: false,
            },
          },
          runningTurns: { ...state.runningTurns, [event.sessionID]: event.turnID },
          turnPhases: {
            ...state.turnPhases,
            [event.sessionID]: makePhase({
              phase: "awaiting_approval",
              sessionID: event.sessionID,
              turnID: event.turnID,
            }),
          },
        };
      }
      if (event.kind === "approval.resolved") {
        const current = overlayWithDefaults(state.assistants[event.turnID], event.turnID, event.sessionID);
        return {
          assistants: {
            ...state.assistants,
            [event.turnID]: {
              ...current,
              parts: resolveApprovalPart(current.parts, event),
              status: "streaming",
              revealed: false,
            },
          },
          turnPhases: {
            ...state.turnPhases,
            [event.sessionID]: makePhase({
              phase: event.status === "approved" ? "awaiting_followup" : "error",
              sessionID: event.sessionID,
              turnID: event.turnID,
            }),
          },
        };
      }
      const status =
        event.kind === "turn.completed" ? "completed" : event.kind === "turn.failed" ? "failed" : "cancelled";
      const current = overlayWithDefaults(state.assistants[event.turnID], event.turnID, event.sessionID);
      return {
        nextPrompts: {
          ...state.nextPrompts,
          [event.sessionID]: {
            turnID: event.turnID,
            pendingSnapshot: true,
            text: status === "completed" ? nextPromptFromParts(current.parts.map((part) => part.type === "tool"
              ? { type: "tool_result", name: part.name, ok: part.resultOk, content: part.resultContent }
              : part)) : undefined,
          },
        },
        // A manual compaction (or a completion after reconnect) can arrive
        // without any streamed output. Its canonical snapshot owns the row;
        // inventing an empty overlay here inserts a temporary transcript gap.
        assistants: event.kind === "turn.completed" && !state.assistants[event.turnID] ? state.assistants : {
          ...state.assistants,
          [event.turnID]: {
            ...current,
            status,
            assistantMessageID: "assistantMessageID" in event ? event.assistantMessageID : undefined,
            interrupted: "interrupted" in event ? event.interrupted : undefined,
            error: "error" in event ? event.error : undefined,
            revealed: false,
          },
        },
        lastEventSeqs: recordEventSeq(state.lastEventSeqs, event),
        runningTurns: { ...state.runningTurns, [event.sessionID]: undefined },
        turnPhases:
          event.kind === "turn.completed"
            ? { ...state.turnPhases, [event.sessionID]: undefined }
            : {
                ...state.turnPhases,
                [event.sessionID]: makePhase({
                  error: "error" in event ? event.error : undefined,
                  phase: event.kind === "turn.failed" ? "error" : "cancelled",
                  sessionID: event.sessionID,
                  turnID: event.turnID,
                }),
              },
      };
    }),
  markAssistantRevealed: (turnID) =>
    set((state) => {
      const overlay = state.assistants[turnID];
      if (!overlay || overlay.revealed) {
        return state;
      }
      if (overlay.assistantMessageID) {
        const assistants = { ...state.assistants };
        delete assistants[turnID];
        return { assistants };
      }
      return {
        assistants: {
          ...state.assistants,
          [turnID]: { ...overlay, revealed: true },
        },
      };
    }),
  reconcileMessages: (sessionID, messages) =>
    set((state) => {
      const canonicalClientIDs = new Set(messages.map((message) => message.clientMessageID).filter(Boolean));
      const currentPending = state.pendingUsers[sessionID] || [];
      const nextPending = currentPending.filter(
        (message) =>
          (message.status === "steering" && !message.failure) || !canonicalClientIDs.has(message.clientMessageID),
      );
      const pendingUsers = {
        ...state.pendingUsers,
        [sessionID]: nextPending,
      };
      const assistants = { ...state.assistants };
      let assistantsChanged = false;
      for (const overlay of Object.values(assistants)) {
        if (overlay.sessionID !== sessionID || !overlay.previousSegments?.length) {
          continue;
        }
        const remaining = overlay.previousSegments.filter((segment) => !canonicalClientIDs.has(segment.beforeClientMessageID));
        if (remaining.length !== overlay.previousSegments.length) {
          assistants[overlay.turnID] = { ...overlay, previousSegments: remaining };
          assistantsChanged = true;
        }
      }
      if (nextPending.length === currentPending.length && !assistantsChanged) {
        return state;
      }
      return { pendingUsers, assistants };
    }),
  reconcileTurns: (sessionID, turns, sessionRunning) =>
    set((state) => {
      const currentRunningTurnID = state.runningTurns[sessionID];
      const phase = state.turnPhases[sessionID];
      // A fast turn can finish before SSE is attached. Its canonical snapshot
      // must retire the matching local activity, even before the submit ACK.
      // Never clear a newer submission just because older history is terminal.
      const phaseTurn = phase && turns.find((turn) => phase.turnID
        ? turn.id === phase.turnID
        : Boolean(phase.clientMessageID) && turn.clientMessageID === phase.clientMessageID);
      // A list refresh started before turn.started can still say idle. Retain
      // the live ID until the snapshot or a terminal event settles that turn.
      const liveTurnID = isTurnPhaseActive(phase) && phase?.turnID === currentRunningTurnID
        && (!phaseTurn || phaseTurn.status === "running") ? currentRunningTurnID : undefined;
      const runningTurnID = liveTurnID ?? (sessionRunning
        ? [...turns].reverse().find(turn => turn.status === "running")?.id : undefined);
      const settledPhase = isTurnPhaseActive(phase) && phaseTurn && phaseTurn.status !== "running";
      const currentPrompt = state.nextPrompts[sessionID];
      const nextPrompt = (!isTurnPhaseActive(phase) || settledPhase) &&
        (!currentPrompt?.pendingSnapshot || turns.some((turn) => turn.id === currentPrompt.turnID && turn.status !== "running"))
        ? nextPromptForTurn(turns.at(-1)) : currentPrompt;
      const samePrompt = currentPrompt?.turnID === nextPrompt?.turnID && currentPrompt?.text === nextPrompt?.text &&
        currentPrompt?.pendingSnapshot === nextPrompt?.pendingSnapshot;
      // A stream without a terminal event never reaches markAssistantRevealed.
      // Retire it when the corresponding finished turn arrives on reconnect.
      let assistants = state.assistants;
      for (const turn of turns) {
        if (turn.status === "running" || assistants[turn.id]?.status !== "streaming") continue;
        if (assistants === state.assistants) assistants = { ...assistants };
        delete assistants[turn.id];
      }
      if (assistants === state.assistants && samePrompt && currentRunningTurnID === runningTurnID && !settledPhase) {
        return state;
      }
      return {
        assistants,
        nextPrompts: samePrompt ? state.nextPrompts : { ...state.nextPrompts, [sessionID]: nextPrompt },
        runningTurns: { ...state.runningTurns, [sessionID]: runningTurnID },
        turnPhases: settledPhase ? { ...state.turnPhases, [sessionID]: undefined } : state.turnPhases,
      };
    }),
  clearSession: (sessionID) =>
    set((state) => {
      const pendingUsers = { ...state.pendingUsers };
      delete pendingUsers[sessionID];
      const runningTurns = { ...state.runningTurns };
      delete runningTurns[sessionID];
      const turnPhases = { ...state.turnPhases };
      delete turnPhases[sessionID];
      const compactRuns = { ...state.compactRuns };
      delete compactRuns[sessionID];
      const completedSessions = { ...state.completedSessions };
      delete completedSessions[sessionID];
      const lastEventSeqs = { ...state.lastEventSeqs };
      delete lastEventSeqs[sessionID];
      const nextPrompts = { ...state.nextPrompts };
      delete nextPrompts[sessionID];
      const assistants = Object.fromEntries(
        Object.entries(state.assistants).filter(([, overlay]) => overlay.sessionID !== sessionID),
      );
      return { pendingUsers, runningTurns, turnPhases, compactRuns, completedSessions, lastEventSeqs, nextPrompts, assistants };
    }),
}));

function markPendingStarted(pendingUsers: Record<string, PendingUserMessage[]>, sessionID: string, clientMessageID: string, turnID: string) {
  const inputs = pendingUsers[sessionID];
  if (!inputs?.some((input) => input.clientMessageID === clientMessageID)) return pendingUsers;
  return { ...pendingUsers, [sessionID]: inputs.map((input) => input.clientMessageID === clientMessageID ? { ...input, delivery: undefined, failure: undefined, status: "submitting" as const, turnID } : input) };
}
