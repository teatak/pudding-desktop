import { useMemo, useRef } from "react";

import type { ConversationTurn, Message } from "@/api/client";
import { formatModelLabel } from "@/lib/model";
import { historicalAgentName } from "@/lib/modelCatalog";
import { isExternalAgentTurn } from "@/mcp/externalAgent";
import { resolveModelDisplayName, useModelDisplayNameStore } from "@/state/modelDisplayNameStore";
import {
  isTurnPhaseActive,
  type AssistantOverlay,
  type CompactRun,
  type PendingUserMessage,
  type TurnPhaseState,
} from "@/state/overlayStore";

import {
  attachmentsFromContentParts,
  assistantDisclosureKey,
  localFoldersFromContentParts,
  projectReferencesFromContentParts,
  textFromContentParts,
  transcriptTurnKey,
  type TranscriptTurnVM,
  type TurnHeaderVM,
  type TurnModelVM,
  type UserInputVM,
} from "./types";
import { isCompactMessage } from "./compactOutput";
import { isSubagentContextReset } from "./subagentReset";
import { groupRetryTurns } from "./retryTurns";
import { projectWidgetNotifications } from "./widgetNotifications";

type CanonicalTurnCacheEntry = {
  item: TranscriptTurnVM;
  modelDisplayName?: string;
  modelSwitchFrom?: string;
  modelSwitchTo?: string;
  phase?: TurnPhaseState;
  previousModel?: string;
  turn: ConversationTurn;
};

