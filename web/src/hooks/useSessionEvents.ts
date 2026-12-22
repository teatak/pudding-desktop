import { currentContentToolName } from "@/lib/contentToolCompat";
import { reportConversationError } from "@/lib/conversationErrors";
import { scheduledTasksKey } from "@/lib/scheduledTasks";
import { reconcileAutomaticTranscription } from "@/state/audioInputStore";
import { hasAPIAuthentication, sessionEventsPath, usesCookieAuthentication } from "@/state/apiTransport";
import { requestStudioReveal } from "@/state/studioRevealStore";
import { studioKeys, invalidateStudioItems } from "@/studio/client";
import { receivePageEditOperation } from "@/studio/page/editEvents";
import { isCancelledError, type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import {
  getTurn,
  listBrowserTabs,
  listPendingApprovals,
  type AudioBindings,
  type BrowserTab,
  type BackgroundProcess,
  type ConversationTurn,
  type PendingApproval,
  type QueuedInput,
  type Session,
  type TurnOutlineEntry,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import {
  allowElectronBrowserTab,
  hasElectronWebviewBrowser,
  markElectronBrowserSessionClosed,
} from "@/browser/electronBridge";
import { preferredBrowserTab, upsertBrowserTab } from "@/browser/helpers";
import type { BrowserTabsData } from "@/browser/types";
import { isCompactMessage } from "@/components/transcript/compactOutput";
import { refreshLatestTurns, upsertTurnIntoPages, type TurnsInfiniteData } from "@/components/transcript/useTranscriptTurns";
import { syncProjectFromEvent } from "@/components/project/projectEvents";
import { sessionEvent, type SessionEvent } from "@/contracts/events";
import { syncSessionProjectState } from "@/lib/sessionProjectState";
import { refreshInputRequestForQueuedInput } from "@/lib/inputFlowQueries";
import { createSessionEventBatcher } from "@/lib/sessionEventBatcher";
import { notifyIfBackground } from "@/lib/desktopBridge";
import { translate } from "@/i18n";
import { toast } from "@/lib/notifications";
import { apiURL } from "@/state/apiBase";
import { requestBrowserReveal } from "@/state/browserRevealStore";
import { isStaleSessionEvent, isTurnPhaseActive, useOverlayStore } from "@/state/overlayStore";

export function reconcileBackgroundSessionTurn(queryClient: QueryClient, turn: ConversationTurn, { markCompletion = true } = {}) {
  if (turn.status === "running") return;
  const state = useOverlayStore.getState();
  const runningTurnID = state.runningTurns[turn.sessionID];
  const phase = state.turnPhases[turn.sessionID];
  if (runningTurnID && runningTurnID !== turn.id) return;
  if (isTurnPhaseActive(phase) && (phase?.turnID
    ? phase.turnID !== turn.id : phase?.clientMessageID !== turn.clientMessageID)) return;
  if (runningTurnID !== turn.id && phase?.turnID !== turn.id) return;
  const wasActive = Boolean(runningTurnID) || isTurnPhaseActive(phase);
  // Reconcile the tracked canonical turn after a missed event; an older
  // response must not retire a newer submission or relight an acknowledged one.
  queryClient.setQueryData<TurnsInfiniteData>(queryKeys.turns(turn.sessionID), (previous) => upsertTurnIntoPages(previous, turn));
  state.reconcileMessages(turn.sessionID, turn.messages);
  state.reconcileTurns(turn.sessionID, [turn], false);
  if (markCompletion && wasActive && turn.status === "completed") state.markSessionCompleted(turn.sessionID);
}

export function useSessionEvents(sessionID: string | undefined, token: string) {
  useVisibleSessionEvents(sessionID ? [sessionID] : [], token);
}

export function useVisibleSessionEvents(sessionIDs: string[], token: string) {
  useSessionEventSources(sessionIDs, token, true);
}

export function useBackgroundSessionEvents(sessionIDs: string[], token: string) {
  useSessionEventSources(sessionIDs, token, false);
}

function useSessionEventSources(sessionIDs: string[], token: string, syncMessages: boolean) {
  const queryClient = useQueryClient();
  const applyEvent = useOverlayStore((state) => state.applyEvent);
  const sessionIDsKey = normalizeSessionIDs(sessionIDs).join("\n");

  useEffect(() => {
    if (!hasAPIAuthentication(token) || !sessionIDsKey) {
      return;
    }
    const sources = sessionIDsKey.split("\n").map((sessionID) =>
      openSessionEventSource({
        applyEvent,
        queryClient,
        sessionID,
        syncMessages,
        token,
      }),
    );
    return () => {
      for (const source of sources) {
        source.close();
      }
    };
  }, [applyEvent, queryClient, sessionIDsKey, syncMessages, token]);
}

function normalizeSessionIDs(sessionIDs: string[]) {
  return Array.from(new Set(sessionIDs.filter(Boolean))).sort();
}

export function openSessionEventSource({
  applyEvent,
  queryClient,
  sessionID,
  syncMessages,
  token,
}: {
  applyEvent: (event: SessionEvent) => void;
  queryClient: QueryClient;
  sessionID: string;
  syncMessages: boolean;
  token: string;
}) {
  const syncedTurnIDs = new Set<string>();
  let closed = false;
  const nativeNotifications = !usesCookieAuthentication() && typeof window !== "undefined" && Boolean(window.puddingElectronDesktop);
  const sessionTitle = () => queryClient.getQueryData<Session>(queryKeys.session(sessionID))?.title?.trim()
    || queryClient.getQueryData<{ sessions: Session[] }>(queryKeys.sessions())?.sessions.find((s) => s.id === sessionID)?.title?.trim()
    || "Pudding";
  const notifyCompletion = (turnID: string, summary: string | undefined) => {
    void notifyIfBackground({
      kind: "completed", id: turnID, title: sessionTitle(),
      body: summary || translate("notification.turnCompleted"),
      sessionID,
    });
  };
  const fetchCanonicalTurn = (turnID: string) => getTurn(token, sessionID, turnID)
    .then(turn => {
      if (syncMessages) {
        queryClient.setQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID), previous => upsertTurnIntoPages(previous, turn));
      }
      return turn;
    })
    .catch(error => {
      console.warn("failed to sync turn", error);
    });
  const notifyApproval = (data: Extract<SessionEvent, { kind: "approval.requested" }>) => {
    if (nativeNotifications) void notifyIfBackground({
      kind: "approval", id: data.approvalID, title: sessionTitle(),
      body: data.reason?.trim() || data.title?.trim() || translate("notification.approvalRequested"),
      sessionID,
    });
  };
  const hydrateApprovals = () => hydratePendingApprovals(queryClient, (data) => {
    if (closed) return;
    batch.flush();
    applyEvent(data);
    notifyApproval(data);
  }, token, sessionID);
  const observeApprovals = () => hydratePendingApprovals(queryClient, (data) => {
    if (!closed) notifyApproval(data);
  }, token, sessionID);
  const after = useOverlayStore.getState().lastEventSeqs[sessionID];
  const turnsKey = queryKeys.turns(sessionID);
  const updatesAtSubscribe = queryClient.getQueryState(turnsKey)?.dataUpdateCount ?? 0;
  let firstConnection = !after;
  // Native EventSource preserves Last-Event-ID on reconnect; after resumes a new subscription.
  const source = new EventSource(apiURL(sessionEventsPath(sessionID, token, after)), { withCredentials: usesCookieAuthentication() });
  source.onopen = () => {
    if (usesCookieAuthentication()) window.dispatchEvent(new CustomEvent("pudding-remote-stream", { detail: { sessionID, state: "connected" } }));
    // This also refreshes the observed approvals query. Invalidating it again
    // here can cancel the very snapshot we need to restore the pending cards.
    hydrateApprovals();
    // Reset checkpoints emit lifecycle changes, not task completion. Recover
    // the canonical history after reconnecting even in the native desktop.
    const state = useOverlayStore.getState();
    const turnID = state.runningTurns[sessionID] || state.turnPhases[sessionID]?.turnID;
    const recoverTurn = Boolean(turnID && isTurnPhaseActive(state.turnPhases[sessionID]));
    const checkInitialPage = firstConnection && syncMessages && !recoverTurn;
    firstConnection = false;
    const refreshHistory = async () => {
      const outlineKey = queryKeys.turnOutline(sessionID);
      const outlineRefresh = queryClient.invalidateQueries({ queryKey: outlineKey });
      if (!syncMessages && !usesCookieAuthentication()) return;
      // On an idle stream the first open can arrive a heartbeat after the
      // initial GET. Check the small outline for turns added during setup.
      const history = queryClient.getQueryState<TurnsInfiniteData>(turnsKey);
      const recent = history?.data?.pages[0]?.turns;
      if (checkInitialPage && history?.status === "success" && history.dataUpdateCount > updatesAtSubscribe
        && recent && !recent.some(turn => turn.status === "running")) {
        await outlineRefresh;
        if (closed) return;
        const outline = queryClient.getQueryState<{ turns: TurnOutlineEntry[] }>(outlineKey);
        if (outline?.status === "success" && !outline.isInvalidated && outline.data?.turns.at(-1)?.id === recent.at(-1)?.id) return;
      }
      await refreshLatestTurns(queryClient, token, sessionID).catch(error => console.warn("failed to refresh session turns", error));
    };
    if (!recoverTurn) void refreshHistory();
    void queryClient.invalidateQueries({ queryKey: queryKeys.outputTurns(sessionID) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.children(sessionID) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.backgroundProcesses(sessionID) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessionDirectories(sessionID) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.commandApprovals(sessionID) });
    void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project"] });
    // Tool events are transient and cannot be replayed after reconnecting.
    // Reconcile Studio and schedule snapshots, including already-ended turns.
    void invalidateStudioItems(queryClient);
    void queryClient.invalidateQueries({ queryKey: scheduledTasksKey });
    void queryClient.invalidateQueries({ queryKey: queryKeys.assistant(), exact: true });
    void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionID), exact: true });
    if (recoverTurn) {
      // A reconnect can start after the terminal event. Retire only the exact
      // turn already tracked by this renderer, without fetching all history.
      void getTurn(token, sessionID, turnID!).then(turn => {
        if (closed) return;
        reconcileBackgroundSessionTurn(queryClient, turn);
        void refreshHistory();
      }).catch(error => {
        console.warn("failed to reconcile reconnected turn", error);
        if (!closed) void refreshHistory();
      });
    }
  };
  const handleMessage = (event: MessageEvent<string>) => {
    let payload: unknown;
    try {
      payload = JSON.parse(event.data);
    } catch {
      console.warn("malformed session event payload", event.data);
      return;
    }
    const parsed = sessionEvent.safeParse(payload);
    if (!parsed.success) {
      console.warn("invalid session event", parsed.error);
      return;
    }
    batch.push(parsed.data);
  };
  const batch = createSessionEventBatcher((data) => {
    // Overlapping reconnects must not revive an old attempt or clear the new
    // attempt's sidebar activity. Apply the same ordering boundary to all caches.
    const state = useOverlayStore.getState();
    if (isStaleSessionEvent(state, data)) return;
    if (data.kind === "input.steer_failed") {
      toast.error(translate("composer.steerFailed"), { position: "top-center" });
      return;
    }
    const notifyCompleted = data.kind === "turn.completed" && nativeNotifications;
    // Standalone compaction uses the same completion event but never starts a
    // running turn. Check the saved message when the completion has no live turn.
    const verifyCompletion = notifyCompleted && state.runningTurns[sessionID] !== data.turnID;
    const summary = notifyCompleted ? extractTurnSummary(data.turnID) : undefined;
    if (data.kind === "turn.started") {
      state.clearSessionCompletion(data.sessionID);
    } else if (data.kind === "turn.completed") {
      state.markSessionCompleted(data.sessionID);
    }
    if (notifyCompleted && !verifyCompletion) {
      notifyCompletion(data.turnID, summary);
    } else if (data.kind === "approval.requested") {
      notifyApproval(data);
    }
    // Store subscribers run outside React's render error boundary.
    try {
      applyEvent(data);
    } catch (error) {
      reportConversationError("session-event", sessionID, error);
      throw error;
    }
    if (isTurnTerminalEvent(data)) void queryClient.invalidateQueries({ predicate: query => query.queryKey[0] === "studio" && query.queryKey[2] === "edit-operations" });
    if (data.kind === "turn.tool" && data.phase === "ok" && data.name === "builtin_scheduled_task") {
      void queryClient.invalidateQueries({ queryKey: scheduledTasksKey });
    }
    if (data.kind === "turn.tool" && data.phase === "ok" && ["builtin_assistant_rename", "builtin_assistant_memory", "builtin_assistant_user_name"].includes(data.name ?? "")) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.assistant(), exact: true });
    }
    if (data.kind === "turn.tool" && data.phase === "ok" && ["builtin_page_create", "builtin_page_edit", "builtin_page_rename", "builtin_sheet_create", "builtin_sheet_edit", "builtin_artifact_open", "builtin_studio_open"].includes(currentContentToolName(data.name) ?? "")) {
      void invalidateStudioItems(queryClient);
      void queryClient.invalidateQueries({ queryKey: queryKeys.studioMounts(data.sessionID) });
      try {
        const result = JSON.parse(data.content ?? "{}");
        if (currentContentToolName(data.name) === "builtin_page_edit") {
          receivePageEditOperation(queryClient, result);
          if (result.itemID) void queryClient.invalidateQueries({ queryKey: studioKeys.edits(result.itemID) });
        }
        if (result.itemID) void queryClient.invalidateQueries({ queryKey: studioKeys.content(result.itemID) });
        const mountID = (data.name === "builtin_artifact_open" || data.name === "builtin_studio_open") ? result.id : result.mountID;
        if (mountID) requestStudioReveal(data.sessionID, mountID);
      } catch { /* A malformed result does not change content. */ }
    }
    if (data.kind === "collaboration.changed" || data.kind === "approval.requested" || data.kind === "approval.resolved" || data.kind === "turn.started" || isTurnTerminalEvent(data) || data.kind === "input.queued" || data.kind === "input.updated") {
      void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "session" && (query.queryKey[2] === "children" || query.queryKey[2] === "approvals" || query.queryKey[2] === "assistant-tasks") });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session(data.sessionID), exact: true });
    }

    if (syncMessages && data.kind === "collaboration.changed") {
      void refreshLatestTurns(queryClient, token, data.sessionID).catch(error => console.warn("failed to refresh subagent lifecycle", error));
    }
    if (data.kind === "collaboration.changed") {
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessionUsage(data.sessionID) });
    }

    syncAudioBindingsFromEvent(queryClient, data);
    if (!usesCookieAuthentication()) syncBrowserStateFromEvent(queryClient, data, syncMessages, token);
    syncProjectFromEvent(queryClient, data);
    syncBackgroundProcessFromEvent(queryClient, data);
    syncSessionListFromEvent(queryClient, data);
    syncApprovalStateFromEvent(queryClient, token, data);
    if (data.kind === "input.queued" || data.kind === "input.updated" || data.kind === "input.steered" || data.kind === "turn.started") {
      void refreshInputRequestForQueuedInput(queryClient, data.sessionID, data.clientMessageID);
    }
    if (
      data.kind === "turn.tool" &&
      (data.name === "builtin_plugin_load" || data.name === "builtin_plugin_unload") &&
      (data.phase === "ok" || data.phase === "error")
    ) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
    }
    if (data.kind === "turn.started" || data.kind === "turn.compacted" || isTurnTerminalEvent(data)) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessionUsage(sessionID) });
    }
    if (data.kind === "turn.started" || isTurnTerminalEvent(data)) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.studioRequests(sessionID) });
    }
    if (data.kind === "turn.started" || data.kind === "widget.notice" || data.kind === "assistant.call" || data.kind === "input.steered" || isTurnTerminalEvent(data)) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.turnOutline(sessionID) });
    }
    if (isTurnTerminalEvent(data)) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.outputTurns(sessionID) });
      void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project"] });
      void invalidateStudioItems(queryClient);
    }
    if (verifyCompletion || (syncMessages && (data.kind === "turn.started" || data.kind === "turn.compacted" || data.kind === "turn.local_agent_context" || isTurnTerminalEvent(data)))) {
      if (syncMessages) syncedTurnIDs.add(data.turnID);
      const snapshot = fetchCanonicalTurn(data.turnID);
      if (verifyCompletion) void snapshot.then(turn => {
        if (turn && !turn.messages.some(message => message.id === data.assistantMessageID && isCompactMessage(message))) {
          notifyCompletion(data.turnID, summary || extractCanonicalTurnSummary(turn));
        }
      });
    }
    if ((data.kind === "input.steered" || data.kind === "widget.notice" || data.kind === "assistant.call") && syncMessages) {
      syncedTurnIDs.add(data.turnID);
      void fetchCanonicalTurn(data.turnID);
    }
    if (syncMessages && (data.kind === "turn.delta" || data.kind === "turn.tool") && data.turnID && !syncedTurnIDs.has(data.turnID)) {
      syncedTurnIDs.add(data.turnID);
      void fetchCanonicalTurn(data.turnID);
    }
    if (syncMessages && (isInputEvent(data) || data.kind === "input.steered" || data.kind === "turn.started")) {
      const inputEvent = data;
      if (inputEvent.kind === "turn.started" || inputEvent.kind === "input.steered" ||
        (inputEvent.kind === "input.updated" && (inputEvent.status === "promoted" || inputEvent.status === "cancelled"))) {
        queryClient.setQueryData<{ queuedInputs: QueuedInput[] }>(queryKeys.queuedInputs(sessionID), (data) => data
          ? { queuedInputs: data.queuedInputs.filter((input) => input.clientMessageID !== inputEvent.clientMessageID) }
          : data);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.queuedInputs(sessionID) });
    }
  });
  source.onerror = () => {
    firstConnection = false;
    batch.flush();
    if (usesCookieAuthentication()) window.dispatchEvent(new CustomEvent("pudding-remote-stream", { detail: { sessionID, state: "disconnected" } }));
  };

  source.addEventListener("turn.started", handleMessage);
  source.addEventListener("turn.delta", handleMessage);
  source.addEventListener("turn.tool", handleMessage);
  source.addEventListener("turn.compaction", handleMessage);
  source.addEventListener("turn.completed", handleMessage);
  source.addEventListener("turn.compacted", handleMessage);
  source.addEventListener("turn.local_agent_context", handleMessage);
  source.addEventListener("widget.notice", handleMessage);
  source.addEventListener("assistant.call", handleMessage);
  source.addEventListener("turn.failed", handleMessage);
  source.addEventListener("turn.cancelled", handleMessage);
  source.addEventListener("input.queued", handleMessage);
  source.addEventListener("input.updated", handleMessage);
  source.addEventListener("input.steered", handleMessage);
  source.addEventListener("input.steer_failed", handleMessage);
  source.addEventListener("audio.bindings", handleMessage);
  source.addEventListener("audio.input_level", handleMessage);
  source.addEventListener("approval.requested", handleMessage);
  source.addEventListener("approval.resolved", handleMessage);
  source.addEventListener("process.started", handleMessage);
  source.addEventListener("process.finished", handleMessage);
  source.addEventListener("process.stopped", handleMessage);
  source.addEventListener("process.removed", handleMessage);
  source.addEventListener("session.titled", handleMessage);
  source.addEventListener("session.directories.changed", handleMessage);
  source.addEventListener("collaboration.changed", handleMessage);
  source.addEventListener("ping", handleMessage);
  // Approval events are transient. Recover their canonical snapshot on connect
  // and when leaving the foreground; native delivery owns focus and deduplication.
  if (nativeNotifications) window.addEventListener("blur", observeApprovals);
  return {
    close: () => {
      closed = true;
      if (nativeNotifications) window.removeEventListener("blur", observeApprovals);
      source.close();
      batch.flush();
    },
  };
}

