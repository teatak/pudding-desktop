import { useTranscriptTurnsQuery } from "@/components/transcript/useTranscriptTurns";
import { textFromContentParts } from "@/components/transcript/types";
import { isExternalAgentTurn, readExternalAgentTask } from "@/mcp/externalAgent";
import { useOverlayStore } from "@/state/overlayStore";

export function useRunningExternalAgent(token: string, sessionID: string, turnID?: string) {
  const pending = useOverlayStore(state => turnID ? state.pendingUsers[sessionID]?.find(
    input => input.turnID === turnID && isExternalAgentTurn(input.clientMessageID),
  ) : undefined);
  // Transcript owns fetching. Observe its snapshot when opening a conversation mid-turn.
  const history = useTranscriptTurnsQuery(token, sessionID, false);
  if (!turnID) return;
  if (pending) return readExternalAgentTask(pending.text, pending.metadata);
  const turn = history.data?.pages[0]?.turns.find(item => item.id === turnID);
  if (turn?.status !== "running" || !isExternalAgentTurn(turn.clientMessageID)) return;
  const user = turn.messages.find(message => message.role === "user");
  return readExternalAgentTask(textFromContentParts(user?.parts ?? []), user?.metadata);
}