export function useTranscriptViewModel({
  assistantOverlays,
  compactRun,
  pendingUsers,
  sessionID,
  sessionRunning,
  turnPhase,
  turns,
}: {
  assistantOverlays: AssistantOverlay[];
  compactRun?: CompactRun;
  pendingUsers: PendingUserMessage[];
  sessionID: string;
  sessionRunning: boolean;
  turnPhase?: TurnPhaseState;
  turns: ConversationTurn[];
}) {
  const canonicalTurnCacheRef = useRef(new Map<string, CanonicalTurnCacheEntry>());
  const modelDisplayNames = useModelDisplayNameStore((state) => state.byKey);
  const messages = useMemo(() => turns.flatMap((turn) => turn.messages), [turns]);
  const canonicalMessageIDs = useMemo(() => new Set(messages.map((message) => message.id)), [messages]);
  // FinishTurn reports the first output ID, which can already be cached before
  // a question is answered. Only a terminal turn snapshot contains ALL output.
  const completedCanonicalTurnIDs = useMemo(() => new Set(turns.filter((turn) => turn.status !== "running").map((turn) => turn.id)), [turns]);
  const displayPhase = useMemo<TurnPhaseState | undefined>(() => {
    if (turnPhase) {
      const ended = turnPhase.turnID ? (
        completedCanonicalTurnIDs.has(turnPhase.turnID) ||
        assistantOverlays.some((overlay) => overlay.turnID === turnPhase.turnID && overlay.status !== "streaming")
      ) : Boolean(turnPhase.clientMessageID) && turns.some((turn) =>
        turn.clientMessageID === turnPhase.clientMessageID && turn.status !== "running");
      return !ended && isTurnPhaseActive(turnPhase) ? turnPhase : undefined;
    }
    if (!sessionRunning || assistantOverlays.length > 0) {
      return undefined;
    }
    // A session list summary can lag terminal events. Restore a waiting phase
    // only for a concrete running turn from the transcript snapshot.
    const runningTurn = [...turns].reverse().find((turn) => turn.status === "running");
    return runningTurn ? {
      phase: "awaiting_model",
      sessionID,
      turnID: runningTurn.id,
      clientMessageID: runningTurn.clientMessageID,
      updatedAt: runningTurn.createdAt,
    } : undefined;
  }, [assistantOverlays, completedCanonicalTurnIDs, sessionID, sessionRunning, turnPhase, turns]);

  const visibleAssistantOverlays = useMemo(
    () => {
      const retried = new Set([...turns.map(turn => turn.retryOfTurnID), ...assistantOverlays.map(overlay => overlay.retryOfTurnID)]);
      // After a missed terminal event a streaming overlay will never signal
      // reveal completion. The finished snapshot already has the whole reply.
      return assistantOverlays.filter(overlay => !completedCanonicalTurnIDs.has(overlay.turnID) ||
        (overlay.status !== "streaming" && !overlay.revealed && !retried.has(overlay.turnID)));
    },
    [assistantOverlays, completedCanonicalTurnIDs, turns],
  );

  const turnVMs = useMemo(() => {
    const canonicalTurnCache = canonicalTurnCacheRef.current;
    const liveByTurnID = new Map(visibleAssistantOverlays.map((overlay) => [overlay.turnID, overlay]));
    const pendingByClientID = new Map(pendingUsers.map((pending) => [pending.clientMessageID, pending]));
    const appliedGuidesByTurnID = new Map<string, PendingUserMessage[]>();
    for (const pending of pendingUsers) {
      if (!pending.turnID || pending.status !== "steered") {
        continue;
      }
      const guidesByTurnID = appliedGuidesByTurnID;
      guidesByTurnID.set(pending.turnID, [
        ...(guidesByTurnID.get(pending.turnID) || []),
        pending,
      ]);
    }
    const usedPendingClientIDs = new Set<string>();
    const usedLiveTurnIDs = new Set<string>();
    const seenCanonicalTurnIDs = new Set<string>();
    const items: TranscriptTurnVM[] = [];
    const turnClientMessageIDs = new Set<string>();
    let lastModel: TurnModelVM | undefined;

    for (const turn of turns) {
      const reset = turn.messages.find(isSubagentContextReset);
      if (reset) {
        lastModel = undefined;
        usedLiveTurnIDs.add(turn.id);
        if (turn.clientMessageID) usedPendingClientIDs.add(turn.clientMessageID);
        items.push({key: transcriptTurnKey({sessionID, turnID: turn.id, clientMessageID: turn.clientMessageID}),
          kind: "canonical", turnID: turn.id, contextReset: {messageID: reset.id}});
        continue;
      }
      if (turn.clientMessageID) {
        turnClientMessageIDs.add(turn.clientMessageID);
      }
      const localAgentContext = turn.localAgentContext && {
        ...turn.localAgentContext,
        agent: historicalAgentName(turn.provider),
      };
      const model = modelFromTurn(turn, modelDisplayNames);
      const previousModel = lastModel;
      const modelSwitch = model && modelSwitchNotice(previousModel, model);
      if (model) lastModel = model;
      const visibleMessages = turn.messages.filter((message) => {
        if (message.role !== "user" || !message.clientMessageID) {
          return true;
        }
        const pending = pendingByClientID.get(message.clientMessageID);
        return pending?.turnID !== turn.id || pending.status !== "steering";
      });
      const messageSegments = splitTurnMessages(visibleMessages);
      const canonicalClientIDs = new Set(
        messageSegments
          .map((segment) => segment.user.clientMessageID)
          .filter((clientMessageID): clientMessageID is string => Boolean(clientMessageID)),
      );
      const appliedGuides = (appliedGuidesByTurnID.get(turn.id) || []).filter(
        (pending) => !canonicalClientIDs.has(pending.clientMessageID),
      );
      if (messageSegments.length > 1 || appliedGuides.length > 0 || (turn.retryOfTurnID && messageSegments.length > 0)) {
        canonicalTurnCache.delete(turn.id);
        seenCanonicalTurnIDs.add(turn.id);
        for (const segment of messageSegments) {
          if (segment.user.clientMessageID) {
            usedPendingClientIDs.add(segment.user.clientMessageID);
          }
        }
        const phaseForTurn = displayPhase?.turnID === turn.id ? displayPhase : undefined;
        const overlay = liveByTurnID.get(turn.id);
        const sequence: NonNullable<TranscriptTurnVM["sequence"]> = [];
        if (messageSegments.length === 0 || turn.retryOfTurnID) {
          // A retry has no initial user message: output before its first answer
          // belongs before that guide, not after it or in a replacement bubble.
          const firstUser = visibleMessages.findIndex((message) => message.role === "user");
          const outputs = (firstUser < 0 ? visibleMessages : visibleMessages.slice(0, firstUser)).filter(isTurnOutputMessage);
          if (outputs.length > 0) {
            sequence.push({
              assistant: {
                kind: "canonical",
                messages: outputs,
                turnStatus: turn.status,
                model,
              },
              key: `assistant:turn:${turn.id}`,
              kind: "assistant",
            });
          }
        }
        messageSegments.forEach((segment, index) => {
          if (index > 0 || turn.retryOfTurnID) {
            sequence.push({
              key: `guide:${segment.user.clientMessageID || segment.user.id}`,
              kind: "guide",
              user: userFromMessage(segment.user),
            });
          }
          // The live overlay is the current assistant segment after the latest
          // guide. A turn refetch can already contain that segment's committed
          // parts, so rendering both briefly duplicates thought/tool rows.
          const currentLiveSegment = Boolean(overlay) && appliedGuides.length === 0 && index === messageSegments.length - 1;
          const awaitingBoundary = index === messageSegments.length - 1 && overlay?.previousSegments?.some((segment) => segment.beforeClientMessageID === appliedGuides[0]?.clientMessageID);
          if (segment.outputs.length > 0 && !currentLiveSegment && !awaitingBoundary) {
            sequence.push({
              assistant: {
                kind: "canonical",
                messages: segment.outputs,
                turnStatus: turn.status,
                model,
              },
              key: assistantSegmentKey(segment.user, turn.id),
              kind: "assistant",
            });
          }
        });
        appliedGuides.forEach((pending, index) => {
          usedPendingClientIDs.add(pending.clientMessageID);
          appendPreviousSegment(sequence, overlay, pending.clientMessageID, messageSegments.at(-1)?.user, index === 0 ? messageSegments.at(-1)?.outputs : undefined);
          sequence.push({
            key: `guide:${pending.clientMessageID}`,
            kind: "guide",
            user: userFromPending(pending, { pending: false }),
          });
        });
        if (overlay) {
          usedLiveTurnIDs.add(overlay.turnID);
          sequence.push({
            assistant: {
              canonicalReady: completedCanonicalTurnIDs.has(overlay.turnID),
              kind: "live",
              messages: appliedGuides.length === 0 ? messageSegments.at(-1)?.outputs : undefined,
              overlay,
              phase: phaseForTurn,
            },
            key: liveAssistantSegmentKey(overlay, messageSegments.at(-1)?.user),
            kind: "assistant",
          });
        } else if (phaseForTurn) {
          sequence.push({
            assistant: { kind: "phase", phase: phaseForTurn },
            key: `assistant:${turn.id}:phase`,
            kind: "assistant",
          });
        }
        if (!overlay && turn.status === "failed" && turn.error) {
          const last = sequence.at(-1);
          if (last?.kind === "assistant" && last.assistant.kind === "canonical") {
            last.assistant = { ...last.assistant, error: turn.error };
          } else {
            sequence.push({ key: `assistant:${turn.id}:error`, kind: "assistant", assistant: { kind: "canonical", messages: [], error: turn.error } });
          }
        }
        items.push({
          localAgentContext,
          modelSwitch,
          anchorID: turn.id,
          header: headerFromTurn(turn, overlay),
          clientMessageID: turn.clientMessageID,
          fileChanges: turn.fileChanges,
          fileChangeState: turn.fileChangeState,
          fileChangeRevision: turn.fileChangeRevision,
          key: transcriptTurnKey({
            clientMessageID: turn.clientMessageID,
            sessionID,
            turnID: turn.id,
          }),
          kind: overlay ? "live" : phaseForTurn ? "phase" : "canonical",
          sequence,
          turnID: turn.id,
          user: !turn.retryOfTurnID && messageSegments[0] ? userFromMessage(messageSegments[0].user) : undefined,
        });
        continue;
      }
      const user = userFromMessages(visibleMessages);
      if (turn.clientMessageID) {
        usedPendingClientIDs.add(turn.clientMessageID);
      }
      const overlay = liveByTurnID.get(turn.id);
      if (overlay) {
        usedLiveTurnIDs.add(overlay.turnID);
        items.push({
          localAgentContext,
          modelSwitch,
          header: headerFromTurn(turn, overlay),
          assistant: {
            canonicalReady: completedCanonicalTurnIDs.has(overlay.turnID),
            kind: "live",
            messages: visibleMessages.filter(isTurnOutputMessage),
            overlay,
            phase: displayPhase?.turnID === overlay.turnID ? displayPhase : undefined,
          },
          clientMessageID: turn.clientMessageID,
          key: transcriptTurnKey({
            clientMessageID: turn.clientMessageID,
            sessionID,
            turnID: turn.id,
          }),
          kind: "live",
          turnID: turn.id,
          user,
        });
        continue;
      }

      const phaseForTurn = displayPhase?.turnID === turn.id ? displayPhase : undefined;
      const cached = canonicalTurnCache.get(turn.id);
      if (
        cached?.turn === turn &&
        cached.phase === phaseForTurn &&
        cached.previousModel === previousModel?.model &&
        cached.modelDisplayName === model?.displayName &&
        cached.modelSwitchFrom === modelSwitch?.from &&
        cached.modelSwitchTo === modelSwitch?.to
      ) {
        seenCanonicalTurnIDs.add(turn.id);
        items.push(cached.item);
        continue;
      }

      const outputMessages = turn.messages.filter(isTurnOutputMessage);
      const failed = turn.status === "failed" && Boolean(turn.error);
      const item: TranscriptTurnVM = {
        localAgentContext,
        modelSwitch,
        header: headerFromTurn(turn),
        assistant:
          outputMessages.length > 0 || failed
            ? {
                error: failed ? turn.error : undefined,
                kind: "canonical",
                messages: outputMessages,
                turnStatus: turn.status,
                model,
              }
            : phaseForTurn
              ? {
                  kind: "phase",
                  phase: phaseForTurn,
                }
            : undefined,
        clientMessageID: turn.clientMessageID,
        key: transcriptTurnKey({
          clientMessageID: turn.clientMessageID,
          sessionID,
          turnID: turn.id,
        }),
        kind: phaseForTurn && outputMessages.length === 0 ? "phase" : "canonical",
        turnID: turn.id,
        user,
        fileChanges: turn.fileChanges,
        fileChangeState: turn.fileChangeState,
        fileChangeRevision: turn.fileChangeRevision,
      };
      seenCanonicalTurnIDs.add(turn.id);
      canonicalTurnCache.set(turn.id, {
        item,
        modelDisplayName: model?.displayName,
        modelSwitchFrom: modelSwitch?.from,
        modelSwitchTo: modelSwitch?.to,
        phase: phaseForTurn,
        previousModel: previousModel?.model,
        turn,
      });
      items.push(item);
    }

    for (const overlay of visibleAssistantOverlays) {
      if (usedLiveTurnIDs.has(overlay.turnID)) {
        continue;
      }
      const matchedPending = overlay.retryOfTurnID ? undefined : (
        (overlay.previousSegments?.[0]?.overlay.clientMessageID && pendingByClientID.get(overlay.previousSegments[0].overlay.clientMessageID)) ||
        (overlay.clientMessageID && pendingByClientID.get(overlay.clientMessageID)) ||
        (displayPhase?.turnID === overlay.turnID && displayPhase.clientMessageID && pendingByClientID.get(displayPhase.clientMessageID)) ||
        pendingUsers.find(
          (p) => !p.failure && p.status !== "steering" && !usedPendingClientIDs.has(p.clientMessageID) && (p.turnID === overlay.turnID || (!p.turnID && p.status === "submitting")),
        ));
      const pendingClientID = matchedPending?.clientMessageID || overlay.clientMessageID;
      const pending = matchedPending;
      if (pendingClientID) {
        usedPendingClientIDs.add(pendingClientID);
      }
      const appliedGuides = (appliedGuidesByTurnID.get(overlay.turnID) || []).filter(
        (guide) => overlay.retryOfTurnID || guide.clientMessageID !== pendingClientID,
      );
      const assistant = {
        canonicalReady: completedCanonicalTurnIDs.has(overlay.turnID),
        kind: "live" as const,
        overlay,
        phase: displayPhase?.turnID === overlay.turnID ? displayPhase : undefined,
      };
      const sequence: NonNullable<TranscriptTurnVM["sequence"]> = [];
      appliedGuides.forEach((guide) => {
        usedPendingClientIDs.add(guide.clientMessageID);
        appendPreviousSegment(sequence, overlay, guide.clientMessageID);
        sequence.push({
          key: `guide:${guide.clientMessageID}`,
          kind: "guide",
          user: userFromPending(guide, { pending: false }),
        });
      });
      if (appliedGuides.length > 0) {
        sequence.push({
          assistant,
          key: liveAssistantSegmentKey(overlay),
          kind: "assistant",
        });
      }
      items.push({
        header: { status: overlay.status === "streaming" ? "running" : overlay.status },
        assistant: sequence.length > 0 ? undefined : assistant,
        clientMessageID: pendingClientID,
        key: transcriptTurnKey({
          clientMessageID: pendingClientID,
          sessionID,
          turnID: overlay.turnID,
        }),
        kind: "live",
        sequence: sequence.length > 0 ? sequence : undefined,
        turnID: overlay.turnID,
        user: pending ? userFromPending(pending, { pending: false }) : undefined,
      });
    }

    const phaseHasAssistant =
      displayPhase &&
      (displayPhase.turnID
        ? items.some(
            (item) =>
              item.turnID === displayPhase.turnID &&
              (item.assistant || item.sequence?.some((entry) => entry.kind === "assistant")),
          )
        : visibleAssistantOverlays.some((overlay) => overlay.status === "streaming"));
    if (displayPhase && !phaseHasAssistant) {
      const pending = displayPhase.clientMessageID ? pendingByClientID.get(displayPhase.clientMessageID) : undefined;
      if (displayPhase.clientMessageID) {
        usedPendingClientIDs.add(displayPhase.clientMessageID);
      }
      items.push({
        header: { status: displayPhase.phase === "error" ? "failed" : displayPhase.phase === "cancelled" ? "cancelled" : "running" },
        assistant: {
          kind: "phase",
          phase: displayPhase,
        },
        clientMessageID: displayPhase.clientMessageID,
        key: transcriptTurnKey(displayPhase),
        kind: "phase",
        turnID: displayPhase.turnID,
        user: pending ? userFromPending(pending, { pending: displayPhase.phase === "submitting" && !displayPhase.turnID }) : undefined,
      });
    }

    for (const pending of pendingUsers) {
      if (pending.status === "queued" || pending.status === "editing" || usedPendingClientIDs.has(pending.clientMessageID)) {
        continue;
      }
      if (pending.status === "steering") {
        const { turnID } = pending;
        if (pending.queuedSteer || !turnID) continue;
        // Show a direct guide on its target turn. Only input.steered splits the assistant stream.
        const guide = { kind: "guide" as const, key: `guide:${pending.clientMessageID}`, user: userFromPending(pending) };
        const index = items.findIndex(item => item.turnID === turnID);
        if (index < 0) {
          items.push({ kind: "pending", key: transcriptTurnKey({ sessionID, turnID }), turnID, sequence: [guide] });
        } else {
          const turn = items[index];
          items[index] = { ...turn, sequence: [...(turn.sequence ?? []), guide] };
        }
        continue;
      }
      // Keep an earlier failed send above messages the user sent afterwards.
      const next = pending.failure
        ? items.findIndex(item => item.user?.createdAt && Date.parse(item.user.createdAt) > Date.parse(pending.createdAt))
        : -1;
      items.splice(next < 0 ? items.length : next, 0, {
        clientMessageID: pending.clientMessageID,
        key: transcriptTurnKey({
          clientMessageID: pending.clientMessageID,
          sessionID,
        }),
        kind: "pending",
        user: userFromPending(pending),
      });
    }

    // 压缩行沿用 submit 的对账规则:落库后 canonical turn 复用同一 key,列表项原地
    // 更新。否则卸载+挂载会改变贴底偏移,表现为对话窗口跳一下。
    if (compactRun && !turnClientMessageIDs.has(compactRun.clientMessageID)) {
      const times = new Map(turns.map(turn => [turn.id, Date.parse(turn.createdAt)]));
      const startedAt = Date.parse(compactRun.startedAt);
      const next = items.findIndex(item => {
        const createdAt = item.turnID ? times.get(item.turnID) : Date.parse(pendingByClientID.get(item.clientMessageID || "")?.createdAt || "");
        return createdAt !== undefined && createdAt > startedAt;
      });
      items.splice(next < 0 ? items.length : next, 0, {
        compact: compactRun,
        key: transcriptTurnKey({ clientMessageID: compactRun.clientMessageID, sessionID }),
        kind: "compact",
      });
    }

    for (const turnID of canonicalTurnCache.keys()) {
      if (!seenCanonicalTurnIDs.has(turnID)) {
        canonicalTurnCache.delete(turnID);
      }
    }

    const parents = new Map<string, string>();
    for (const turn of turns) if (turn.retryOfTurnID) parents.set(turn.id, turn.retryOfTurnID);
    for (const overlay of visibleAssistantOverlays) if (overlay.retryOfTurnID) parents.set(overlay.turnID, overlay.retryOfTurnID);
    const busy = Boolean(displayPhase) || pendingUsers.some((pending) => !pending.failure && pending.status !== "steered") ||
      visibleAssistantOverlays.some((overlay) => overlay.status === "streaming" && !completedCanonicalTurnIDs.has(overlay.turnID));
    return projectWidgetNotifications(groupRetryTurns(items.filter((item) => item.contextReset || item.user || item.assistant || item.sequence?.length || item.compact || item.header), parents, busy));
  }, [completedCanonicalTurnIDs, compactRun, displayPhase, modelDisplayNames, pendingUsers, sessionID, turns, visibleAssistantOverlays]);

  const itemKeys = useMemo(() => turnVMs.map((item) => item.key), [turnVMs]);

  return {
    canonicalMessageIDs,
    displayPhase,
    hasItems: turnVMs.length > 0,
    itemKeys,
    turnVMs,
  };
}