function syncApprovalStateFromEvent(queryClient: QueryClient, token: string, event: SessionEvent) {
  if (
    event.kind !== "approval.resolved"
    || event.approvalKind !== "capability"
    || event.status !== "approved"
    || approvalScope(event.payload) !== "session"
  ) {
    return;
  }
  void syncSessionProjectState(queryClient, token, event.sessionID);
}

function approvalScope(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return "";
  }
  const scope = (payload as { scope?: unknown }).scope;
  return scope === "turn" || scope === "session" ? scope : "";
}

function syncBrowserStateFromEvent(
  queryClient: QueryClient,
  event: SessionEvent,
  revealVisibleSession: boolean,
  token: string,
) {
  if (event.kind !== "turn.tool" || (event.phase !== "ok" && event.phase !== "error")) {
    return;
  }
  if (!event.name?.startsWith("builtin_browser_")) {
    return;
  }
  if (!revealVisibleSession) {
    return;
  }
  const syncedFromToolResult = syncBrowserToolResult(queryClient, event);
  void queryClient.invalidateQueries({ queryKey: queryKeys.browserTabs(event.sessionID) });
  const shouldReveal = revealVisibleSession && shouldRevealBrowserTool(event);
  if (shouldReveal && syncedFromToolResult) {
    publishBrowserActivity(queryClient, event);
  }
  void hydrateBrowserState(queryClient, token, event.sessionID).then((hasBrowser) => {
    if (shouldReveal && hasBrowser && !syncedFromToolResult) {
      publishBrowserActivity(queryClient, event);
    }
  });
}

