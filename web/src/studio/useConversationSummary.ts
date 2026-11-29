import { useQuery } from "@tanstack/react-query";
import { listPendingApprovals, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useTranscriptTurns } from "@/components/transcript/useTranscriptTurns";
import { isSessionTurnRunning } from "@/components/session-rail/activity";
import { useInputFlowStore, selectConversationInputFlow } from "@/state/inputFlowStore";
import { useOverlayStore } from "@/state/overlayStore";
import { useI18n } from "@/i18n";

export function useConversationSummary(token: string, session: Session | undefined, childIDs: string[]) {
  const { t } = useI18n();
  const id = session?.id || "";
  // Initialize the same paginated cache as Transcript even before full mode
  // mounts. Shared SSE can then reconcile the final turn before retiring text.
  const history = useTranscriptTurns(token, id);
  const turn = history.turns.at(-1);
  const running = useOverlayStore((state) => !!session && isSessionTurnRunning(session, state.runningTurns, state.turnPhases));
  const phase = useOverlayStore((state) => state.turnPhases[id]);
  const liveText = useOverlayStore((state) => {
    const overlay = state.assistants[state.runningTurns[id] || turn?.id || ""];
    return overlay?.parts.filter((part) => part.type === "text").map((part) => part.text).join(" ") || "";
  });
  // Observe Composer's cache without starting another poll. Keep a real query
  // function: skipToken can replace the shared query's function on re-render,
  // causing approval invalidation to fail while other observers are active.
  const approvals = useQuery({ queryKey: queryKeys.approvals(id),
    queryFn: () => listPendingApprovals(token, id), enabled: false });
  const question = useInputFlowStore((state) => selectConversationInputFlow(state.requests, id, childIDs));
  const confirmation = !!approvals.data?.approvals.length;
  const attention = confirmation || !!question;
  const failed = !running && (turn?.status === "failed" || phase?.phase === "error");
  const lastReply = [...(turn?.messages || [])].reverse().find((message) => message.role === "assistant" && message.kind !== "thought"
    && message.parts.some((part) => part.type === "text" && part.text.trim()));
  const reply = liveText || lastReply?.parts.filter((part) => part.type === "text").map((part) => part.text).join(" ");
  const status = confirmation ? "confirmation" : question ? "waiting" : failed ? "failed" : running ? "running"
    : turn?.status === "cancelled" ? "cancelled" : reply ? "completed" : "idle";
  const text = attention || failed ? t(`studio.request.${status}Hint`)
    : reply || (running ? t("studio.request.runningHint") : t("studio.conversation.ready"));
  return { text: text.replace(/\s+/g, " "), status, running, attention, failed,
    hasActivity: !!turn || !!reply || attention || failed,
    noticeKey: `${id}:${turn?.id || ""}:${status}`,
    ready: Boolean(session) && history.query.isSuccess,
  };
}
