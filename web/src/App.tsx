import { ConversationLayer } from "@/studio/ConversationLayer";
import { FloatingLayerScope } from "@/components/ui/floating-layer";
import { useConversationReadStore } from "@/state/conversationReadStore";
import { FocusConversationFrame } from "@/components/FocusConversationFrame";
import { StudioPane } from "@/studio/StudioPane";
import { usePageDrafts } from "@/studio/page/drafts";
import { useSheetDrafts } from "@/studio/sheetDrafts";
import { WidgetRuntimeProvider } from "@/studio/WidgetRuntimeProvider";
import { WidgetPermissionPromptDialog } from "@/studio/WidgetPermissionPromptDialog";
import { WidgetNotificationEvents } from "@/studio/WidgetNotificationEvents";
import { WidgetDevelopmentProvider } from "@/studio/WidgetDevelopment";
import { useQueuedInputRevealStore } from "@/state/queuedInputRevealStore";
import { APIError, getSession, getScheduledTaskRun } from "@/api/client";
import { requestTranscriptTurnReveal } from "@/state/transcriptRevealStore";
import { useNavigate } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useGroupRef } from "react-resizable-panels";

import { BrowserRuntimeProvider } from "@/browser/BrowserRuntimeProvider";
import { BrowserFileConfirmationDialog } from "@/browser/BrowserFileConfirmationDialog";
import { WorkspaceFocusControl } from "@/components/WorkspaceFocusControl";
import { FocusModeButton } from "@/components/FocusModeButton";
import { WorkspaceActivityPreviewProvider } from "@/components/WorkspaceActivityPreview";
import { PluginsPane } from "@/components/PluginsPane";
import { AppToaster } from "@/components/AppToaster";
import { SessionAttentionProvider } from "@/components/SessionAttentionProvider";
import { AssistantLiveLifecycle, CompactCall } from "@/components/assistant/AssistantLive";
import { useAssistantLive } from "@/state/assistantLiveStore";
import { ChatPane, RetainedChat } from "@/components/ChatPane";
import { ConversationLoadState } from "@/components/ConversationLoadState";
import { EditorTypographyProvider } from "@/components/EditorTypographyProvider";
import { ProjectCreateDialog } from "@/components/ProjectCreateDialog";
import { OAuthReturnHandler } from "@/components/OAuthReturnHandler";
import { ScheduledTasksPane } from "@/components/ScheduledTasksPane";
import { ProjectsPane } from "@/components/ProjectsPane";
import { SessionRail } from "@/components/SessionRail";
import { SidebarResizeHandle } from "@/components/SidebarResizeHandle";
import { SettingsDialog } from "@/components/SettingsPage";
import { openSettings } from "@/state/settingsDialogStore";
import { useAssistantChat } from "@/hooks/useAssistantChat";
import { useAssistant } from "@/hooks/useAssistant";
import { ShellFrame } from "@/components/ShellFrame";
import { WindowsTitleBar } from "@/components/WindowsTitleBar";
import { ComputerUsePermissionGuide } from "@/components/ComputerUsePermissionGuide";
import { TokenGate } from "@/components/TokenGate";
import { ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { AppTooltipProvider } from "@/components/AppTooltip";
import { hasProjectFileDrafts } from "@/state/projectFileDrafts";
import { WorkspacePane } from "@/components/workspace/WorkspacePane";
import { WorkspaceLayer } from "@/components/workspace/WorkspaceLayer";
import { WorkspaceResizableHandle, syncNativeResizeTargets, useNativeResizeTarget } from "@/components/WorkspaceResizableHandle";
import { useAppSearch } from "@/hooks/useAppSearch";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useVisibleSessionEvents } from "@/hooks/useSessionEvents";
import { useStudioConversationStore } from "@/state/studioConversationStore";
import { useI18n } from "@/i18n";
import {
  layoutStorageKeys,
  resizeTargetMinimumSize,
  splitLayout,
  workspaceLayout,
} from "@/lib/layoutConstants";
import { resolveCenteredLayoutPresentation } from "@/lib/centeredLayout";
import { readPanelLayout, savePanelLayout } from "@/lib/panelLayout";
import { routeForAssistantSession, routeForNewChat, saveLastAppRoute, type AppSearch } from "@/lib/route";
import { cn } from "@/lib/utils";
import { useWidgetMCP } from "@/mcp/widgetTools";
import { clearFilePreviews } from "@/state/filePreviewStore";
import {
  finishRailAnimation,
  getRailCollapsedPreference,
  setRailResponsiveCollapsed,
  useRailCollapsed,
  useRailAnimating,
  useRailWidth,
  useSidebarWidthProps,
} from "@/state/railStore";
import { useStudioTabsStore } from "@/state/studioTabsStore";
import { useToken } from "@/state/tokenStore";
import {
  minimumChatPaneWidth,
  setWorkspaceOpen,
  setWorkspacePresentation,
  useActiveWorkspaceSessionID,
  useWorkspacePresentation,
} from "@/state/workspaceStore";

const workspaceMinimumWidth = workspaceLayout.minWorkspacePx;
const workspaceTransitionDurationMs = 220;
type WorkspaceTransitionPhase = "idle" | "opening" | "closing";
const centeredLayoutConstraints = (railWidth: number) => ({
  dockedMinimumWidth: workspaceLayout.drawerBreakpointPx,
  railChatMinimumWidth: workspaceLayout.minChatPx + railWidth,
  thirdColumnMinimumWidth: Math.min(
    minimumChatPaneWidth,
    workspaceMinimumWidth,
  ),
});