function publishBrowserActivity(
  queryClient: QueryClient,
  event: Extract<SessionEvent, { kind: "turn.tool" }>,
) {
  const tabs = queryClient.getQueryData<BrowserTabsData>(queryKeys.browserTabs(event.sessionID))?.tabs
    .filter((tab) => tab.sessionID === event.sessionID) || [];
  const tab = preferredBrowserTab(tabs, null);
  requestBrowserReveal(event.sessionID, tab?.id);
}

function syncBrowserToolResult(queryClient: QueryClient, event: Extract<SessionEvent, { kind: "turn.tool" }>) {
  const processModeFallback = hasElectronWebviewBrowser() ? "webview" : "headless";
  if (event.name === "builtin_browser_close" && event.phase === "ok") {
    const remaining = browserTabsFromToolContent(event.content, event.sessionID);
    if (remaining.length > 0) {
      remaining.forEach((tab) => allowElectronBrowserTab(event.sessionID, tab.id));
      queryClient.setQueryData(queryKeys.browserTabs(event.sessionID), { tabs: remaining, processMode: remaining[0]?.mode || processModeFallback });
      return true;
    }
    markElectronBrowserSessionClosed(event.sessionID);
    queryClient.setQueryData(queryKeys.browserTabs(event.sessionID), { tabs: [], processMode: processModeFallback });
    return false;
  }
  const tab = browserTabFromToolContent(event.content, event.sessionID);
  if (!tab) {
    return false;
  }
  allowElectronBrowserTab(event.sessionID, tab.id);
  queryClient.setQueryData(queryKeys.browserTabs(event.sessionID), (current: BrowserTabsData | undefined) => ({
    tabs: upsertBrowserTab(current?.tabs || [], tab),
    processMode: tab.mode || current?.processMode || processModeFallback,
  }));
  return true;
}

