import type { Session } from "@/api/client";
import type { ChildSession } from "@/contracts/api";
import type { InputFlowIdentity } from "@/state/inputFlowStore";

export function inputFlowNeedsReply(status: string | undefined) {
  return status === "waiting" || status === "awaiting_user" || status === "timeout";
}

export function inputFlowConversationID(
  request: InputFlowIdentity, sessions: readonly Session[], children: ReadonlyMap<string, readonly ChildSession[]>,
) {
  if (sessions.some(session => session.id === request.sessionID)) return request.sessionID;
  for (const [parentID, items] of children) {
    if (items.some(child => child.session.id === request.sessionID)) return parentID;
  }
  return undefined;
}