function isTurnOutputMessage(message: Message) {
  return message.role !== "user" && message.role !== "system";
}

function isStandaloneCompaction(turn: ConversationTurn) {
  return turn.messages.length > 0 && turn.messages.every(isCompactMessage);
}

function headerFromTurn(turn: ConversationTurn, overlay?: AssistantOverlay): TurnHeaderVM | undefined {
  if (isStandaloneCompaction(turn)) return undefined;
  return {
    startedAt: turn.createdAt,
    endedAt: turn.status === "running" ? undefined : turn.updatedAt,
    // A terminal SSE stops the clock before the final snapshot arrives. That
    // snapshot alone owns timestamps; phase/steering never reset them.
    status: turn.status === "running" && overlay && overlay.status !== "streaming" ? overlay.status : turn.status,
  };
}

function modelFromTurn(turn: ConversationTurn, modelDisplayNames: Record<string, string>): TurnModelVM | undefined {
  // External turns record the conversation's configured model, not the model the client used.
  if (isExternalAgentTurn(turn.clientMessageID) || isStandaloneCompaction(turn)) return undefined;
  if (!turn.model) return undefined;
  const displayName = resolveModelDisplayName(modelDisplayNames, turn.provider, turn.model);
  return displayName
    ? { model: turn.model, provider: turn.provider, displayName }
    : { model: turn.model, provider: turn.provider };
}

