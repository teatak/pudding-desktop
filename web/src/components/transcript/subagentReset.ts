import { useCallback, useEffect, useMemo, useState } from "react";
import type { Message } from "@/api/client";
import type { TranscriptTurnVM } from "./types";

export type SubagentResetHistory = {
  turnID: string;
  expanded: boolean;
  navigatingHistory: boolean;
  toggle: () => void;
};

// Mirrors core's versioned SubagentResetFromMessage, never text/tool output.
export function isSubagentContextReset(message: Message): boolean {
  if (message.role !== "summary" || message.kind !== "summary") return false;
  const value = message.metadata;
  if (!value || typeof value !== "object" || !("subagent_reset" in value)) return false;
  const reset = value.subagent_reset;
  if (!reset || typeof reset !== "object" || !("version" in reset) || reset.version !== 1) return false;
  return ["parent_session_id", "parent_turn_id", "call_id", "expected_turn_id", "request_hash"]
    .every(key => key in reset && typeof (reset as Record<string, unknown>)[key] === "string" && Boolean((reset as Record<string, unknown>)[key]));
}

export function resetHistoryBoundary(turns: TranscriptTurnVM[], revealTurnID?: string) {
  let index = turns.length - 1;
  while (index >= 0 && !turns[index].contextReset) index--;
  const before = index < 0 ? [] : turns.slice(0, index);
  const revealingHistory = Boolean(revealTurnID && before.some(turn =>
    turn.turnID === revealTurnID || turn.anchorID === revealTurnID ||
    turn.previousAttempts?.some(attempt => attempt.turnID === revealTurnID)));
  return { index, turnID: index < 0 ? undefined : turns[index].turnID, revealingHistory };
}

// Expansion is scoped to the canonical checkpoint, not a global session flag.
// A new reset collapses old work again; explicit history/search navigation wins.
export function useSubagentResetHistory(turns: TranscriptTurnVM[], sessionID: string, revealTurnID?: string) {
  const boundary = resetHistoryBoundary(turns, revealTurnID);
  const key = boundary.turnID ? `${sessionID}:${boundary.turnID}` : undefined;
  const [expandedKey, setExpandedKey] = useState<string>();
  const expanded = Boolean(key && (expandedKey === key || boundary.revealingHistory));
  useEffect(() => { if (boundary.revealingHistory && key) setExpandedKey(key); }, [boundary.revealingHistory, key]);
  const toggle = useCallback(() => {
    if (!boundary.revealingHistory) setExpandedKey(previous => previous === key ? undefined : key);
  }, [boundary.revealingHistory, key]);
  const visibleTurns = useMemo(() => boundary.index < 0 || expanded ? turns : turns.slice(boundary.index), [boundary.index, expanded, turns]);
  const resetHistory = useMemo<SubagentResetHistory | undefined>(() => boundary.turnID
    ? {turnID: boundary.turnID, expanded, navigatingHistory: boundary.revealingHistory, toggle}
    : undefined, [boundary.turnID, boundary.revealingHistory, expanded, toggle]);
  return { visibleTurns, resetHistory, canLoadHistory: boundary.index < 0 || expanded };
}
