import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  getAudioBindings,
  getTurn,
  listProjects,
  listSessions,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { PrimarySpaceSwitch, SidebarUtilityFooter, useActivityNavigation } from "@/components/ActivityRail";
import { StudioSidebar } from "@/studio/StudioPane";
import { RailPanel } from "@/components/session-rail/RailPanel";
import { backgroundEventSessionIDs, scheduledTaskCompletionChanges, type ObservedScheduledRun } from "@/components/session-rail/activity";
import { SessionSearchDialog, type SessionSearchSelection } from "@/components/SessionSearchDialog";
import { SidebarToggle } from "@/components/SidebarToggle";
import { SessionRailDrawer } from "@/components/SessionRailDrawer";
import { AppHistoryControls } from "@/components/AppHistoryControls";
import { isWindowsShell } from "@/state/shell";
import { useArchiveSession } from "@/hooks/useArchiveSession";
import { useAssistant, useAssistantSession } from "@/hooks/useAssistant";
import { useWindowActive } from "@/hooks/useWindowActive";
import { nextSessionPinnedOrder, useSessionMetadata } from "@/hooks/useSessionMetadata";
import { reconcileBackgroundSessionTurn, useBackgroundSessionEvents } from "@/hooks/useSessionEvents";
import { onDesktopMenuCommand } from "@/lib/desktopBridge";
import { useScheduledTasks } from "@/lib/scheduledTasks";
import { routeForNewChat, type AppSearch } from "@/lib/route";
import { openSettings } from "@/state/settingsDialogStore";
import { useSessionPlacement } from "@/hooks/useSessionPlacement";
import { isTurnPhaseActive, useOverlayStore } from "@/state/overlayStore";
import {
  setRailDrawerOpen,
  useRailAnimating,
  useRailCollapsed,
  useRailDrawerOpen,
  useRailResponsiveCollapsed,
} from "@/state/railStore";
import { useAppSearch } from "@/hooks/useAppSearch";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication, usesCookieAuthentication } from "@/state/apiTransport";
import { requestTranscriptTurnReveal } from "@/state/transcriptRevealStore";