function modelSwitchNotice(previous: TurnModelVM | undefined, current: TurnModelVM): TranscriptTurnVM["modelSwitch"] {
  if (!previous || previous.model === current.model) return undefined;
  const from = formatModelLabel(previous.model, previous.displayName);
  const to = formatModelLabel(current.model, current.displayName);
  return from === to ? undefined : { from, to };
}

function userFromMessages(messages: Message[]): UserInputVM | undefined {
  const userMessage = messages.find((message) => message.role === "user");
  if (!userMessage) {
    return undefined;
  }
  return userFromMessage(userMessage);
}

function userFromMessage(userMessage: Message): UserInputVM {
  return {
    metadata: userMessage.metadata,
    attachments: attachmentsFromContentParts(userMessage.parts),
    clientMessageID: userMessage.clientMessageID,
    createdAt: userMessage.createdAt,
    interrupted: userMessage.interrupted,
    localFolders: localFoldersFromContentParts(userMessage.parts),
    messageID: userMessage.id,
    projectReferences: projectReferencesFromContentParts(userMessage.parts),
    parts: userMessage.parts,
    text: textFromContentParts(userMessage.parts),
  };
}

function splitTurnMessages(messages: Message[]) {
  const segments: Array<{ outputs: Message[]; user: Message }> = [];
  for (const message of messages) {
    if (message.role === "user") {
      segments.push({ outputs: [], user: message });
      continue;
    }
    if (message.role === "system" || segments.length === 0) {
      continue;
    }
    segments[segments.length - 1].outputs.push(message);
  }
  return segments;
}

