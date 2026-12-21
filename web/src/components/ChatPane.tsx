import type { ApprovalMode, ApprovalModel } from "@/contracts/api";
import { AssistantLiveEntry } from "./assistant/AssistantLiveSetup";
import { AssistantLivePanel } from "./assistant/AssistantLive";
import { useAssistantLive } from "@/state/assistantLiveStore";
import { ChatPaneHeader } from "./ChatPaneHeader";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { SquarePen, X } from "@/components/icons";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { HeaderProjectLink, SessionHeaderTitle, useHeaderProject, useOpenHeaderProject } from "./SessionHeaderTitle";
import { AppTooltip } from "@/components/AppTooltip";
import { AssistantActionsMenu } from "@/components/assistant/AssistantActionsMenu";
import { AssistantSettingsDialog } from "@/components/assistant/AssistantSettingsDialog";
import { AssistantWelcome } from "@/components/assistant/AssistantWelcome";
import { useAssistant } from "@/hooks/useAssistant";
import type { useAssistantChat } from "@/hooks/useAssistantChat";
import { useConversationFind } from "@/hooks/useConversationFind";

import {
  APIError,
  getSession,
  listSessions,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Conversation } from "@/components/Conversation";
import { DraftConversation } from "@/components/DraftConversation";
import { isNewWidgetDraftTarget } from "@/studio/templates";
import { SessionPluginsControl } from "@/components/SessionPluginsControl";
import { ShellActionButton } from "@/components/ShellActionButton";
import { ConversationLoadState } from "@/components/ConversationLoadState";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsSessionArchiving } from "@/hooks/useArchiveSession";
import { useI18n } from "@/i18n";
import { routeForNewChat, type AppSearch } from "@/lib/route";

import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAssistantSettings } from "@/api/assistant";
import { hasAPIAuthentication } from "@/state/apiTransport";
import type { ReactNode } from "react";

type ChatPaneRole = "primary" | "split";
const ChatPaneActive = createContext(true);

// Studio has no chat route. Hold just the last bound session and its split pane
// while hidden, without treating them as the current navigation or read target.
export function RetainedChat({ active, retain, children }: { active: boolean; retain: boolean; children: ReactNode }) {
  const current = retain ? children : null;
  const [previous, setPrevious] = useState(active ? current : null);
  if (active && previous !== current) setPrevious(current);
  return <ChatPaneActive value={active}>{active ? children : previous}</ChatPaneActive>;
}

type ChatPaneProps = {
  token: string;
  toolbarActions?: ReactNode;
  connectionLabel?: string;
  sessionID: string | undefined;
  assistantInitialization?: ReturnType<typeof useAssistantChat>;
  draftActive?: boolean;
  draftWidgetID?: string;
  draftProjectID?: string;
  reserveTopLeftInset?: boolean;
  reserveWorkspaceControl?: boolean;
  workspaceClosingWidth?: number;
  // primary = 主 pane(承担会话自动跳转、rail 触发器让位);
  // split = 分屏 pane(会话失效时自动收屏,header 带关闭钮)
  role: ChatPaneRole;
};


