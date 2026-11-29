import { hasAPIAuthentication } from "@/state/apiTransport";
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { showNotificationAction } from "@/lib/notificationAction";
import { getUserInputRequest, listChildSessions, listSessions, listPendingApprovals } from "@/api/client";
import type { ChildSession } from "@/contracts/api";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { inputFlowConversationID, inputFlowNeedsReply } from "@/lib/inputFlowAttention";
import { normalizeInputFlow } from "@/lib/inputFlowSchema";
import { inputFlowRequestKey, showInputFlow, useInputFlowStore } from "@/state/inputFlowStore";
import { isTurnPhaseActive, useOverlayStore } from "@/state/overlayStore";
import { notifyIfBackground } from "@/lib/desktopBridge";
import { useAssistantSession } from "@/hooks/useAssistant";
import { hasActiveChildSessions } from "@/hooks/useChildSessions";
import { useWindowActive } from "@/hooks/useWindowActive";

const noPendingSessions: ReadonlySet<string> = new Set();
const AttentionContext = createContext(noPendingSessions);
export const useSessionAttentionSessions = () => useContext(AttentionContext);

export function SessionAttentionProvider({ token, activeSessionIDs, readSessionIDs = activeSessionIDs, children }: {
  token: string; activeSessionIDs: string[]; readSessionIDs?: string[]; children: ReactNode;
}) {
  const client = useQueryClient();
  const navigate = useNavigate({ from: "/" });
  const { t } = useI18n();
  const identities = useInputFlowStore(state => state.attentionRequests);
  const listedSessions = useQuery({ queryKey: queryKeys.sessions(), queryFn: () => listSessions(token), enabled: hasAPIAuthentication(token) }).data?.sessions ?? [];
  const assistantSession = useAssistantSession(token);
  const sessions = assistantSession.data ? [...listedSessions, assistantSession.data] : listedSessions;
  const windowActive = useWindowActive();
  // Child questions belong to their parent conversation in the rail. Resolve
  // that relationship from the existing canonical child snapshots, not a guess.
  const hasChildQuestion = identities.some(request => !sessions.some(session => session.id === request.sessionID));
  const childQueries = useQueries({ queries: hasChildQuestion ? sessions.map(session => ({
    queryKey: queryKeys.children(session.id), queryFn: () => listChildSessions(token, session.id), enabled: hasAPIAuthentication(token),
  })) : [] });
  const childMap = new Map<string, readonly ChildSession[]>();
  sessions.forEach((session, index) => { if (childQueries[index]?.data) childMap.set(session.id, childQueries[index].data.children); });
  const queries = useQueries({ queries: identities.map(request => ({
    queryKey: queryKeys.inputRequest(request.sessionID, request.id),
    queryFn: () => getUserInputRequest(token, request.sessionID, request.id), enabled: hasAPIAuthentication(token), retry: false,
    refetchInterval: (query: { state: { data?: { status: string } } }) => inputFlowNeedsReply(query.state.data?.status) ? 1000 : false,
  })) });
  const visible = new Set(activeSessionIDs);
  const active = new Set(windowActive ? readSessionIDs : []);
  const runningTurns = useOverlayStore(state => state.runningTurns);
  const turnPhases = useOverlayStore(state => state.turnPhases);
  // 被动订阅所有会话的 children 缓存（enabled: false，不触发网络请求），
  // 确保切离空闲父会话后仍能感知活跃子会话的审批提醒。
  const sessionChildQueries = useQueries({
    queries: sessions.map(session => ({
      queryKey: queryKeys.children(session.id),
      queryFn: () => listChildSessions(token, session.id),
      enabled: false,
    })),
  });
  const activeChildOwnerIDs = new Set<string>();
  sessions.forEach((session, index) => {
    if (hasActiveChildSessions(sessionChildQueries[index]?.data?.children)) {
      activeChildOwnerIDs.add(session.id);
    }
  });
  const approvalOwners = sessions.filter(session => visible.has(session.id) || session.running
    || runningTurns[session.id] || isTurnPhaseActive(turnPhases[session.id]) || activeChildOwnerIDs.has(session.id));
  // The same parent-scoped snapshot powers approval cards, rail attention and
  // notifications, including children which have no visible SSE subscription.
  const approvalQueries = useQueries({ queries: approvalOwners.map((session) => {
    const hasActiveChild = activeChildOwnerIDs.has(session.id);
    return {
      queryKey: queryKeys.approvals(session.id), queryFn: () => listPendingApprovals(token, session.id),
      enabled: hasAPIAuthentication(token),
      refetchInterval: (query: { state: { data?: { approvals: unknown[] } } }) =>
        session.running || Boolean(runningTurns[session.id]) || isTurnPhaseActive(turnPhases[session.id]) || hasActiveChild || Boolean(query.state.data?.approvals.length)
          ? 5000
          : false,
      refetchIntervalInBackground: true,
    };
  }) });
  const approvalNotices = useRef(new Set<string>());
  const pending = new Set<string>();
  const notices = useRef(new Map<string, boolean>());
  for (const identity of identities) {
    const key = inputFlowRequestKey(identity);
    if (!notices.current.has(key)) notices.current.set(key, document.hasFocus());
  }
  for (let index = 0; index < identities.length; index++) {
    const request = queries[index]?.data;
    const owner = inputFlowConversationID(identities[index], sessions, childMap);
    if (owner && !active.has(owner) && inputFlowNeedsReply(request?.status) && normalizeInputFlow(request?.args)) pending.add(owner);
  }
  approvalOwners.forEach((owner, index) => {
    if (!active.has(owner.id) && approvalQueries[index]?.data?.approvals.length) pending.add(owner.id);
  });
  useEffect(() => {
    approvalOwners.forEach((owner, index) => {
      for (const approval of approvalQueries[index]?.data?.approvals ?? []) {
        if (window.puddingElectronDesktop) void notifyIfBackground({
          kind: "approval", id: approval.id, sessionID: owner.id, title: owner.title,
          body: approval.reason?.trim() || approval.title?.trim() || t("notification.approvalRequested"),
        });
        if (approvalNotices.current.has(approval.id)) continue;
        approvalNotices.current.add(approval.id);
        if (!document.hasFocus() || active.has(owner.id)) continue;
        showNotificationAction({
          message: t("notification.approvalInSession", { title: owner.title || t("session.untitled") }),
          id: `approval-${approval.id}`, description: t("notification.approvalRequested"),
          label: t("notification.openApproval"), pendingMessage: t("common.opening"),
          failure: t("common.openFailed"), retry: t("common.retry"),
          run: () => navigate({ to: "/", search: { session: owner.id } }),
        });
      }
    });
    for (let index = 0; index < identities.length; index++) {
      const identity = identities[index], key = inputFlowRequestKey(identity);
      const request = queries[index]?.data;
      const owner = inputFlowConversationID(identity, sessions, childMap);
      if (!request || !owner || !notices.current.get(key)) continue;
      notices.current.set(key, false);
      if (!document.hasFocus() || active.has(owner) || !inputFlowNeedsReply(request.status) || !normalizeInputFlow(request.args)) continue;
      const sessionTitle = sessions.find(session => session.id === owner)?.title?.trim() || t("session.untitled");
      showNotificationAction({
        message: t("notification.userInputInSession", { title: sessionTitle }),
        id: `input-flow-${key}`, description: request.title,
        label: t("notification.openQuestion"), pendingMessage: t("common.opening"),
        failure: t("inputFlow.reopenFailed"), retry: t("common.retry"),
        run: async () => {
          const snapshot = await client.fetchQuery({ queryKey: queryKeys.inputRequest(identity.sessionID, identity.id),
            queryFn: () => getUserInputRequest(token, identity.sessionID, identity.id), staleTime: 0,
          });
          if (inputFlowNeedsReply(snapshot.status) && normalizeInputFlow(snapshot.args)) showInputFlow(snapshot);
          await navigate({ to: "/", search: { session: owner } });
        },
        cancel: { label: t("notification.ignoreQuestion"), onClick: () => useInputFlowStore.getState().acknowledgeAttention(identity) },
      });
    }
  });
  return <AttentionContext.Provider value={pending.size ? pending : noPendingSessions}>{children}</AttentionContext.Provider>;
}