function browserTabsFromToolContent(content: string | undefined, expectedSessionID: string): BrowserTab[] {
  if (!content) {
    return [];
  }
  try {
    const payload = JSON.parse(content) as { tabs?: unknown };
    if (!Array.isArray(payload.tabs)) {
      return [];
    }
    return payload.tabs
      .map((item) => normalizeBrowserTab(item, expectedSessionID))
      .filter((tab): tab is BrowserTab => Boolean(tab));
  } catch {
    return [];
  }
}

function browserTabFromToolContent(content: string | undefined, expectedSessionID: string): BrowserTab | null {
  if (!content) {
    return null;
  }
  try {
    const payload = JSON.parse(content);
    return firstBrowserTab(payload, expectedSessionID);
  } catch {
    return null;
  }
}

function firstBrowserTab(value: unknown, expectedSessionID: string): BrowserTab | null {
  const direct = normalizeBrowserTab(value, expectedSessionID);
  if (direct) {
    return direct;
  }
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  for (const key of ["tab", "action", "observation"]) {
    const tab = firstBrowserTab(record[key], expectedSessionID);
    if (tab) {
      return tab;
    }
  }
  if (Array.isArray(record.tabs)) {
    for (const item of record.tabs) {
      const tab = firstBrowserTab(item, expectedSessionID);
      if (tab) {
        return tab;
      }
    }
  }
  return null;
}

