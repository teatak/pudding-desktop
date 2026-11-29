import type { TranscriptTurnVM } from "./types";

// Retry ownership comes only from canonical turns / turn.started, never a local
// button overlay. The root key and user bubble survive every attempt.
export function groupRetryTurns(items: TranscriptTurnVM[], parents: Map<string, string>, busy: boolean): TranscriptTurnVM[] {
  const groups: TranscriptTurnVM[] = [];
  const groupByTurnID = new Map<string, number>();
  for (const item of items) {
    if (item.contextReset) groupByTurnID.clear();
    const parentID = item.turnID && parents.get(item.turnID);
    const parentIndex = parentID ? groupByTurnID.get(parentID) : undefined;
    if (parentIndex === undefined) {
      if (item.turnID) groupByTurnID.set(item.turnID, groups.length);
      groups.push(item);
      continue;
    }
    const parent = groups[parentIndex];
    const { previousAttempts, ...attempt } = parent;
    groups[parentIndex] = {
      ...item,
      anchorID: parent.anchorID || parent.turnID,
      key: parent.key,
      user: parent.user,
      previousAttempts: [...(previousAttempts || []), { ...attempt, anchorID: attempt.turnID, user: undefined, canRetry: false }],
    };
    groupByTurnID.set(item.turnID!, parentIndex);
  }
  const last = groups.at(-1);
  if (!busy && last?.turnID && last.header?.status === "failed") {
    groups[groups.length - 1] = { ...last, canRetry: true };
  }
  return groups;
}