function assistantSegmentKey(user: Pick<Message, "clientMessageID" | "id">, turnID: string) {
  return assistantDisclosureKey({
    clientMessageID: user.clientMessageID,
    messageID: user.id,
    turnID,
  });
}

function liveAssistantSegmentKey(overlay: AssistantOverlay, user?: Pick<Message, "clientMessageID" | "id">) {
  if (overlay.clientMessageID) {
    return assistantDisclosureKey({ clientMessageID: overlay.clientMessageID, turnID: overlay.turnID });
  }
  return user
    ? assistantSegmentKey(user, overlay.turnID)
    : assistantDisclosureKey({ turnID: overlay.turnID });
}

function appendPreviousSegment(
  sequence: NonNullable<TranscriptTurnVM["sequence"]>,
  current: AssistantOverlay | undefined,
  beforeClientMessageID: string,
  user?: Pick<Message, "clientMessageID" | "id">,
  messages?: Message[],
) {
  const previous = current?.previousSegments?.find((segment) => segment.beforeClientMessageID === beforeClientMessageID)?.overlay;
  if (previous?.parts.length) {
    sequence.push({
      key: liveAssistantSegmentKey(previous, user),
      kind: "assistant",
      assistant: { kind: "live", canonicalReady: false, messages, overlay: previous },
    });
  }
}

function userFromPending(message: PendingUserMessage, options: { pending?: boolean } = {}): UserInputVM {
  const parts = message.parts || [];
  return {
    failedMessage: message.failure ? message : undefined,
    attachments: attachmentsFromContentParts(parts),
    clientMessageID: message.clientMessageID,
    createdAt: message.createdAt,
    localFolders: localFoldersFromContentParts(parts),
    metadata: message.metadata,
    projectReferences: projectReferencesFromContentParts(parts),
    pending: options.pending ?? true,
    parts,
    status: options.pending === false ? undefined : message.status,
    text: message.text,
  };
}