function normalizeBrowserTab(value: unknown, expectedSessionID: string): BrowserTab | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = stringField(record.id);
  const sessionID = stringField(record.sessionID) || expectedSessionID;
  const url = stringField(record.url);
  if (!id || sessionID !== expectedSessionID || !url) {
    return null;
  }
  const now = new Date().toISOString();
  return {
    id,
    sessionID,
    targetID: stringField(record.targetID) || undefined,
    url,
    title: stringField(record.title),
    faviconURL: stringField(record.faviconURL) || undefined,
    mode: record.mode === "external" ? "external" : record.mode === "webview" ? "webview" : hasElectronWebviewBrowser() ? "webview" : "headless",
    canGoBack: booleanField(record.canGoBack),
    canGoForward: booleanField(record.canGoForward),
    createdAt: stringField(record.createdAt) || now,
    updatedAt: stringField(record.updatedAt) || now,
  };
}

function stringField(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function booleanField(value: unknown) {
  return typeof value === "boolean" ? value : undefined;
}

async function hydrateBrowserState(queryClient: QueryClient, token: string, sessionID: string) {
  try {
    const tabs = await queryClient.fetchQuery({
      queryKey: queryKeys.browserTabs(sessionID),
      queryFn: () => listBrowserTabs(token, sessionID),
      staleTime: 0,
    });
    const liveTabs = tabs.tabs.filter((tab) => tab.sessionID === sessionID);
    liveTabs.forEach((tab) => allowElectronBrowserTab(sessionID, tab.id));
    return liveTabs.length > 0;
  } catch (error) {
    console.warn("failed to hydrate browser state from tool event", error);
    return false;
  }
}

function shouldRevealBrowserTool(event: Extract<SessionEvent, { kind: "turn.tool" }>) {
  if (event.name === "builtin_browser_close") {
    return false;
  }
  if (event.name === "builtin_browser_status") {
    return browserStatusHasTab(event.content);
  }
  return true;
}

function browserStatusHasTab(content: string | undefined) {
  if (!content) {
    return false;
  }
  try {
    const payload = JSON.parse(content) as { has_tab?: unknown; tab?: unknown };
    return payload.has_tab === true || Boolean(payload.tab);
  } catch {
    return false;
  }
}

function lastNonEmptyTextPart(parts: ReadonlyArray<{ type: string; text?: string }> | undefined): string | undefined {
  if (!Array.isArray(parts)) return undefined;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.type === "text" && part.text?.trim()) {
      return part.text.trim();
    }
  }
  return undefined;
}