export function ChatPane({
  token,
  toolbarActions,
  connectionLabel,
  sessionID,
  assistantInitialization,
  draftActive = false,
  draftWidgetID,
  draftProjectID,
  reserveTopLeftInset = true,
  reserveWorkspaceControl = false,
  workspaceClosingWidth,
  role,
}: ChatPaneProps) {
  const capabilities = useClientCapabilities();
  const navigate = useNavigate({ from: "/" });
  const { t } = useI18n();
  const isPrimary = role === "primary";
  const active = useContext(ChatPaneActive);
  const assistantMode = isPrimary && Boolean(assistantInitialization);
  const liveSessionID = useAssistantLive(s => active && assistantMode && !s.compact ? s.call?.sessionID : undefined);
  const liveOpen = Boolean(liveSessionID);
  const [livePreviewHost, setLivePreviewHost] = useState<HTMLDivElement | null>(null);
  const assistantProfile = useAssistant(token);
  const assistantSnapshot = assistantProfile.data ?? assistantInitialization?.data;
  const assistant = assistantSnapshot?.assistant;
  const assistantName = assistant?.name || t("assistant.defaultName");
  const assistantGreeting = t("assistant.welcome.title").replace("{name}", () => assistantName);
  const effectiveSessionID = assistantMode ? (assistantInitialization?.data?.assistant?.sessionID ?? sessionID) : sessionID;
  const [editingAssistant, setEditingAssistant] = useState(false);
  useEffect(() => {
    if (!assistantMode) setEditingAssistant(false);
  }, [assistantMode]);

  const sessionArchiving = useIsSessionArchiving(effectiveSessionID);
  const sessionsQuery = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
    enabled: hasAPIAuthentication(token),
  });
  const sessions = sessionsQuery.data?.sessions || [];
  const listedSession = sessions.find((session) => session.id === effectiveSessionID);
  // 侧边栏仅展示普通根会话；子会话深度链接或助手会话需直接按 ID 拉取。
  const unlistedSessionQuery = useQuery({
    queryKey: queryKeys.session(effectiveSessionID || ""),
    queryFn: () => getSession(token, effectiveSessionID!),
    enabled: hasAPIAuthentication(token) && Boolean(effectiveSessionID) && (assistantMode || (sessionsQuery.isSuccess && !listedSession)),
    staleTime: assistantMode ? 10_000 : 0,
    retry: false,
  });
  const unlistedSession = unlistedSessionQuery.data;
  const sessionUnavailable = !assistantMode && (Boolean(unlistedSession?.archivedAt) || (unlistedSessionQuery.error instanceof APIError && unlistedSessionQuery.error.status === 404));
  const selectedSession = assistantMode ? unlistedSession : (listedSession || (sessionUnavailable ? undefined : unlistedSession));
  const showDraft = !assistantMode && isPrimary && !effectiveSessionID;
  const draftScope = showDraft ? JSON.stringify([draftProjectID, draftWidgetID]) : "";
  const [draftPolicy, setDraftPolicy] = useState<{scope: string; mode: ApprovalMode; model?: ApprovalModel}>({scope: draftScope, mode: "auto"});
  if (draftPolicy.scope !== draftScope) setDraftPolicy({scope: draftScope, mode: "auto"});
  const draftApproval = {
    approvalMode: draftPolicy.mode,
    approvalModel: draftPolicy.model,
    onApprovalModeChange: (mode: ApprovalMode) => setDraftPolicy(previous => ({ ...previous, mode })),
    onApprovalModelChange: (model?: ApprovalModel) => setDraftPolicy(previous => ({ ...previous, model })),
  };
  const sessionsPending = sessionsQuery.isPending || sessionArchiving || Boolean(effectiveSessionID && !listedSession && unlistedSessionQuery.isPending);
  const headerProjectID = showDraft ? draftProjectID : selectedSession?.projectID;
  const headerProjectName = useHeaderProject(token, headerProjectID);
  const headerTitle = showDraft
    ? draftWidgetID ? t(isNewWidgetDraftTarget(draftWidgetID) ? "studio.newTitle" : "studio.editDraftTitle") : t("session.create")
    : selectedSession
    ? selectedSession.title || t("session.untitled")
      : t("session.noSelected");
  const headerStyle = reserveWorkspaceControl
    ? { paddingRight: "calc(var(--toolbar-edge-inset) + var(--workspace-control-width) + 0.5rem)" }
    : showDraft
      ? { paddingRight: "var(--workspace-toggle-right)" }
      : undefined;
  const find = useConversationFind(role, selectedSession?.id, active);
  const openProjects = useOpenHeaderProject();

  const renderAssistantEmptyState = useCallback(
    (onChoosePrompt: (prompt: string) => void) => (
      <AssistantWelcome title={assistantGreeting} onChoosePrompt={onChoosePrompt} />
    ),
    [assistantGreeting],
  );
  const assistantComposerOptions = useMemo(
    () => (assistantMode ? { assistantAppearance: assistant?.appearance, assistantConversation: true } : undefined),
    [assistantMode, assistant?.appearance],
  );

  useEffect(() => {
    if (!active || assistantMode) return;
    // 列表可能先于归档响应刷新；此时由归档 mutation 完成路由清理。
    if (!sessionsQuery.isSuccess || sessionArchiving || (effectiveSessionID && !selectedSession && !sessionUnavailable)) {
      return;
    }
    if (!isPrimary) {
      // 分屏会话不存在(被删/失效):收掉分屏,主 pane 不受影响
      if (effectiveSessionID && !selectedSession) {
        void navigate({
          to: "/",
          search: (prev) => {
            const { split: _split, ...rest } = prev as AppSearch;
            return rest;
          },
          replace: true,
        });
      }
      return;
    }
    if (!effectiveSessionID) {
      if (!draftActive) {
        void navigate({
          to: "/",
          search: (prev) => {
            const next = { ...(prev as AppSearch), draft: "1" };
            delete next.session;
            return next;
          },
          replace: true,
        });
      }
      return;
    }
  }, [active, assistantMode, draftActive, effectiveSessionID, isPrimary, navigate, selectedSession, sessionArchiving, sessionUnavailable, sessionsQuery.isSuccess]);

  const assistantError = assistantInitialization?.error || unlistedSessionQuery.error;
  const loadError = assistantMode ? assistantError : (sessionsQuery.error || (sessionUnavailable ? null : unlistedSessionQuery.error));
  const loadPending = assistantMode
    ? Boolean((assistantInitialization?.isPending || (effectiveSessionID && unlistedSessionQuery.isPending)) && !assistantError)
    : (sessionsPending && !loadError);

  return (
    <section
      className="pudding-chat-pane relative flex h-full min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden bg-background"
      data-assistant-page={assistantMode ? "" : undefined}
      data-chat-pane-role={role}
      onFocusCapture={find.activate}
      onPointerDownCapture={find.activate}
    >
      <ChatPaneHeader
        bordered={false}
        primary={isPrimary}
        reserveTopLeftInset={reserveTopLeftInset}
        style={headerStyle}
        title={assistantMode ? (
          <div className="no-drag-region relative z-30 inline-flex h-8 min-w-0 max-w-full items-center gap-1 pl-(--toolbar-icon-inset)">
            <h1 data-assistant-title className="min-w-0 truncate pr-1 text-sm font-medium">{assistantName}</h1>
            {capabilities.configuration && <AppTooltip content={t("assistant.edit")}>
              <ShellActionButton data-assistant-profile-trigger disabled={!assistant} aria-label={t("assistant.edit")} aria-haspopup="dialog"
                onClick={() => setEditingAssistant(true)} className="pudding-toolbar-icon-button" size="icon-sm"><SquarePen /></ShellActionButton>
            </AppTooltip>}
            <AssistantActionsMenu key={effectiveSessionID} token={token} session={selectedSession} assistantSessionID={effectiveSessionID} canDelete={Boolean(assistant)} onSearch={find.open} />
          </div>
        ) : <>
          {selectedSession ? (
            <SessionHeaderTitle session={selectedSession} token={token} onSearch={find.open} />
          ) : showDraft && !headerProjectName ? (connectionLabel ? <span className="truncate text-sm text-muted-foreground">Pudding · {connectionLabel}</span> : null) : (
            <div className="no-drag-region relative z-30 inline-flex h-8 min-w-0 max-w-full items-center gap-1 overflow-visible text-sm font-normal">
              {headerProjectName ? (
                <HeaderProjectLink name={headerProjectName} onClick={openProjects} />
              ) : null}
              {headerTitle && headerProjectName ? (
                <span className="inline-flex h-8 min-w-0 items-center truncate rounded-full border border-transparent px-2 leading-6 -ml-[calc(0.5rem+1px)]">
                  {headerTitle}
                </span>
              ) : null}
            </div>
          )}
        </>}
        actions={<>
          {active && assistantMode && assistant && !loadPending && <AssistantLiveEntry sessionID={effectiveSessionID ?? ""} token={token} appearance={assistant.appearance} />}
          {active && toolbarActions}
          {selectedSession && capabilities.configuration ? <SessionPluginsControl key={selectedSession.id} session={selectedSession} token={token} /> : null}
          {reserveWorkspaceControl && capabilities.configuration && Boolean(selectedSession?.loadedPluginIDs?.length) ? (
            <span
              aria-hidden="true"
              data-workspace-control-divider=""
              className="pointer-events-none absolute top-1/2 left-full ml-(--toolbar-divider-content-gap) h-(--toolbar-divider-height) w-px -translate-y-1/2 bg-(--workspace-border)"
            />
          ) : null}
          {!isPrimary ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <ShellActionButton
                  aria-label={t("pane.closeSplit")}
                  className="pudding-toolbar-icon-button"
                  size="icon-sm"
                  onClick={() =>
                    void navigate({
                      to: "/",
                      search: (prev) => {
                        const { split: _split, ...rest } = prev as AppSearch;
                        return rest;
                      },
                    })
                  }
                >
                  <X />
                </ShellActionButton>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("pane.closeSplit")}</TooltipContent>
            </Tooltip>
          ) : null}
        </>} />
      {liveOpen && <AssistantLivePanel token={token} appearance={assistant?.appearance} previewRef={setLivePreviewHost} />}
      <div inert={liveOpen} className="flex min-h-0 flex-1 flex-col" style={liveOpen ? { opacity: 0 } : undefined}>
        {showDraft ? (
          <DraftConversation
            {...draftApproval}
            key={draftScope}
            token={token}
            projectID={draftProjectID}
            widgetDraft={draftWidgetID}
            onAgentSessionCreated={(id) => navigate({
              to: "/", search: (prev) => ({ session: id, split: (prev as AppSearch).split }), replace: true,
            })}
          />
        ) : selectedSession ? (
          <Conversation
            active={active}
            composerOptions={assistantComposerOptions}
            live={liveOpen ? { previewHost: selectedSession.id === liveSessionID ? livePreviewHost : null } : undefined}
            renderEmptyState={assistantMode ? renderAssistantEmptyState : undefined}
            workspaceClosingWidth={workspaceClosingWidth}
            searchFocusSignal={find.focusSignal}
            searchOpen={find.isOpen}
            searchSlot={role}
            session={selectedSession}
            token={token}
            onSearchOpenChange={find.onOpenChange}
          />
        ) : <ConversationLoadState
          pending={loadPending}
          error={loadError}
          onRetry={assistantMode
            ? () => { void assistantInitialization?.refetch(); if (effectiveSessionID) void unlistedSessionQuery.refetch(); }
            : () => { void sessionsQuery.refetch(); if (effectiveSessionID) void unlistedSessionQuery.refetch(); }}
        >{!assistantMode && sessionUnavailable ? <div data-session-unavailable role="status" className="m-auto grid max-w-sm gap-3 p-6 text-center text-sm text-muted-foreground">
          <p>{t("session.unavailable")}</p>
          <ShellActionButton onClick={() => void navigate({ to: "/", search: prev => routeForNewChat(prev as AppSearch) })}>{t("session.create")}</ShellActionButton>
        </div> : assistantMode && !capabilities.configuration ? (
          <p role="status" className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground">{t("composer.noModel")}</p>
        ) : <DraftConversation
          {...draftApproval}
          key={assistantMode ? "assistant-draft" : (draftWidgetID || "chat")}
          token={token}
          assistantSetup={assistantMode && assistant ? { title: assistantGreeting, appearance: assistant.appearance } : undefined}
          projectID={assistantMode ? undefined : draftProjectID}
          widgetDraft={assistantMode ? undefined : draftWidgetID}
        />}</ConversationLoadState>}
      </div>
      {assistantMode && capabilities.configuration && assistantSnapshot && hasAssistantSettings(assistantSnapshot) ? (
        <AssistantSettingsDialog token={token} snapshot={assistantSnapshot} open={editingAssistant} onOpenChange={setEditingAssistant} />
      ) : null}
    </section>
  );
}