// 侧栏:展开 = 主区域左侧整栏;收起 = 只留左上角开关。窗口过窄被响应式收起时,
// 开关从左侧打开覆盖层,内容与整栏完全复用。
export const SessionRail = memo(function SessionRail({
  token,
  selectedSessionID,
  activeSessionIDs = [],
  readSessionIDs = activeSessionIDs,
  draftActive,
  onCreateProject,
}: {
  token: string;
  selectedSessionID: string | undefined;
  activeSessionIDs?: string[];
  readSessionIDs?: string[];
  draftActive: boolean;
  onCreateProject: () => void;
}) {
  const queryClient = useQueryClient();
  const capabilities = useClientCapabilities();
  const assistantQuery = useAssistant(token);
  const assistantSessionQuery = useAssistantSession(token);
  const windowActive = useWindowActive();
  const cookieAuthentication = usesCookieAuthentication();
  const navigate = useNavigate({ from: "/" });
  const { project: draftProjectID, view } = useAppSearch();
  const { open: openActivityView } = useActivityNavigation();
  const clearSessionCompletion = useOverlayStore((state) => state.clearSessionCompletion);
  const markSessionCompleted = useOverlayStore((state) => state.markSessionCompleted);
  const completedSessions = useOverlayStore((state) => state.completedSessions);
  const runningTurns = useOverlayStore((state) => state.runningTurns);
  const turnPhases = useOverlayStore((state) => state.turnPhases);
  const collapsed = useRailCollapsed();
  const responsiveCollapsed = useRailResponsiveCollapsed();
  const drawerOpen = useRailDrawerOpen();
  const animating = useRailAnimating();
  const [searchOpen, setSearchOpen] = useState(false);

  // 覆盖层只服务当前页面:切换会话、新对话或切换入口后收起。
  useEffect(() => {
    setRailDrawerOpen(false);
  }, [selectedSessionID, draftActive, draftProjectID, view]);

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      // 覆盖层内的菜单先消费 Escape(会标记 defaultPrevented)。
      if (event.key === "Escape" && !event.defaultPrevented) {
        setRailDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen]);

  useEffect(
    () => capabilities.nativeActions ?
      onDesktopMenuCommand((command) => {
        if (command === "new-session") {
          if (document.activeElement?.dispatchEvent(new Event("pudding:new-file", { bubbles: true, cancelable: true })) === false) return;
          openNewSession();
          return;
        }
        if (command === "search-sessions") {
          openSessionSearch();
          return;
        }
        if (command === "settings") {
          openSettings();
        }
      }) : undefined,
    [capabilities.nativeActions],
  );

  const sessionsQuery = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
    enabled: hasAPIAuthentication(token),
    refetchInterval: cookieAuthentication ? 10_000 : false,
  });
  const scheduledTasksQuery = useScheduledTasks(token);
  const observedScheduledRuns = useRef<Map<string, ObservedScheduledRun> | null>(null);
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects(),
    queryFn: () => listProjects(token),
    enabled: hasAPIAuthentication(token),
  });
  const sessions = sessionsQuery.data?.sessions || [];
  // The fixed assistant stays outside the ordinary list, but shares activity
  // tracking and its canonical session query with the main conversation.
  const activitySessions = assistantSessionQuery.data ? [...sessions, assistantSessionQuery.data] : sessions;
  const projects = projectsQuery.data?.projects || [];
  useEffect(() => {
    if (!draftActive || !draftProjectID || !projectsQuery.isSuccess) {
      return;
    }
    if (projects.some((project) => project.id === draftProjectID)) {
      return;
    }
    void navigate({
      to: "/",
      search: (previous) => {
        const next = { ...(previous as AppSearch) };
        delete next.project;
        return next;
      },
      replace: true,
    });
  }, [draftActive, draftProjectID, navigate, projects, projectsQuery.isSuccess]);
  const audioBindingsSessionID = selectedSessionID || sessions[0]?.id;
  const audioBindingsQuery = useQuery({
    queryKey: queryKeys.audioBindings(),
    queryFn: () => getAudioBindings(token, audioBindingsSessionID || ""),
    enabled: capabilities.voice && Boolean(hasAPIAuthentication(token) && audioBindingsSessionID),
  });
  const activeSessionIDSet = new Set<string>(
    [selectedSessionID, ...activeSessionIDs].filter((sessionID): sessionID is string => Boolean(sessionID)),
  );
  const activeSessionIDsKey = Array.from(activeSessionIDSet).sort().join("\n");
  const readSessionIDSet = new Set(windowActive ? readSessionIDs : []);
  const readSessionIDsKey = Array.from(readSessionIDSet).sort().join("\n");
  useEffect(() => {
    const tasks = scheduledTasksQuery.data?.tasks;
    if (!tasks) return;
    // Runs are canonical; this ref only remembers which snapshot the rail has
    // already observed. A short run can finish without ever entering sessions.
    const changes = scheduledTaskCompletionChanges(tasks, observedScheduledRuns.current, readSessionIDSet);
    observedScheduledRuns.current = changes.runs;
    for (const sessionID of changes.startedSessionIDs) clearSessionCompletion(sessionID);
    for (const sessionID of changes.completedSessionIDs) markSessionCompleted(sessionID);
    for (const run of changes.settledRuns) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.session(run.sessionID), exact: true });
      const state = useOverlayStore.getState();
      const tracked = state.runningTurns[run.sessionID] || state.turnPhases[run.sessionID]?.turnID;
      if (run.turnID && tracked === run.turnID && isTurnPhaseActive(state.turnPhases[run.sessionID])) {
        void getTurn(token, run.sessionID, run.turnID).then(turn => {
          // The snapshot already marked completion above. A slow response must
          // not light it again after the user has opened the conversation.
          reconcileBackgroundSessionTurn(queryClient, turn, { markCompletion: false });
        }).catch(error => console.warn("failed to reconcile scheduled turn", error));
      }
    }
  }, [scheduledTasksQuery.data?.tasks, readSessionIDsKey, clearSessionCompletion, markSessionCompleted, queryClient, token]);
  useLayoutEffect(() => {
    for (const sessionID of readSessionIDSet) {
      if (completedSessions[sessionID]) {
        clearSessionCompletion(sessionID);
      }
    }
  }, [readSessionIDsKey, clearSessionCompletion, completedSessions]);
  const audioInputOwner = audioBindingsQuery.data?.bindings.inputOwner;
  const backgroundSessionIDs = backgroundEventSessionIDs(activitySessions, activeSessionIDSet, runningTurns, turnPhases, audioInputOwner, !cookieAuthentication, assistantQuery.data?.assistant?.sessionID);
  useBackgroundSessionEvents(backgroundSessionIDs, token);
  useEffect(() => {
    if (!cookieAuthentication) return;
    let disposed = false;
    const state = useOverlayStore.getState();
    for (const session of activitySessions) {
      if (session.running || activeSessionIDSet.has(session.id)) continue;
      const phase = state.turnPhases[session.id];
      const turnID = state.runningTurns[session.id] || (isTurnPhaseActive(phase) ? phase?.turnID : undefined);
      if (!turnID) continue;
      void getTurn(token, session.id, turnID).then(turn => {
        if (!disposed) reconcileBackgroundSessionTurn(queryClient, turn);
      }).catch(error => console.warn("failed to reconcile background turn", error));
    }
    return () => { disposed = true; };
  }, [cookieAuthentication, sessionsQuery.dataUpdatedAt, assistantSessionQuery.dataUpdatedAt, activeSessionIDsKey, queryClient, token]);

  const metadataMutation = useSessionMetadata(token);

  function changePinned(id: string, pinned: boolean, pinnedOrder?: number): Promise<void> {
    if (!capabilities.sessionManagement) return Promise.resolve();
    return metadataMutation.mutateAsync({
      id,
      pinned,
      pinnedOrder: pinned ? pinnedOrder ?? nextSessionPinnedOrder(sessions, id) : 0,
    }).then(
      () => undefined,
      () => undefined,
    );
  }

  const archiveMutation = useArchiveSession(token);

  const sessionPlacementMutation = useSessionPlacement(token);

  function openSessionSearch() {
    setSearchOpen(true);
  }

  function openNewSession() {
    void navigate({
      to: "/",
      search: (prev) => routeForNewChat(prev as AppSearch),
    });
  }

  function openProjectDraft(projectID: string) {
    void navigate({
      to: "/",
      search: (prev) => routeForNewChat(prev as AppSearch, projectID),
    });
  }

  function openProjectCreate() {
    if (!capabilities.configuration || !capabilities.nativeActions) return;
    onCreateProject();
  }

  function selectSession(id: string) {
    void navigate({
      to: "/",
      search: (prev) => {
        const search = prev as AppSearch;
        // 点中已在分屏里的会话:与主 pane 交换,两个都保持可见
        if (search.split === id && search.session) {
          const next = { ...search, session: id, split: search.session };
          delete next.draft;
          delete next.widgetDraft;
          delete next.view;
          return next;
        }
        const next = { ...search, session: id };
        delete next.draft;
        delete next.widgetDraft;
        delete next.view;
        delete next.project;
        return next;
      },
    });
  }

  function selectSearchResult(selection: SessionSearchSelection) {
    if (selection.turnID) {
      requestTranscriptTurnReveal(selection.sessionID, selection.turnID, selection.messageRole);
    }
    selectSession(selection.sessionID);
  }

  function renderPanel() {
    return (
      <RailPanel
        assistant={assistantQuery.data?.assistant ?? undefined}
        assistantSession={assistantSessionQuery.data}
        assistantActive={view === "assistant"}
        onOpenAssistant={() => void navigate({ to: "/", search: { view: "assistant" } })}
        pluginsActive={view === "plugins"}
        onOpenPlugins={() => openActivityView("plugins")}
        tasksActive={view === "tasks"}
        onOpenTasks={() => openActivityView("tasks")}
        projectsActive={view === "projects"}
        onOpenProjects={() => openActivityView("projects")}
        draftActive={draftActive}
        archivePending={archiveMutation.isPending}
        draftProjectID={draftProjectID}
        isError={sessionsQuery.isError && !sessionsQuery.data}
        isLoading={sessionsQuery.isLoading}
        projects={projects}
        selectedSessionID={selectedSessionID}
        sessions={sessions}
        scheduledTasks={scheduledTasksQuery.data?.tasks || []}
        token={token}
        onCreate={openNewSession}
        onSearch={openSessionSearch}
        onCreateProject={openProjectCreate}
        onArchive={(id) => { if (capabilities.sessionManagement) archiveMutation.mutate(id); }}
        onCreateProjectSession={openProjectDraft}
        onRename={async (id, title) => {
          if (!capabilities.sessionManagement) return;
          await metadataMutation.mutateAsync({ id, title });
        }}
        onOpenSplit={(id) => {
          if (!capabilities.sessionManagement) return;
          // 当前主 pane 的会话不重复开分屏
          void navigate({
            to: "/",
            search: (prev) => {
              const search = prev as AppSearch;
              if (search.session === id) {
                return search;
              }
              const next = { ...search, split: id };
              delete next.view;
              return next;
            },
          });
        }}
        onPinChange={changePinned}
        onPlacementChange={(id, projectID) => capabilities.sessionManagement ?
          sessionPlacementMutation
            .mutateAsync({ id, projectID, pinned: false, pinnedOrder: 0 })
            .then(() => undefined) : Promise.resolve()
        }
        onProjectChange={(id, projectID) => capabilities.sessionManagement ?
          sessionPlacementMutation.mutateAsync({ id, projectID }).then(() => undefined) : Promise.resolve()
        }
        onRefetch={() => {
          void sessionsQuery.refetch();
          void projectsQuery.refetch();
        }}
        onSelect={selectSession}
      />
    );
  }

  // 侧栏仅保留两套：Studio 与默认对话列表；定时任务、插件、项目留在对话侧栏，设置以居中弹窗呈现。
  const showSpaceSwitch = capabilities.studio;
  const panel = view === "studio" && capabilities.studio ? <StudioSidebar token={token} />
    : renderPanel();
  const searchDialog = (
    <SessionSearchDialog
      open={searchOpen}
      projects={projects}
      sessions={sessions}
      token={token}
      onOpenChange={setSearchOpen}
      onSelect={selectSearchResult}
    />
  );
  // 侧栏收起且抽屉未打开时，左上角仅浮动显示侧栏开关与前进/后退。
  const collapsedRailButton = isWindowsShell() ? null : (
    <div
      className="pudding-rail-toggle no-drag-region absolute top-0 left-(--rail-toggle-left) z-40 flex items-center gap-(--rail-controls-gap)"
      style={{
        height: "var(--toolbar-h)",
        marginLeft: "var(--shell-traffic-inset)",
      }}
    >
      <SidebarToggle tabIndex={-1} />
      <AppHistoryControls />
    </div>
  );
  // 侧栏完整列（展开态与抽屉态完全共用）：macOS 顶行仅放侧栏开关与前进/后退，底色与右边框从顶到底完整贯穿。
  const sidebarBody = (
    <div data-session-rail className="pudding-session-rail-surface relative flex min-h-0 flex-1 flex-col gap-(--rail-content-align-gap) border-r bg-(--shell-sidebar-background)">
      {!isWindowsShell() ? (
        <div className="pudding-sidebar-toolbar flex h-(--toolbar-h) shrink-0 items-center">
          <div
            className="pudding-rail-toggle flex min-w-0 flex-1 items-center justify-between pr-2"
            style={{
              marginLeft: "calc(var(--shell-traffic-inset) + var(--rail-toggle-left))",
            }}
          >
            <div className="no-drag-region relative z-30 flex items-center">
              <SidebarToggle tabIndex={-1} />
            </div>
            <div className="no-drag-region relative z-30 flex items-center gap-(--rail-controls-gap)">
              <AppHistoryControls />
            </div>
          </div>
        </div>
      ) : null}
      {showSpaceSwitch ? (
        <div className="flex h-11 shrink-0 items-center px-2 pt-2 pb-1">
          <PrimarySpaceSwitch />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {panel}
      </div>
      <SidebarUtilityFooter />
    </div>
  );

  // 侧栏展开时直接挂载，收起时立即卸载。
  const inlineSidebar = (
    <aside
      className="relative h-full shrink-0 overflow-hidden text-sidebar-foreground"
      inert={collapsed}
      style={{ width: "var(--shell-sidebar-width)" }}
    >
      <div
        className="absolute inset-y-0 right-0 flex flex-col"
        style={{ width: "var(--shell-sidebar-expanded-width)" }}
      >
        {sidebarBody}
      </div>
    </aside>
  );

  if (collapsed && !(animating && !responsiveCollapsed)) {
    return (
      <>
        {drawerOpen ? (
          <SessionRailDrawer>{sidebarBody}</SessionRailDrawer>
        ) : (
          collapsedRailButton
        )}
        {searchDialog}
      </>
    );
  }
  return (
    <>
      {inlineSidebar}
      {searchDialog}
    </>
  );
});