function extractTurnSummary(turnID: string): string | undefined {
  const assistant = useOverlayStore.getState().assistants[turnID];
  if (!assistant) return undefined;
  const currentText = lastNonEmptyTextPart(assistant.parts);
  if (currentText) return currentText;
  if (Array.isArray(assistant.previousSegments)) {
    for (let i = assistant.previousSegments.length - 1; i >= 0; i--) {
      const overlay = assistant.previousSegments[i]?.overlay;
      const segmentText = lastNonEmptyTextPart(overlay?.parts) || overlay?.text?.trim();
      if (segmentText) return segmentText;
    }
  }
  return assistant.text?.trim() || undefined;
}

function extractCanonicalTurnSummary(turn: ConversationTurn): string | undefined {
  for (let i = turn.messages.length - 1; i >= 0; i--) {
    const message = turn.messages[i];
    if (message.role !== "assistant" || message.kind === "thought" || isCompactMessage(message)) {
      continue;
    }
    const text = lastNonEmptyTextPart(message.parts) || message.text?.trim();
    if (text) return text;
  }
  return undefined;
}

function hydratePendingApprovals(
  queryClient: QueryClient,
  applyEvent: (event: Extract<SessionEvent, { kind: "approval.requested" }>) => void,
  token: string,
  sessionID: string,
) {
  void queryClient.fetchQuery({ queryKey: queryKeys.approvals(sessionID),
    queryFn: () => listPendingApprovals(token, sessionID), staleTime: 0 })
    .then(({ approvals }) => {
      for (const approval of approvals) {
        applyEvent(pendingApprovalToEvent(approval));
      }
    })
    .catch((error) => {
      if (isCancelledError(error)) return;
      console.warn("failed to hydrate pending approvals", error);
    });
}