function readSavedSplitLayout() {
  return readPanelLayout(layoutStorageKeys.splitRatio, splitLayout.fallback, {
    minPercent: splitLayout.minPercent,
    maxPercent: splitLayout.maxPercent,
  });
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function lockAgentConsoleResizeCursor(cursor: string) {
  const root = document.documentElement;
  const property = "--agent-console-resize-cursor";
  const previousValue = root.style.getPropertyValue(property);
  const previousPriority = root.style.getPropertyPriority(property);
  root.style.setProperty(property, cursor);
  root.dataset.agentConsoleResizing = "true";
  return () => {
    if (previousValue) {
      root.style.setProperty(property, previousValue, previousPriority);
    } else {
      root.style.removeProperty(property);
    }
    delete root.dataset.agentConsoleResizing;
  };
}

function readDockSplitRatio() {
  const saved = Number.parseFloat(
    localStorage.getItem(layoutStorageKeys.agentConsoleDockSplitRatio) || "",
  );
  return Number.isFinite(saved)
    ? clamp(saved, 0, 1)
    : workspaceLayout.defaultLeftGroupRatio;
}

function dockSplitRatioBounds({
  layoutWidth,
  railWidth,
  railCollapsed,
  minimumChatWidth = minimumChatPaneWidth,
  minimumWorkspaceWidth = workspaceMinimumWidth,
}: {
  layoutWidth: number;
  railWidth: number;
  railCollapsed: boolean;
  minimumChatWidth?: number;
  minimumWorkspaceWidth?: number;
}) {
  return {
    maximum: (layoutWidth - minimumWorkspaceWidth) / layoutWidth,
    minimum: ((railCollapsed ? 0 : railWidth) + minimumChatWidth) / layoutWidth,
  };
}

export function App({ toolbarActions, connectionLabel }: { toolbarActions?: ReactNode; connectionLabel?: string } = {}) {
  const capabilities = useClientCapabilities();
  const localToken = useToken();
  const token = capabilities.nativeActions ? localToken : "";
  const navigate = useNavigate();
  useEffect(() => {
    // Unsaved buffers outlive their tabs, including unresolved conflicts.
    const protectDrafts = (event: BeforeUnloadEvent) => {
      if (hasProjectFileDrafts() || Object.values(usePageDrafts.getState().drafts).some(Boolean) || Object.values(useSheetDrafts.getState().drafts).some(Boolean)) event.preventDefault();
    };
    window.addEventListener("beforeunload", protectDrafts);
    return () => window.removeEventListener("beforeunload", protectDrafts);
  }, []);
  useEffect(() => window.puddingElectronDesktop?.onScheduledTaskOpen?.(target => {
    void getScheduledTaskRun(token, target.sessionID, target.runID).then(async run => {
      try {
        await getSession(token, run.sessionID);
      } catch (error) {
        if (!(error instanceof APIError) || error.status !== 404) throw error;
        await navigate({to: "/", search: {view: "tasks", task: run.taskID}});
        return;
      }
      if (run.queuedInputID) useQueuedInputRevealStore.getState().request(run.sessionID, run.queuedInputID);
      else if (run.turnID) requestTranscriptTurnReveal(run.sessionID, run.turnID, "user");
      await navigate({to: "/", search: {session: run.sessionID}});
    }).catch(() => void navigate({to: "/", search: {view: "tasks"}}));
  }), [token, navigate]);
  useEffect(() => window.puddingElectronDesktop?.onSessionOpen?.(target => {
    if (target?.sessionID) {
      void navigate({to: "/", search: {session: target.sessionID}});
    }
  }), [navigate]);
  const routeSearch = useAppSearch();
  const assistantProfile = useAssistant(token);
  const assistantSessionID = assistantProfile.data?.assistant?.sessionID;
  const search = routeForAssistantSession(routeSearch, assistantSessionID);
  useEffect(() => {
    if (search === routeSearch) return;
    void navigate({ to: "/", replace: true,
      search: previous => routeForAssistantSession(previous as AppSearch, assistantSessionID),
    });
  }, [navigate, search, routeSearch, assistantSessionID]);
  // A cold session-ID link must not mount a regular composer before we know
  // whether it belongs to the fixed assistant. Reuse the shared profile query.
  const resolvingSessionRoute = !routeSearch.view
    && Boolean(routeSearch.session || routeSearch.split) && !assistantProfile.data;
  const {
    session: routeSessionID,
    draft,
    widgetDraft,
    project: draftProjectID,
    split: splitSessionID,
    view,
    task: selectedTaskID,
    item:selectedStudioItemID,revision:selectedStudioRevision,
    widgetLibrary, studioLibrary,
    plugin: selectedPluginID,
    catalogPlugin: selectedCatalogPluginID,
  } = search;
  const { t } = useI18n();
  // 兼容旧的 ?view=settings 路由或外部深链：打开居中设置弹窗并清理路由参数。
  useEffect(() => {
    if (!capabilities.configuration || routeSearch.view !== "settings") return;
    openSettings(routeSearch.section);
    void navigate({
      to: "/",
      replace: true,
      search: (previous) => {
        const next = { ...(previous as AppSearch) };
        delete next.view;
        delete next.section;
        return next;
      },
    });
  }, [capabilities.configuration, navigate, routeSearch.section, routeSearch.view]);
  const pluginsActive = capabilities.plugins && view === "plugins";
  const projectsActive = capabilities.projects && view === "projects";
  const tasksActive = capabilities.tasks && view === "tasks";
  const studioActive = capabilities.studio && view === "studio";
  const assistantActive = view === "assistant";
  const assistantChat = useAssistantChat(token, assistantActive);
  const selectedSessionID = assistantActive ? (assistantChat.data?.assistant?.sessionID ?? assistantSessionID) : routeSessionID;
  const standaloneViewActive = pluginsActive || projectsActive || tasksActive || studioActive;
  const showSplit = capabilities.workspace && !standaloneViewActive && Boolean(splitSessionID && splitSessionID !== selectedSessionID);
  const workspaceSessionID = useActiveWorkspaceSessionID(
    standaloneViewActive ? undefined : selectedSessionID,
    showSplit ? splitSessionID : undefined,
  );
  const workspacePresentation = useWorkspacePresentation(workspaceSessionID);
  const workspaceOpen = workspacePresentation !== "hidden";
  const focused = capabilities.workspace && workspacePresentation === "focused" && !standaloneViewActive;
  // The active toolbar owns the call controls. A separate row would displace the Mac title bar.
  const showCompactCall = useAssistantLive(s => !!s.call && (!assistantActive || s.compact || focused));
  const compactCall = showCompactCall ? <CompactCall token={token} appearance={assistantProfile.data?.assistant?.appearance} /> : null;
  const railCollapsed = useRailCollapsed();
  const railAnimating = useRailAnimating();
  const railWidth = useRailWidth();
  const studioTabsOpen = useStudioTabsStore((state) => state.tabs.length > 0);
  const [studioInitialized, setStudioInitialized] = useState(studioActive || studioTabsOpen);
  useEffect(() => {
    if (studioActive || studioTabsOpen) setStudioInitialized(true);
  }, [studioActive, studioTabsOpen]);
  const [projectCreateDirectories, setProjectCreateDirectories] = useState<string[] | null>(null);
  const [workspaceTarget, setWorkspaceTarget] = useState<HTMLDivElement | null>(null);
  const [layoutNode, setLayoutNode] = useState<HTMLDivElement | null>(null);
  const [dockResizeHandle, setDockResizeHandle] = useState<HTMLDivElement | null>(null);
  const [centeredLayout, setCenteredLayout] = useState(() =>
    resolveCenteredLayoutPresentation({
      focused: false,
      constraints: centeredLayoutConstraints(railWidth),
      layoutWidth: 0,
      leftGroupRatio: workspaceLayout.defaultLeftGroupRatio,
      workspaceDockRequested: false,
    }),
  );
  const [consoleInteracting, setConsoleInteracting] = useState(false);
  const [dockSplitRatio, setDockSplitRatio] = useState(readDockSplitRatio);
  const splitGroupRef = useGroupRef();
  const agentConsoleRef = useRef<HTMLDivElement | null>(null);
  const dockSplitRatioRef = useRef(dockSplitRatio);
  const dockResizeCleanupRef = useRef<(() => void) | null>(null);
  const centeredLayoutRef = useRef(centeredLayout);
  const previewTokenRef = useRef(token);

  const draftActive = !standaloneViewActive && !assistantActive && draft === "1" && !selectedSessionID;
  const canUseWorkspace = capabilities.workspace && !standaloneViewActive && Boolean(selectedSessionID);
  const workspaceRequestedOpen = canUseWorkspace && workspaceOpen;
  const [workspacePresent, setWorkspacePresent] = useState(workspaceRequestedOpen);
  const [workspaceTransition, setWorkspaceTransition] = useState<WorkspaceTransitionPhase>("idle");
  const previousWorkspace = useRef({ sessionID: workspaceSessionID, open: workspaceRequestedOpen, focused });
  // Navigation adopts the target session before any child measures its layout.
  // Retained presentation/animation state belongs only to the previous session.
  const workspaceSessionChanged = previousWorkspace.current.sessionID !== workspaceSessionID;
  const closingLastFocusedTab = !workspaceSessionChanged && previousWorkspace.current.focused && !workspaceRequestedOpen;
  const instantWorkspaceLayout = workspaceSessionChanged || focused || closingLastFocusedTab;
  // 首次提交隐藏产物时就启用留白过渡，避免父 effect 测量先将留白直接归零。
  const renderedWorkspaceTransition = instantWorkspaceLayout
    ? "idle"
    : workspaceRequestedOpen && !previousWorkspace.current.open
      ? "opening"
      : workspaceTransition;
  // 关闭专注下的最后一个标签时，外框立即归零。内容在 layout effect 中收起，
  // 避免移回浮动对话和隐藏新标签页同时触发 Electron 布局崩溃。
  const workspaceContentPresented = canUseWorkspace && (workspaceSessionChanged ? workspaceRequestedOpen : workspacePresent);
  const effectiveWorkspaceOpen = workspaceContentPresented && !closingLastFocusedTab;
  const workspaceVisible = effectiveWorkspaceOpen && renderedWorkspaceTransition !== "closing";
  const workspaceDockRequested = effectiveWorkspaceOpen;
  const sidebarWidthProps = useSidebarWidthProps(railWidth);
  const updateCenteredLayout = useCallback(
    (
      layoutWidth: number,
      nextWorkspaceDockRequested: boolean,
      {
        splitRatio = dockSplitRatio,
        animateRail = false,
      }: { splitRatio?: number; animateRail?: boolean } = {},
    ) => {
      const expandedBounds = dockSplitRatioBounds({
        layoutWidth,
        railWidth,
        minimumChatWidth: minimumChatPaneWidth,
        minimumWorkspaceWidth: workspaceMinimumWidth,
        railCollapsed: false,
      });
      const feasibleExpandedRatio = clamp(
        splitRatio,
        expandedBounds.minimum,
        expandedBounds.maximum,
      );
      const next = resolveCenteredLayoutPresentation({
        focused,
        constraints: centeredLayoutConstraints(railWidth),
        layoutWidth,
        leftGroupRatio: feasibleExpandedRatio,
        workspaceDockRequested: nextWorkspaceDockRequested,
        workspaceClosing: nextWorkspaceDockRequested && !workspaceRequestedOpen,
      });
      const current = centeredLayoutRef.current;
      if (
        current.railResponsiveCollapsed === next.railResponsiveCollapsed &&
        current.workspaceOverlay === next.workspaceOverlay
      ) {
        return current;
      }
      centeredLayoutRef.current = next;
      setRailResponsiveCollapsed(next.railResponsiveCollapsed, animateRail);
      setCenteredLayout(next);
      return next;
    },
    [dockSplitRatio, focused, railWidth, workspaceRequestedOpen],
  );
  const finishWorkspaceTransition = useCallback(() => {
    if (workspaceTransition === "idle") {
      return;
    }
    setWorkspaceTransition("idle");
    if (workspaceTransition === "closing") {
      updateCenteredLayout(layoutNode?.clientWidth || 0, false);
      setWorkspacePresent(false);
    }
  }, [layoutNode, updateCenteredLayout, workspaceTransition]);
  useLayoutEffect(() => {
    const previous = previousWorkspace.current;
    previousWorkspace.current = { sessionID: workspaceSessionID, open: workspaceRequestedOpen, focused };
    if (instantWorkspaceLayout) {
      finishRailAnimation();
      updateCenteredLayout(layoutNode?.clientWidth || 0, workspaceRequestedOpen);
      setWorkspaceTransition("idle");
      setWorkspacePresent(workspaceRequestedOpen);
      return;
    }
    if (previous.open === workspaceRequestedOpen) {
      return;
    }
    if (workspaceRequestedOpen) {
      // 先提交最终响应式形态，再让工作区入场，避免 rail 收起与分栏宽度
      // 在相邻两帧分别生效，造成工作区横向越界后回弹。
      updateCenteredLayout(layoutNode?.clientWidth || 0, true);
      setWorkspacePresent(true);
      setWorkspaceTransition("opening");
    } else {
      // 工作区在场直到滑出；侧栏此刻就按收起后的形态求解，与工作区同时、同速滑回，
      // 不在结束时才出现。
      updateCenteredLayout(layoutNode?.clientWidth || 0, true, { animateRail: true });
      setWorkspaceTransition("closing");
    }
  }, [
    focused,
    instantWorkspaceLayout,
    layoutNode,
    updateCenteredLayout,
    workspaceRequestedOpen,
    workspaceSessionID,
  ]);
  // workspaceOpen 只表达用户意图。停靠/抽屉以及 rail 的响应式展示由
  // 两个共享 Chat 的组合区域统一求解，不写回用户偏好。
  const workspaceOverlay =
    workspaceDockRequested && !focused && centeredLayout.workspaceOverlay;
  const workspaceDocked =
    workspaceDockRequested && !workspaceOverlay;
  useNativeResizeTarget(
    dockResizeHandle,
    workspaceDocked && !focused && workspaceVisible && !standaloneViewActive,
  );

  function openProjectDraft(projectID: string) {
    void navigate({
      to: "/",
      search: (prev) => routeForNewChat(prev as AppSearch, projectID),
    });
  }

  const openProjectCreate = useCallback((rootDirs: string[] = []) => {
    setProjectCreateDirectories(rootDirs);
  }, []);
  const studioConversationSessions = useStudioConversationStore((state) => state.sessions);
  const chatSessionIDs = useMemo(() => {
    if (standaloneViewActive) return [];
    return [selectedSessionID, showSplit ? splitSessionID : undefined].filter((id): id is string => Boolean(id));
  }, [standaloneViewActive, selectedSessionID, showSplit, splitSessionID]);
  const activeSessionIDs = useMemo(
    () => [...new Set([...Object.values(studioConversationSessions), ...chatSessionIDs])],
    [studioConversationSessions, chatSessionIDs],
  );
  const expandedConversationSessions = useConversationReadStore(state => state.sessions);
  const canReadChat = !focused && !(workspaceOverlay && workspaceVisible);
  const readSessionIDs = useMemo(() => [...new Set([
    ...Object.values(expandedConversationSessions),
    ...(canReadChat ? chatSessionIDs : []),
  ])], [expandedConversationSessions, canReadChat, chatSessionIDs]);

  useEffect(
    () => () => {
      setRailResponsiveCollapsed(false);
    },
    [],
  );

  useEffect(() => {
    saveLastAppRoute({
      session: selectedSessionID,
      draft,
      widgetDraft,
      project: draftProjectID,
      split: splitSessionID,
      view,
      task: selectedTaskID,
      item:selectedStudioItemID,revision:selectedStudioRevision,
      widgetLibrary, studioLibrary,
      plugin: selectedPluginID,
      catalogPlugin: selectedCatalogPluginID,
    });
  }, [draft, widgetDraft, widgetLibrary, studioLibrary, draftProjectID, selectedSessionID, splitSessionID, view, selectedTaskID, selectedStudioItemID, selectedStudioRevision, selectedPluginID, selectedCatalogPluginID]);

  // SSE 是 session-scoped,不是 pane-scoped。visible sessions 在 App 层统一去重订阅。
  useVisibleSessionEvents(activeSessionIDs, token);

  useEffect(() => {
    if (previewTokenRef.current && previewTokenRef.current !== token) {
      clearFilePreviews();
    }
    previewTokenRef.current = token;
  }, [token]);

  useLayoutEffect(() => {
    if (!layoutNode) {
      return;
    }
    let previousWidth = layoutNode.clientWidth;
    let resizeSettledTimer = 0;
    const updatePresentation = () => {
      const nextWidth = layoutNode.clientWidth;
      if (nextWidth !== previousWidth) {
        document.documentElement.dataset.shellResizing = "true";
        window.clearTimeout(resizeSettledTimer);
        resizeSettledTimer = window.setTimeout(() => {
          delete document.documentElement.dataset.shellResizing;
        }, 80);
        previousWidth = nextWidth;
        // Resizing disables CSS transitions, so their transitionend may never
        // arrive. Release the destination-width lock before measuring this size.
        if (workspaceTransition !== "idle") {
          finishWorkspaceTransition();
          return;
        }
      }
      updateCenteredLayout(nextWidth, workspaceDockRequested);
    };
    updatePresentation();
    const observer = new ResizeObserver(updatePresentation);
    observer.observe(layoutNode);
    window.addEventListener("resize", updatePresentation, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updatePresentation);
      window.clearTimeout(resizeSettledTimer);
      delete document.documentElement.dataset.shellResizing;
    };
  }, [layoutNode, updateCenteredLayout, workspaceDockRequested, workspaceTransition, finishWorkspaceTransition]);

  useEffect(() => {
    dockSplitRatioRef.current = dockSplitRatio;
  }, [dockSplitRatio]);

  useLayoutEffect(() => {
    if (consoleInteracting) return;
    // 等最终比例写入 DOM 再撤掉拖动宽度。提前测量会短暂恢复旧宽度，
    // 使浏览器把贴底位置夹回较短的内容。拖回原比例时也要清理。
    if (agentConsoleRef.current?.style.removeProperty("--agent-console-live-width")) {
      syncNativeResizeTargets();
    }
  }, [consoleInteracting, dockSplitRatio]);

  useEffect(
    () => () => {
      dockResizeCleanupRef.current?.();
    },
    [],
  );


  const conversationLoadPending = resolvingSessionRoute && assistantProfile.isPending;

  useLayoutEffect(() => {
    const group = splitGroupRef.current;
    if (!group || focused || standaloneViewActive) {
      return;
    }
    if (!showSplit) {
      group.setLayout(splitLayout.closed);
      return;
    }
    // 面板重新注册前仍有单屏的高度限制，立即恢复会被夹回 100% / 0%。
    const layout = readSavedSplitLayout();
    const frame = window.requestAnimationFrame(() => group.setLayout(layout));
    return () => window.cancelAnimationFrame(frame);
  }, [showSplit, focused, standaloneViewActive, conversationLoadPending, splitGroupRef]);

  if (!hasAPIAuthentication(token)) {
    return <TokenGate />;
  }

  const commitDockSplitRatio = (next: number) => {
    const layoutWidth = layoutNode?.clientWidth || 0;
    let normalized = clamp(next, 0, 1);
    if (layoutWidth > 0 && workspaceDocked) {
      const presentation = updateCenteredLayout(
        layoutWidth,
        workspaceDockRequested,
        { splitRatio: normalized },
      );
      const bounds = dockSplitRatioBounds({
        layoutWidth,
        railWidth,
        minimumChatWidth: minimumChatPaneWidth,
        minimumWorkspaceWidth: workspaceMinimumWidth,
        railCollapsed:
          getRailCollapsedPreference() ||
          presentation.railResponsiveCollapsed,
      });
      normalized = clamp(normalized, bounds.minimum, bounds.maximum);
      updateCenteredLayout(layoutWidth, workspaceDockRequested, { splitRatio: normalized });
    }
    dockSplitRatioRef.current = normalized;
    setDockSplitRatio(normalized);
    localStorage.setItem(
      layoutStorageKeys.agentConsoleDockSplitRatio,
      String(normalized),
    );
  };

  const moveDockDivider = (delta: number) => {
    const layoutWidth = layoutNode?.clientWidth || 0;
    if (layoutWidth <= 0) {
      return;
    }
    const ratio = dockSplitRatioRef.current;
    commitDockSplitRatio(ratio + delta / layoutWidth);
  };

  const startDockResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      event.button !== 0 ||
      !layoutNode ||
      !agentConsoleRef.current ||
      !workspaceDocked
    ) {
      return;
    }
    event.preventDefault();
    finishWorkspaceTransition();
    const pointerID = event.pointerId;
    const resizeHandle = event.currentTarget;
    resizeHandle.focus();
    const agentConsoleNode = agentConsoleRef.current;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    const resizeShield = document.createElement("div");
    resizeShield.className = "pudding-agent-console-resize-shield no-drag-region";
    resizeShield.setAttribute("aria-hidden", "true");
    resizeShield.style.cursor = "ew-resize";

    dockResizeCleanupRef.current?.();
    try {
      resizeHandle.setPointerCapture(pointerID);
    } catch {
      // The full-screen shield below still keeps host-side pointer events alive.
    }
    document.body.appendChild(resizeShield);
    const restoreResizeCursor = lockAgentConsoleResizeCursor("ew-resize");
    setConsoleInteracting(true);
    document.body.style.cursor = "ew-resize";
    document.body.style.userSelect = "none";

    const startX = event.clientX;
    const initialSplitRatio = dockSplitRatioRef.current;
    let liveSplitRatio = initialSplitRatio;
    let resizeFrame = 0;
    let pendingClientX: number | undefined;
    let cleaned = false;
    const update = (clientX: number) => {
      const layoutRect = layoutNode.getBoundingClientRect();
      const layoutWidth = layoutRect.width;
      if (layoutWidth <= 0) {
        return;
      }
      const deltaRatio = (clientX - startX) / layoutWidth;
      const rawRatio = initialSplitRatio + deltaRatio;
      const presentation = updateCenteredLayout(
        layoutWidth,
        workspaceDockRequested,
        { splitRatio: rawRatio },
      );
      const liveRailCollapsed =
        getRailCollapsedPreference() ||
        presentation.railResponsiveCollapsed;
      const bounds = dockSplitRatioBounds({
        layoutWidth,
        railWidth,
        minimumChatWidth: minimumChatPaneWidth,
        minimumWorkspaceWidth: workspaceMinimumWidth,
        railCollapsed: liveRailCollapsed,
      });
      liveSplitRatio = clamp(rawRatio, bounds.minimum, bounds.maximum);
      dockSplitRatioRef.current = liveSplitRatio;
      const liveRailWidth = liveRailCollapsed
        ? 0
        : railWidth;
      const leftGroupWidth = layoutWidth * liveSplitRatio;
      const chatWidth = leftGroupWidth - liveRailWidth;
      agentConsoleNode.style.setProperty("--agent-console-live-width", `${chatWidth}px`);
      syncNativeResizeTargets();
    };
    const scheduleUpdate = (clientX: number) => {
      pendingClientX = clientX;
      if (resizeFrame) {
        return;
      }
      resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = 0;
        if (pendingClientX !== undefined) {
          update(pendingClientX);
          pendingClientX = undefined;
        }
      });
    };
    const cleanup = () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      window.cancelAnimationFrame(resizeFrame);
      resizeShield.remove();
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      if (resizeHandle.hasPointerCapture(pointerID)) {
        resizeHandle.releasePointerCapture(pointerID);
      }
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      restoreResizeCursor();
      setConsoleInteracting(false);
      dockResizeCleanupRef.current = null;
    };
    const finish = () => {
      if (pendingClientX !== undefined) {
        update(pendingClientX);
        pendingClientX = undefined;
      }
      cleanup();
      commitDockSplitRatio(liveSplitRatio);
    };
    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId === pointerID) {
        moveEvent.preventDefault();
        scheduleUpdate(moveEvent.clientX);
      }
    };
    const handlePointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerID) {
        return;
      }
      window.cancelAnimationFrame(resizeFrame);
      resizeFrame = 0;
      pendingClientX = undefined;
      update(upEvent.clientX);
      finish();
    };
    const handlePointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId === pointerID) {
        finish();
      }
    };
    const handleWindowBlur = () => finish();

    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    dockResizeCleanupRef.current = cleanup;
  };

  const docked = workspaceDocked;
  const renderedDockSplitRatio = consoleInteracting
    ? dockSplitRatioRef.current
    : dockSplitRatio;
  const renderedChatRatio = renderedDockSplitRatio;
  const renderedChatPercent = `${renderedChatRatio * 100}%`;
  // 分隔线位于布局宽度的 ratio 处：对话列宽 = ratio × 舞台宽 − (1 − ratio) × 侧栏宽。侧栏宽用
  // --shell-sidebar-width，侧栏开合过渡的每一帧里分隔线都不动。
  const railShare = 1 - renderedDockSplitRatio;
  const preferredDockWidth = `calc(${renderedChatPercent} - ${railShare} * var(--shell-sidebar-width))`;
  const renderedChatContainerWidth = `${renderedChatRatio * 100}cqw`;
  const preferredDockContainerWidth = `calc(${renderedChatContainerWidth} - ${railShare} * var(--shell-sidebar-width))`;
  const minimumWorkspaceWidth = workspaceMinimumWidth;
  const dockedConsoleWidth = `clamp(${minimumChatPaneWidth}px, ${preferredDockWidth}, calc(100% - min(${minimumWorkspaceWidth}px, 50%)))`;
  const dockedWorkspaceWidth = `max(0px, calc(100cqw - clamp(${minimumChatPaneWidth}px, ${preferredDockContainerWidth}, calc(100cqw - min(${minimumWorkspaceWidth}px, 50cqw))) - 1px))`;
  const workspaceSurfaceStyle = {
    order: 2,
    // 窄屏抽屉在侧栏收起时要给红绿灯让位，别让系统窗口按钮压在抽屉上
    // (--shell-traffic-inset 在浏览器和全屏下为 0,不影响其他形态)。
    width: workspaceOverlay
      ? railCollapsed
        ? `min(calc(100% - var(--shell-traffic-inset)), ${workspaceLayout.drawerWidthPx}px)`
        : `min(100%, ${workspaceLayout.drawerWidthPx}px)`
      : undefined,
  } as CSSProperties;
  const chatOccupiesStageTopRight = !docked || renderedWorkspaceTransition === "closing";
  const reserveWorkspaceControl = canUseWorkspace;
  // Returning wide cards use the final conversation width, including the
  // destination sidebar, instead of switching at intermediate animation widths.
  const targetLayout = resolveCenteredLayoutPresentation({
    focused: false,
    constraints: centeredLayoutConstraints(railWidth),
    layoutWidth: layoutNode?.clientWidth || 0,
    leftGroupRatio: renderedDockSplitRatio,
    workspaceDockRequested: workspaceRequestedOpen,
  });
  const targetRailWidth = getRailCollapsedPreference() || targetLayout.railResponsiveCollapsed
    ? 0 : railWidth;
  const targetStageWidth = (layoutNode?.clientWidth || 0) - targetRailWidth;
  const workspaceClosingWidth = effectiveWorkspaceOpen && !workspaceRequestedOpen && layoutNode
    ? targetStageWidth
    : undefined;

  const splitMinSize = `${Math.min(50, splitLayout.minPanePx / (layoutNode?.clientHeight || splitLayout.minPanePx * 2) * 100)}%`;

  const chatArea = (
    <main
      className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-background"
    >
      <ConversationLoadState pending={conversationLoadPending}
        error={resolvingSessionRoute ? assistantProfile.error : null} onRetry={() => void assistantProfile.refetch()}>
      <ResizablePanelGroup
        className="min-h-0 flex-1"
        defaultLayout={showSplit ? readSavedSplitLayout() : splitLayout.closed}
        groupRef={splitGroupRef}
        id="split-workspace"
        orientation="vertical"
        resizeTargetMinimumSize={resizeTargetMinimumSize}
        onLayoutChanged={(layout) => {
          if (!showSplit) {
            if (!focused && typeof layout.split === "number" && layout.split > 0) {
              splitGroupRef.current?.setLayout(splitLayout.closed);
            }
            return;
          }
          if (!focused && typeof layout.split === "number" && layout.split > 0) {
            savePanelLayout(layoutStorageKeys.splitRatio, layout);
          }
        }}
      >
        <ResizablePanel
          id="primary"
          data-focus-hidden={focused && workspaceSessionID !== selectedSessionID || undefined}
          className="min-h-0"
          defaultSize={showSplit ? undefined : "100%"}
          minSize={showSplit ? splitMinSize : "100%"}
        >
          <ChatPane
            assistantInitialization={assistantActive ? assistantChat : undefined}
            draftActive={assistantActive ? false : draftActive}
            draftWidgetID={!assistantActive && capabilities.widgetRuntime && draftActive ? widgetDraft : undefined}
            toolbarActions={<>{!focused && compactCall}{toolbarActions}</>}
            connectionLabel={connectionLabel}
            draftProjectID={!assistantActive && draftActive ? draftProjectID : undefined}
            reserveTopLeftInset
            reserveWorkspaceControl={chatOccupiesStageTopRight && reserveWorkspaceControl}
            role="primary"
            sessionID={selectedSessionID}
            token={token}
            workspaceClosingWidth={workspaceClosingWidth}
          />
        </ResizablePanel>
        <WorkspaceResizableHandle
          aria-label={t("layout.resizeHint")}
          className={showSplit ? undefined : "hidden"}
          disabled={!showSplit}
          disableDoubleClick
          onDoubleClick={() => splitGroupRef.current?.setLayout(splitLayout.fallback)}
        />
        <ResizablePanel
          id="split"
          data-focus-hidden={focused && workspaceSessionID !== splitSessionID || undefined}
          className={showSplit ? "min-h-0" : "hidden min-h-0"}
          collapsedSize="0%"
          collapsible
          defaultSize={showSplit ? undefined : "0%"}
          maxSize={showSplit ? undefined : "0%"}
          minSize={showSplit ? splitMinSize : "0%"}
        >
          {showSplit ? <ChatPane token={token} sessionID={splitSessionID} role="split" workspaceClosingWidth={workspaceClosingWidth} /> : null}
        </ResizablePanel>
      </ResizablePanelGroup>
      </ConversationLoadState>
    </main>
  );

  const workspaceToolbarActions = canUseWorkspace ? (
    <div className="no-drag-region pointer-events-auto absolute top-0 right-(--workspace-toggle-right) z-[60] flex h-(--toolbar-h) items-center">
      <WorkspaceFocusControl sessionID={workspaceSessionID} />
    </div>
  ) : null;

  const standalonePane = tasksActive ? <ScheduledTasksPane token={token} toolbarActions={compactCall} /> : pluginsActive
    ? <PluginsPane token={token} toolbarActions={compactCall} />
    : projectsActive
      ? (
          <ProjectsPane
            token={token}
            toolbarActions={compactCall}
            onCreateProject={openProjectCreate}
            onOpenProjectDraft={openProjectDraft}
          />
        )
      : null;

  const workspaceSurface = (
    <div
      key="workspace"
      ref={setWorkspaceTarget}
      data-focused={focused || undefined}
      aria-hidden={!workspaceVisible}
      className={cn(
        "pudding-workspace-stage h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-background",
        !effectiveWorkspaceOpen && "invisible pointer-events-none !w-0 !flex-none opacity-0",
        workspaceOverlay &&
          "absolute inset-y-0 right-0 z-50 flex-none border-l border-[var(--workspace-border)] shadow-[-8px_0_24px_-16px_rgb(0_0_0/0.28)]",
      )}
      data-presentation={workspaceOverlay ? "overlay" : docked ? "docked" : "inline"}
      data-transition={renderedWorkspaceTransition}
      inert={!workspaceVisible}
      style={workspaceSurfaceStyle}
      onAnimationEnd={(event) => {
        if (event.currentTarget === event.target && workspaceOverlay) {
          finishWorkspaceTransition();
        }
      }}
    >
    </div>
  );
  const agentConsole = (
    <div
      ref={agentConsoleRef}
      key="agent-console"
      hidden={studioActive}
      data-workspace-transition={renderedWorkspaceTransition}
      className={cn(
        "pudding-agent-console min-h-0 min-w-0",
        docked && renderedWorkspaceTransition !== "idle" && "pudding-workspace-width-transition",
        "overflow-hidden",
      )}
      style={{
        flexShrink: 0,
        height: "100%",
        order: 0,
        position: focused ? "absolute" : "relative",
        ...(focused ? { inset: "var(--toolbar-h) 0 0", height: "auto", pointerEvents: "none" } as CSSProperties : {}),
        // While closing, a returning rail slides in with the same duration and easing,
        // so a fixed destination width keeps both edges of the conversation moving
        // steadily instead of tracking the shrinking stage.
        width: focused ? "100%" : docked
            ? (workspaceVisible ? `var(--agent-console-live-width, ${dockedConsoleWidth})` : workspaceClosingWidth)
            : "100%",
      }}
      onTransitionEnd={(event) => {
        if (
          event.currentTarget === event.target &&
          event.propertyName === "width" &&
          docked
        ) {
          finishWorkspaceTransition();
        }
      }}
    >
      <ConversationLayer active={!standaloneViewActive} floating={focused} className={focused ? "" : "pudding-agent-console"}
        transition={renderedWorkspaceTransition}>
        <FocusConversationFrame token={token} enabled={focused} activeSessionID={workspaceSessionID}
          otherSessionID={showSplit ? workspaceSessionID === selectedSessionID ? splitSessionID : selectedSessionID : undefined}>
          <RetainedChat active={!studioActive} retain={!!selectedSessionID}>{chatArea}</RetainedChat>
        </FocusConversationFrame>
      </ConversationLayer>
    </div>
  );
  const sessionStage = (
    <>
      {/* 保留同一父节点，切换专注布局时不重建对话和输入区。 */}
      <div className="contents">
        {agentConsole}
      </div>
      {workspaceOverlay ? (
        <button
          aria-label={t("workspace.close")}
          className="pudding-workspace-backdrop no-drag-region absolute inset-0 z-40 bg-overlay"
          data-transition={renderedWorkspaceTransition}
          tabIndex={-1}
          type="button"
          onClick={() => setWorkspaceOpen(workspaceSessionID, false)}
        />
      ) : null}
      {docked && !focused ? (
        <div
          ref={setDockResizeHandle}
          key="dock-resize-handle"
          aria-label={t("layout.resizeHint")}
          aria-orientation="vertical"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={Math.round(renderedDockSplitRatio * 100)}
          data-separator={consoleInteracting ? "active" : undefined}
          className={cn(
            // Match the sidebar grip: center below the toolbar, not in the full column.
            "pudding-shell-divider group no-drag-region relative z-50 order-1 flex h-full w-px shrink-0 cursor-ew-resize touch-none items-center justify-center pt-(--toolbar-h) outline-none transition-opacity duration-[var(--workspace-transition-duration)] before:absolute before:top-(--toolbar-h) before:bottom-0 before:left-1/2 before:w-px before:-translate-x-1/2 focus-visible:before:bg-muted-foreground/80 after:absolute after:top-[calc(var(--toolbar-h)/2)] after:left-1/2 after:h-(--toolbar-divider-height) after:w-px after:-translate-x-1/2 after:-translate-y-1/2 after:bg-(--shell-divider)",
            !workspaceVisible && "pointer-events-none opacity-0",
          )}
          role="separator"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            moveDockDivider(event.key === "ArrowRight" ? 20 : -20);
          }}
          onPointerDown={startDockResize}
        >
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-1/2 z-20 w-3 -translate-x-1/2 cursor-ew-resize touch-none"
          />
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none relative z-10 h-8 w-[3px] shrink-0 rounded-full bg-muted-foreground/70 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100",
              consoleInteracting && "opacity-100",
            )}
          />
        </div>
      ) : null}
    </>
  );
  // Keep Studio's shared conversation after first use, even with no open content
  // tabs. Route changes only hide it; closing a content tab still releases that item.
  const studioPane = capabilities.studio && (studioActive || studioTabsOpen || studioInitialized)
    ? <StudioPane active={studioActive} token={token} toolbarActions={studioActive ? compactCall : null} />
    : null;

  return (
    <FloatingLayerScope scopeKey={JSON.stringify([view, selectedSessionID, splitSessionID, selectedStudioItemID, selectedStudioRevision])}>
    <AppTooltipProvider delayDuration={150} skipDelayDuration={300}>
      <ApplicationServices token={token}>
            <SessionAttentionProvider token={token} activeSessionIDs={activeSessionIDs} readSessionIDs={readSessionIDs}>
            <WorkspaceActivityPreviewProvider sessionID={workspaceSessionID}>
            <div data-app-shell className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
              {capabilities.nativeActions ? <WindowsTitleBar /> : null}
              {capabilities.nativeActions && <AssistantLiveLifecycle />}
              <div className="relative flex min-h-0 flex-1 overflow-hidden">
              <div
                ref={setLayoutNode}
                className="isolate relative flex h-full min-w-0 flex-1 bg-background"
                {...sidebarWidthProps}
              >
                <div
                  aria-hidden="true"
                  data-shell-content-drag
                  className="drag-region absolute inset-x-0 top-0 z-20 h-(--toolbar-h)"
                />
                <SessionRail
                  activeSessionIDs={activeSessionIDs}
                  readSessionIDs={readSessionIDs}
                  draftActive={draftActive}
                  selectedSessionID={standaloneViewActive ? undefined : selectedSessionID}
                  token={token}
                  onCreateProject={openProjectCreate}
                />
                {!railCollapsed && !railAnimating && workspaceTransition === "idle" ? (
                  <SidebarResizeHandle
                    width={railWidth}
                    layoutNode={layoutNode}
                    dockedLeftGroupRatio={workspaceDockRequested && workspaceRequestedOpen && !focused ? dockSplitRatio : undefined}
                  />
                ) : null}
                <div
                  data-workspace-presentation={
                    !effectiveWorkspaceOpen
                      ? "hidden"
                      : workspaceOverlay
                        ? "overlay"
                        : "docked"
                  }
                  className={cn(
                    // overflow-clip:抽屉入场时内部 scrollIntoView 会滚动所有可滚动祖先,
                    // 用 overflow-hidden 的话会话会被横向推走再弹回。
                    "pudding-session-stage relative flex h-full min-w-0 flex-1 overflow-clip bg-background",
                  )}
                  style={{
                    "--workspace-inline-content-width": focused ? "100%" : dockedWorkspaceWidth,
                    "--workspace-transition-duration": `${workspaceTransitionDurationMs}ms`,
                  } as CSSProperties}
                >
                  {standalonePane}
                  {studioPane}
                  {!standaloneViewActive || studioActive ? sessionStage : null}
                  {capabilities.workspace ? <>
                    {workspaceSurface}
                    <WorkspaceLayer target={workspaceTarget}>
                      <FloatingLayerScope active={workspaceRequestedOpen}>
                      <WorkspacePane token={token}
                        toolbarActions={workspaceRequestedOpen && <>
                          {focused && compactCall}
                          <FocusModeButton showLabel={focused} focused={focused}
                            onClick={() => setWorkspacePresentation(workspaceSessionID, focused ? "standard" : "focused")} />
                        </>}
                        activeSessionID={workspaceSessionID}
                        sessionID={selectedSessionID}
                        secondarySessionID={!studioActive && showSplit ? splitSessionID : undefined}
                        presented={workspaceContentPresented}
                        reserveWorkspaceControl={!focused && reserveWorkspaceControl}
                        onRevealConversation={workspaceOverlay ? () => setWorkspaceOpen(workspaceSessionID, false) : undefined}
                      />
                      </FloatingLayerScope>
                    </WorkspaceLayer>
                  </> : null}
                </div>
                {workspaceToolbarActions}
                {/* 主区域顶部分隔线位于右侧内容区之上，不跨过左侧边栏，不拦截指针。 */}
                {capabilities.nativeActions ? <ShellFrame /> : null}
              </div>
              </div>
            </div>
            {capabilities.configuration && projectCreateDirectories !== null ? <ProjectCreateDialog
              open
              initialRootDirs={projectCreateDirectories}
              token={token}
              onCreated={openProjectDraft}
              onOpenChange={(open) => { if (!open) setProjectCreateDirectories(null); }}
            /> : null}
            {capabilities.configuration ? <SettingsDialog token={token} /> : null}
            <AppToaster />
            </WorkspaceActivityPreviewProvider>
            </SessionAttentionProvider>
      </ApplicationServices>
    </AppTooltipProvider>
    </FloatingLayerScope>
  );
}

// Native runtime providers are mounted only by the desktop entry. The shared
// layout and conversation tree remain identical across entry points.
function ApplicationServices({ token, children }: { token: string; children: ReactNode }) {
  const capabilities = useClientCapabilities();
  return capabilities.nativeActions ? <DesktopServices token={token}>{children}</DesktopServices> : children;
}

function DesktopServices({ token, children }: { token: string; children: ReactNode }) {
  useWidgetMCP(token);
  return <WidgetDevelopmentProvider token={token}><EditorTypographyProvider token={token}>
    <BrowserRuntimeProvider token={token}>
      <WidgetRuntimeProvider key={token} token={token}>
        <OAuthReturnHandler token={token} />
        {children}
        <ComputerUsePermissionGuide />
        <BrowserFileConfirmationDialog />
        <WidgetPermissionPromptDialog />
        <WidgetNotificationEvents token={token} />
      </WidgetRuntimeProvider>
    </BrowserRuntimeProvider>
  </EditorTypographyProvider></WidgetDevelopmentProvider>;
}