function pendingApprovalToEvent(approval: PendingApproval): Extract<SessionEvent, { kind: "approval.requested" }> {
  return {
    kind: "approval.requested",
    sessionID: approval.sessionID,
    turnID: approval.turnID,
    callID: approval.callID,
    approvalID: approval.id,
    approvalKind: approval.approvalKind,
    title: approval.title,
    reason: approval.reason,
    risk: approval.risk,
    payload: approval.payload,
  };
}

function syncAudioBindingsFromEvent(queryClient: QueryClient, event: SessionEvent) {
  if (event.kind === "audio.bindings") {
    reconcileAutomaticTranscription({ inputOwner: event.inputOwner ?? "", inputMode: event.inputMode ?? "" });
    // A REST read started before this binding event must not restore an old owner.
    void queryClient.cancelQueries({ queryKey: queryKeys.audioBindings() });
    queryClient.setQueryData<{ bindings: AudioBindings }>(queryKeys.audioBindings(), {
      bindings: {
        inputOwner: event.inputOwner,
        inputMode: event.inputMode,
        inputLevel: event.inputLevel,
      },
    });
    return;
  }
  if (event.kind === "audio.input_level") {
    queryClient.setQueryData<{ bindings: AudioBindings }>(queryKeys.audioBindings(), (previous) => {
      const current = previous?.bindings;
      if (!current || current.inputOwner !== event.sessionID) {
        return previous;
      }
      return {
        bindings: {
          ...current,
          inputLevel: event.inputLevel,
        },
      };
    });
  }
}

function syncSessionListFromEvent(queryClient: QueryClient, event: SessionEvent) {
  if (event.kind === "turn.started") {
    patchSessionInList(queryClient, event.sessionID, { lastActivityAt: new Date().toISOString(), running: true });
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
    return;
  }
  if (isTurnTerminalEvent(event)) {
    patchSessionInList(queryClient, event.sessionID, { running: false });
    return;
  }
  if (event.kind === "widget.notice" || event.kind === "assistant.call" || event.kind === "input.queued" || event.kind === "input.steered" || event.kind === "turn.compacted") {
    patchSessionInList(queryClient, event.sessionID, { lastActivityAt: new Date().toISOString() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
    return;
  }
  if (event.kind === "session.titled") {
    patchSessionInList(queryClient, event.sessionID, { title: event.title });
  }
}

function syncBackgroundProcessFromEvent(queryClient: QueryClient, event: SessionEvent) {
  if (event.kind !== "process.started" && event.kind !== "process.finished" && event.kind !== "process.stopped" && event.kind !== "process.removed") {
    return;
  }
  if (event.kind === "process.removed") {
    queryClient.setQueryData<{ processes: BackgroundProcess[] }>(
      queryKeys.backgroundProcesses(event.sessionID),
      (previous) => ({
        processes: (previous?.processes ?? []).filter((process) => process.processID !== event.payload.processID),
      }),
    );
    queryClient.removeQueries({ queryKey: queryKeys.backgroundProcess(event.sessionID, event.payload.processID) });
    return;
  }
  queryClient.setQueryData<{ processes: BackgroundProcess[] }>(
    queryKeys.backgroundProcesses(event.sessionID),
    (previous) => {
      const current = previous?.processes ?? [];
      const index = current.findIndex((process) => process.processID === event.payload.processID);
      if (index < 0) {
        return { processes: [event.payload, ...current] };
      }
      const processes = [...current];
      processes[index] = event.payload;
      return { processes };
    },
  );
  void queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
  void queryClient.invalidateQueries({ queryKey: queryKeys.backgroundProcess(event.sessionID, event.payload.processID) });
}

function isTurnTerminalEvent(
  event: SessionEvent,
): event is Extract<SessionEvent, { kind: "turn.completed" | "turn.failed" | "turn.cancelled" }> {
  return event.kind === "turn.completed" || event.kind === "turn.failed" || event.kind === "turn.cancelled";
}

function isInputEvent(event: SessionEvent) {
  return event.kind === "input.queued" || event.kind === "input.updated";
}

function patchSessionInList(queryClient: QueryClient, sessionID: string, patch: Partial<Session>) {
  queryClient.setQueryData<Session>(queryKeys.session(sessionID), previous => previous ? { ...previous, ...patch } : previous);
  queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) => {
    if (!previous) {
      return previous;
    }
    let matched = false;
    const sessions = previous.sessions.map((session) => {
      if (session.id !== sessionID) {
        return session;
      }
      matched = true;
      return { ...session, ...patch };
    });
    return matched ? { sessions: sortSessionsByActivity(sessions) } : previous;
  });
}

function sortSessionsByActivity(sessions: Session[]) {
  return [...sessions].sort((a, b) => {
    const activityDiff = Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
    if (activityDiff !== 0) {
      return activityDiff;
    }
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}
