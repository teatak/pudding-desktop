import { useAppSearch } from "@/hooks/useAppSearch";
import { FloatingLayerScope } from "@/components/ui/floating-layer";
import { closeWidgetPages } from "@/studio/widgetPageClient";
import { closeWidgetPreview } from "@/studio/previewRuntime";
import { onDesktopMenuCommand, openExternalURL } from "@/lib/desktopBridge";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { Conversation } from "@/components/Conversation";
import { ScheduledTaskDetail } from "@/components/ScheduledTasksPane";
import { useChildSessions } from "@/hooks/useChildSessions";
import { useAssistant } from "@/hooks/useAssistant";
import { useAssistantTasks } from "@/hooks/useAssistantTasks";
import { useScheduledTasks } from "@/lib/scheduledTasks";
import { useSessionEvents } from "@/hooks/useSessionEvents";
import { ChildProjectNavigation } from "@/components/project/ChildProjectNavigation";
import { refreshLatestTurns } from "@/components/transcript/useTranscriptTurns";
import { useLibrary } from "./useLibrary";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Clock3, FolderClosed, LayoutGrid, Plus, Search, ShieldCheck } from "@/components/icons";
import { ComputerAppGrantsDialog } from "@/components/session-rail/ComputerAppGrantsDialog";
import { Button } from "@/components/ui/button";
import { BrowserTabIcon } from "@/browser/BrowserTabIcon";
import { browserTabFaviconURL, browserTabTitle, browserURLIsBlank } from "@/browser/helpers";
import type { ElectronBrowserSurfaceTab } from "@/browser/useElectronRequiredBrowserTabs";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { toast } from "@/lib/notifications";

import {
  listStudioMounts,
  getSession,
  openStudioItem,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useRetainBrowserRuntimeTabs } from "@/browser/BrowserRuntimeProvider";
import { StudioItemDetail } from "@/studio/StudioPane";
import { invalidateStudioItems } from "@/studio/client";
import { StudioItemIcon, titleForStudioMount } from "@/components/studio/StudioItemIcon";
import { filePreviewTitle } from "@/components/workspace/FilePreviewSurface";
import { Spinner } from "@/components/Spinner";
import { ProjectBrowserSurface } from "@/components/project/ProjectBrowserSurface";
import type { StudioMount, Session } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { turnFileChangeFullPath, turnFileChangeLabel, turnFileDiffChanges } from "@/lib/turnFileChanges";
import { getSessionAvatarMeta } from "@/lib/sessionAvatar";
import { consumeStudioReveal, useVisibleStudioReveal } from "@/state/studioRevealStore";
import {
  closeFilePreview,
  consumeFilePreviewReveal,
  useFilePreviews,
  useFilePreviewReveal,
} from "@/state/filePreviewStore";
import { useVisibleProjectFileReveal } from "@/state/projectRevealStore";
import {
  browserWorkspaceTabKey,
  studioWorkspaceTabKey,
  scheduledTaskWorkspaceTabKey,
  fileWorkspaceTabKey,
  closeWorkspaceTab,
  closeWorkspaceTabs,
  reconcileWorkspaceTabs,
  replaceWorkspaceStartTab,
  mergeWorkspaceTabOrder,
  useWorkspaceSessionUI,
  resolveStudioTabs,
  updateWorkspaceSessionUI,
  openWorkspaceView,
  openWorkspaceTab,
  setWorkspaceActiveTab,
  setWorkspaceOpen,
  useWorkspaceOpen,
  workspaceTabResourceID,
  type WorkspaceTabKey,
} from "@/state/workspaceStore";
import {
  clearVisibleUIContext,
  setVisibleUIContext,
  type UIContextPart,
} from "@/state/uiContextStore";
import { BrowserWorkspaceSurface } from "./BrowserWorkspaceSurface";
import { WorkspaceContentTabs, type WorkspaceContentTab } from "./WorkspaceContentTabs";
import { WorkspaceLibrary } from "./WorkspaceLibrary";
import { AppTooltip } from "@/components/AppTooltip";
import { useWorkspaceBrowserSurface } from "./useWorkspaceBrowserSurface";

function isBrowserStartTab(tab: ElectronBrowserSurfaceTab) {
  return browserURLIsBlank(tab.url) && !tab.loading && !tab.loadError;
}

type WorkspacePaneProps = {
  token: string;
  toolbarActions?: ReactNode;
  activeSessionID?: string;
  presented: boolean;
  sessionID?: string;
  secondarySessionID?: string;
  reserveWorkspaceControl?: boolean;
  onRevealConversation?: () => void;
};

type RetainedWidget = {
  sessionID: string;
  mountID: string;
  itemID: string;
  revision: string;
};

export const WorkspacePane = memo(function WorkspacePane({
  token,
  toolbarActions,
  activeSessionID,
  presented,
  sessionID,
  secondarySessionID,
  reserveWorkspaceControl = false,
  onRevealConversation,
}: WorkspacePaneProps): ReactElement {
  const { locale, t } = useI18n();
  const capabilities = useClientCapabilities();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useAppSearch();
  const actorSessionIDRef = useRef("");
  const librarySearchRef = useRef<HTMLInputElement>(null);
  const [widgetPreviews,setWidgetPreviews]=useState<Record<string,string>>({});
  const [retainedWidgets, setRetainedWidgets] = useState<RetainedWidget[]>([]);
  const [projectUIContext, setProjectUIContext] = useState<UIContextPart>();
  const [validatedProjectReveal, setValidatedProjectReveal] = useState<{ serial: number; sessionID: string }>();
  const projectFileReveal = useVisibleProjectFileReveal(sessionID, secondarySessionID);
  const studioReveal = useVisibleStudioReveal(sessionID, secondarySessionID);
  const filePreviewReveal = useFilePreviewReveal(sessionID, secondarySessionID);
  const actorSessionID = activeSessionID || sessionID || secondarySessionID || actorSessionIDRef.current;
  useEffect(() => {
    if (actorSessionID) {
      actorSessionIDRef.current = actorSessionID;
    }
  }, [actorSessionID]);
  const primaryFilePreviews = useFilePreviews(sessionID);
  const secondaryFilePreviews = useFilePreviews(secondarySessionID);
  const sessionFilePreviews = actorSessionID === secondarySessionID ? secondaryFilePreviews : primaryFilePreviews;
  const workspaceUI = useWorkspaceSessionUI(actorSessionID);
  const projectTabOrder = workspaceUI.project.tabOrder;
  const filePreviews = useMemo(() => {
    const byKey = new Map(sessionFilePreviews.map((preview) => [fileWorkspaceTabKey(preview.id), preview]));
    return mergeWorkspaceTabOrder(projectTabOrder, [...byKey.keys()]).map((key) => byKey.get(key)!);
  }, [sessionFilePreviews, projectTabOrder]);
  const enabled = hasAPIAuthentication(token) && Boolean(actorSessionID);
  const activeTab = workspaceUI.activeTab;
  const sessionQuery = useQuery({
    enabled,
    queryKey: queryKeys.session(actorSessionID),
    queryFn: () => getSession(token, actorSessionID),
    staleTime: 10_000,
  });
  const hasProject = sessionQuery.data && Boolean(sessionQuery.data.projectID);
  const childrenQuery = useChildSessions(token, actorSessionID, presented, Boolean(sessionQuery.data?.running));
  const children = childrenQuery.data?.children || [];
  const assistant = useAssistant(token);
  const assistantConversation = actorSessionID === assistant.data?.assistant?.sessionID;
  const assistantTasks = useAssistantTasks(token, actorSessionID, presented && assistantConversation);
  const scheduledTasksQuery = useScheduledTasks(token);
  const scheduledTasks = useMemo(() => (scheduledTasksQuery.data?.tasks || []).filter(
    (task) => task.sessionID === actorSessionID && task.state !== "deleted",
  ), [scheduledTasksQuery.data?.tasks, actorSessionID]);
  const activeChildID = workspaceTabResourceID(activeTab, "child");
  const activeTaskID = workspaceTabResourceID(activeTab, "task");
  const activeTask = scheduledTasks.find((task) => task.id === activeTaskID);
  const openTaskSession = (targetSessionID: string) => {
    if (targetSessionID === actorSessionID && onRevealConversation) {
      onRevealConversation();
    } else if (targetSessionID !== search.session && targetSessionID !== search.split) {
      void navigate({ to: "/", search: { session: targetSessionID } });
    }
  };
  const [childSearchOpen, setChildSearchOpen] = useState(false);
  const [appGrantsSessionID, setAppGrantsSessionID] = useState<string | null>(null);
  const [childSearchFocus, setChildSearchFocus] = useState(0);

  const activeApp = activeTab.startsWith("browser:") ? "browser" : activeTab.startsWith("studio:") ? "artifacts" : activeTab;
  const projectActiveTab = workspaceUI.project.activeTab;

  const projectRevealReady = !projectFileReveal || (
    validatedProjectReveal?.serial === projectFileReveal.serial
    && validatedProjectReveal.sessionID === projectFileReveal.sessionID
  );
  useEffect(() => {
    if (!actorSessionID || projectFileReveal?.sessionID !== actorSessionID) {
      return;
    }
    let cancelled = false;
    void Promise.all([
      sessionQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: queryKeys.projectBrowserRoots(actorSessionID) }),
    ]).then(([result]) => {
      if (cancelled) {
        return;
      }
      if (result.isSuccess) {
        setValidatedProjectReveal({ serial: projectFileReveal.serial, sessionID: actorSessionID });
      } else {
        toast.warning(t("project.browserLoadFailed"));
      }
    }).catch(() => {
      if (!cancelled) {
        toast.warning(t("project.browserLoadFailed"));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [actorSessionID, projectFileReveal?.serial, queryClient, sessionQuery.refetch]);

  const itemsQuery = useQuery({
    enabled,
    queryKey: queryKeys.studioMounts(actorSessionID),
    queryFn: () => listStudioMounts(token, actorSessionID),
    staleTime: Infinity,
  });

  const items = useMemo(() => itemsQuery.data?.items ?? [], [itemsQuery.data?.items]);
  const studioTabs = useMemo(() => resolveStudioTabs(workspaceUI, items), [workspaceUI, items]);
  const openMounts = useMemo(() => items.filter((item) => !studioTabs.closedStudioTabs?.[studioWorkspaceTabKey(item.id)]), [items, studioTabs]);
  const openedItemIDs = useMemo(() => new Set(openMounts.map(mount => mount.itemID)), [openMounts]);
  const {
    browserTabsQuery,
    activeBrowserTab,
    activeBrowserTabID,
    activeBrowserSelection,
    browserActive,
    browserTabsReady,
    browserTabsResolved,
    browserTabs,
    browserSurfacePending,
    browserSurfaceError,
    retryBrowserTabs,
    closeBrowserTabs,
    openTabFromStart,
    reopenBrowserTab,
    closingBrowserTabIDs,
    createNewBrowserTab,
    creatingBrowserTab,
    openBrowserLink,
  } = useWorkspaceBrowserSurface({
    enabled: enabled && capabilities.embeddedBrowser,
    sessionID: actorSessionID,
    token,
  });
  useRetainBrowserRuntimeTabs(actorSessionID, browserTabs, browserTabsReady, capabilities.embeddedBrowser);
  const childWorkspaceOpen = useWorkspaceOpen(activeChildID);
  useEffect(() => {
    if (!presented || childWorkspaceOpen || !capabilities.embeddedBrowser) return;
    return onDesktopMenuCommand(command => {
      if (command === "reopen-browser-tab") reopenBrowserTab();
    });
  }, [presented, childWorkspaceOpen, capabilities.embeddedBrowser, reopenBrowserTab]);
  const browserSurfaceTabs = browserTabsReady ? browserTabs : [];
  const activeBlank = activeBrowserTab && activeTab === browserWorkspaceTabKey(activeBrowserTab.id)
    && isBrowserStartTab(activeBrowserTab) ? activeBrowserTab : undefined;
  const blankTabs = browserTabsReady ? browserTabs.filter(isBrowserStartTab) : activeBlank ? [activeBlank] : [];
  const blankTab = blankTabs[0];
  const startActive = presented && (activeApp === "library" || Boolean(activeBlank));
  const hasStartTab = workspaceUI.tabOrder.includes("library");
  // Back can return a browser tab to its own start page while another one still has a search draft.
  const startPages = hasStartTab ? [undefined, ...blankTabs] : blankTabs;
  // Only a fresh guest can replace the initial start tab. A page reached via
  // Back has its own history and must coexist with the original search draft.
  const freshBlankID = blankTabs.find(tab => !tab.canGoBack && !tab.canGoForward)?.id;
  useLayoutEffect(() => {
    if (hasStartTab && freshBlankID && browserTabsResolved) replaceWorkspaceStartTab(actorSessionID, "library", browserWorkspaceTabKey(freshBlankID));
  }, [actorSessionID, hasStartTab, freshBlankID, browserTabsResolved]);
  const libraryQuery = useLibrary(token, actorSessionID, enabled && startActive);
  const focusStartFor = useRef("");
  const focusStartSearch = () => {
    librarySearchRef.current?.focus();
    librarySearchRef.current?.select();
  };
  const openStartPage = (focus: boolean) => {
    if (startActive) {
      if (focus) focusStartSearch();
      return;
    }
    focusStartFor.current = focus ? actorSessionID : "";
    if (hasStartTab || !capabilities.embeddedBrowser) openWorkspaceView(actorSessionID, "library");
    else if (blankTab) openWorkspaceTab(actorSessionID, browserWorkspaceTabKey(blankTab.id));
    else createNewBrowserTab();
  };
  useLayoutEffect(() => {
    if (startActive && focusStartFor.current === actorSessionID) focusStartSearch();
    if (startActive || !presented || !creatingBrowserTab) focusStartFor.current = "";
  }, [actorSessionID, startActive, presented, creatingBrowserTab]);
  const availableWorkspaceTabs = useMemo<WorkspaceTabKey[]>(() => [
    ...filePreviews.map((preview) => fileWorkspaceTabKey(preview.id)),
    ...items.map((item) => studioWorkspaceTabKey(item.id)),
    ...browserTabs.map((tab) => `browser:${tab.id}` as const),
  ], [filePreviews, items, browserTabs]);
  const activeMountID = workspaceTabResourceID(activeTab, "studio");
  const activeMount = items.find((item) => item.id === activeMountID);
  const activeRevision = studioReveal && studioReveal.mountID === activeMountID && studioReveal.sessionID === actorSessionID
    ? studioReveal.revisionHash || "" : widgetPreviews[`${actorSessionID}:${activeMountID}`] || "";
  const activeWidget: RetainedWidget | undefined = activeMount && actorSessionID && presented ? {
    sessionID: actorSessionID,
    mountID: activeMount.id,
    itemID: activeMount.itemID,
    revision: activeRevision,
  } : undefined;
  const widgetsToRender = activeWidget
    ? retainedWidgets.some((widget) => widget.sessionID === activeWidget.sessionID && widget.mountID === activeWidget.mountID)
      ? retainedWidgets.map((widget) => widget.sessionID === activeWidget.sessionID && widget.mountID === activeWidget.mountID ? activeWidget : widget)
      : [...retainedWidgets, activeWidget]
    : retainedWidgets;
  useEffect(() => {
    if (!activeWidget) return;
    setRetainedWidgets((current) => current.some((widget) => widget.sessionID === activeWidget.sessionID && widget.mountID === activeWidget.mountID)
      ? current.map((widget) => widget.sessionID === activeWidget.sessionID && widget.mountID === activeWidget.mountID ? activeWidget : widget)
      : [...current, activeWidget]);
  }, [activeWidget?.sessionID, activeWidget?.mountID, activeWidget?.itemID, activeWidget?.revision]);
  useEffect(() => {
    if (!actorSessionID || !itemsQuery.isSuccess || itemsQuery.isFetching) return;
    const openIDs = new Set(openMounts.map((item) => item.id));
    setRetainedWidgets((current) => current.some((widget) => widget.sessionID === actorSessionID && !openIDs.has(widget.mountID))
      ? current.filter((widget) => widget.sessionID !== actorSessionID || openIDs.has(widget.mountID))
      : current);
  }, [actorSessionID, itemsQuery.isSuccess, itemsQuery.isFetching, openMounts]);
  const activeFilePreviewID = workspaceTabResourceID(projectActiveTab, "file");
  const activeFilePreview = filePreviews.find((preview) => preview.id === activeFilePreviewID);
  const projectActive = activeApp === "project";
  const filePreviewActive = projectActive && Boolean(activeFilePreview);

  const visibleUIContext = useMemo<UIContextPart | undefined>(() => {
    if (!actorSessionID) {
      return undefined;
    }
    if (projectActive && !filePreviewActive) {
      return projectUIContext || { type: "ui_context", surface: "project" };
    }
    if (filePreviewActive && activeFilePreview) {
      if (activeFilePreview.source === "turn-diff") {
        const fileChanges = turnFileDiffChanges(activeFilePreview.fileChanges || []);
        const selectedChange = fileChanges.find((change) => change.id === activeFilePreview.selectedFileChangeID) || fileChanges[0];
        if (selectedChange) {
          return {
            type: "ui_context",
            surface: "file_preview",
            resource: "project_diff",
            id: selectedChange.id,
            name: turnFileChangeLabel(selectedChange, fileChanges),
            path: turnFileChangeFullPath(selectedChange),
            kind: selectedChange.kind,
          };
        }
      }
      return {
        type: "ui_context",
        surface: "file_preview",
        resource: "file",
        id: activeFilePreview.id,
        name: filePreviewTitle(activeFilePreview.path),
        path: activeFilePreview.path,
        kind: activeFilePreview.source,
      };
    }
    if (activeApp === "artifacts") {
      if (!activeMount) {
        return { type: "ui_context", surface: "studio" };
      }
      return {
        type: "ui_context",
        surface: "studio",
        resource: "studio_item",
        id: activeMount.itemID,
        name: titleForStudioMount(activeMount, t, locale),
        kind: activeMount.kind,
      };
    }
    if (activeApp === "browser") {
      const tab = browserTabs.find((entry) => entry.id === activeBrowserTabID);
      return tab
        ? {
            type: "ui_context",
            surface: "browser",
            resource: "browser_tab",
            id: tab.id,
            name: browserTabTitle(tab, t("browser.newTab"), t("browser.newTab")),
            url: tab.url,
            kind: tab.mode,
            selectionText: activeBrowserSelection || undefined,
          }
        : { type: "ui_context", surface: "browser" };
    }
    return undefined;
  }, [
    activeBrowserTabID,
    activeBrowserSelection,
    activeMount,
    activeFilePreview,
    activeApp,
    actorSessionID,
    browserTabs,
    filePreviewActive,
    projectActive,
    projectUIContext,
    locale,
    t,
  ]);

  useEffect(() => {
    if (!presented) return;
    setVisibleUIContext(actorSessionID, visibleUIContext, [sessionID, secondarySessionID].filter((id): id is string => !!id));
    return () => clearVisibleUIContext(actorSessionID);
  }, [actorSessionID, visibleUIContext, presented, sessionID, secondarySessionID]);

  useEffect(() => {
    if (!filePreviewReveal || filePreviewReveal.sessionID !== actorSessionID) {
      return;
    }
    const preview = filePreviews.find((entry) => entry.id === filePreviewReveal.previewID);
    if (!preview) return;
    openWorkspaceTab(actorSessionID, fileWorkspaceTabKey(preview.id));
    consumeFilePreviewReveal(filePreviewReveal.serial);
  }, [
    actorSessionID,
    filePreviewReveal,
    filePreviews,
  ]);

  useEffect(() => {
    if (!studioReveal || studioReveal.sessionID !== actorSessionID) {
      return;
    }
    if (!items.some((item) => item.id === studioReveal.mountID)) {
      return;
    }
    // Tool activity selects the studio item without changing workspace presentation.
    // User-initiated opens expand explicitly through openStudioReveal.
    setWorkspaceActiveTab(actorSessionID, studioWorkspaceTabKey(studioReveal.mountID));
    setWidgetPreviews(current=>({...current,[`${actorSessionID}:${studioReveal.mountID}`]:studioReveal.revisionHash || ""}));
    consumeStudioReveal(studioReveal.serial);
  }, [actorSessionID, studioReveal, items]);

  const selectFilePreview = useCallback((previewID: string) => setWorkspaceActiveTab(actorSessionID, fileWorkspaceTabKey(previewID)), [actorSessionID]);
  const deactivateFilePreview = useCallback(() => setWorkspaceActiveTab(actorSessionID, "project"), [actorSessionID]);
  const closeFilePreviews = useCallback((previewIDs: string[]) => {
    const closing = filePreviews.filter((preview) => previewIDs.includes(preview.id));
    if (closing.length === 0) return;
    closing.forEach((preview) => closeFilePreview(preview.sessionID, preview.id));
    closeWorkspaceTabs(actorSessionID, closing.map((preview) => fileWorkspaceTabKey(preview.id)));
  }, [actorSessionID, filePreviews]);

  const closeContentTabsNow = async (targetSessionID: string, keys: WorkspaceTabKey[]) => {
    const browserIDs = keys.flatMap((key) => { const id = workspaceTabResourceID(key, "browser"); return id ? [id] : []; });
    try {
      if (browserIDs.length && !(await closeBrowserTabs(targetSessionID, browserIDs))) return;
      const mounts = queryClient.getQueryData<{ items: StudioMount[] }>(queryKeys.studioMounts(targetSessionID))?.items || [];
      for (const key of keys.filter((key) => !key.startsWith("browser:"))) {
        const mountID = workspaceTabResourceID(key, "studio");
        const mount = mounts.find((item) => item.id === mountID);
        if (capabilities.widgetRuntime && mount?.kind === "widget") {
          await closeWidgetPages(token, mount.itemID, targetSessionID);
          closeWidgetPreview(mount.itemID, undefined, targetSessionID);
        }
        // Commit each successful close before another request can fail. A page
        // whose lease was deleted must not remain mounted in the tab strip.
        closeWorkspaceTabs(targetSessionID, [key]);
      }
    } catch (error) {
      toast.error(String(error));
    }
  };
  const requestCloseContentTabs=(keys:WorkspaceTabKey[])=>{if(!closingBrowserTabIDs.length) void closeContentTabsNow(actorSessionID,keys)};

  const openSavedMutation = useMutation({
    mutationFn: ({ entry, targetSessionID }: { entry: { id: string }; targetSessionID: string; openTab: typeof openTabFromStart }) =>
      openStudioItem(token, targetSessionID, entry.id),
    onSuccess: (item, { openTab }) => {
      openTab(studioWorkspaceTabKey(item.id), () => {
        queryClient.setQueryData<{ items: StudioMount[] }>(queryKeys.studioMounts(item.sessionID), (current) => ({
          items: [...(current?.items || []).filter((entry) => entry.id !== item.id), item],
        }));
      });
    },
    onError: () => toast.error(t("studio.openFailed")),
  });

  useEffect(() => {
    if (!enabled) return;
    reconcileWorkspaceTabs(actorSessionID, "project", availableWorkspaceTabs);
    if (browserTabsResolved) reconcileWorkspaceTabs(actorSessionID, "browser", availableWorkspaceTabs);
    if (itemsQuery.isSuccess && !itemsQuery.isFetching) updateWorkspaceSessionUI(actorSessionID, (current) => resolveStudioTabs(current, items));
  }, [activeTab, actorSessionID, availableWorkspaceTabs, browserTabsResolved, enabled, itemsQuery.isFetching, itemsQuery.isSuccess, items, workspaceUI]);

  useEffect(() => {
    if (!enabled || !scheduledTasksQuery.isSuccess || scheduledTasksQuery.isFetching) return;
    // Canonical task membership validates local tab references; new tasks do not open tabs.
    reconcileWorkspaceTabs(actorSessionID, "task", scheduledTasks.map((task) => scheduledTaskWorkspaceTabKey(task.id)));
  }, [actorSessionID, enabled, scheduledTasks, scheduledTasksQuery.isSuccess, scheduledTasksQuery.isFetching]);

  const startTab: WorkspaceContentTab = {
    id: "library", title: t("browser.newTab"), kind: "library", icon: <LayoutGrid className="size-4" />,
  };
  const contentTabs: WorkspaceContentTab[] = [
    ...(hasStartTab ? [startTab] : []),
    ...(workspaceUI.tabOrder.includes("project") ? [{
      id: "project" as const, title: t(hasProject === false ? "workspace.sessionFiles" : "project.browserFiles"), kind: "project" as const, icon: <FolderClosed className="size-4" />,
    }] : []),
    ...scheduledTasks.filter((task) => workspaceUI.tabOrder.includes(scheduledTaskWorkspaceTabKey(task.id))).map((task) => ({
      id: scheduledTaskWorkspaceTabKey(task.id), title: task.name, kind: "task" as const,
      icon: task.activeRun ? <Spinner className="size-3.5" /> : <Clock3 className="size-4" />,
    })),
    ...children.filter((child) => workspaceUI.tabOrder.includes(`child:${child.session.id}`)).map((child) => {
      const avatar = getSessionAvatarMeta(child.session.id);
      const ChildIcon = avatar.Icon;
      return {
        id: `child:${child.session.id}` as const,
        title: child.taskTitle || t("collaboration.task"),
        kind: "child" as const,
        icon: child.session.running ? (
          <Spinner className="size-3.5" />
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              "flex size-4 shrink-0 items-center justify-center rounded-full",
              avatar.theme.bgClass,
              avatar.theme.textClass,
            )}
          >
            <ChildIcon className="size-2.5" />
          </span>
        ),
      };
    }),
    ...browserSurfaceTabs.map((tab) => {
      const id = browserWorkspaceTabKey(tab.id);
      const closing = closingBrowserTabIDs.includes(tab.id);
      if (isBrowserStartTab(tab)) return { ...startTab, id, closing };
      return {
        id, closing, title: browserTabTitle(tab, startTab.title), kind: "browser" as const,
        icon: <BrowserTabIcon className="size-4" faviconURL={browserTabFaviconURL(tab)} loading={tab.loading} pageURL={tab.url} />,
      };
    }),
    ...openMounts.map((item) => ({
        id: studioWorkspaceTabKey(item.id), title: titleForStudioMount(item, t, locale), kind: "studio" as const,
        icon: <StudioItemIcon size="xs" kind={item.kind} icon={item.icon} iconColor={item.iconColor} />,
      })),
  ];
  const tabBar = (
      <WorkspaceContentTabs
        // Session switches reset tab highlighting without remounting content.
        key={actorSessionID}
        sessionID={actorSessionID}
        tabs={contentTabs}
        closing={closingBrowserTabIDs.length > 0}
        onClose={requestCloseContentTabs}
        className={cn(
          "pudding-workspace-topbar relative z-30 !pl-(--workspace-toolbar-pl)",
          reserveWorkspaceControl
            ? "!pr-[calc(var(--workspace-toggle-right)+var(--workspace-control-width)+var(--rail-controls-gap))]"
            : "!pr-(--workspace-toolbar-pr)",
        )}
        trailingAction={<AppTooltip content={t("workspace.newBrowser")}>
          <ShellActionButton data-workspace-add aria-label={t("workspace.newBrowser")} className="pudding-toolbar-icon-button shrink-0 self-center p-0" size="icon-sm" disabled={!enabled || creatingBrowserTab} onClick={() => openStartPage(true)}>
            <Plus className="size-4" />
          </ShellActionButton>
        </AppTooltip>}
        actions={<>{activeChildID ? <>
          {capabilities.configuration && capabilities.sessionManagement ? <ShellActionButton size="icon-sm" aria-label={t("appGrant.title")} title={t("appGrant.title")} className="pudding-toolbar-icon-button" onClick={() => setAppGrantsSessionID(activeChildID)}><ShieldCheck className="size-4" /></ShellActionButton> : null}
          <ShellActionButton size="icon-sm" aria-label={t("collaboration.search")} className="pudding-toolbar-icon-button p-0 transition-colors active:not-aria-[haspopup]:translate-y-0" onClick={() => { setWorkspaceOpen(activeChildID, false); setChildSearchOpen(true); setChildSearchFocus((value) => value + 1); }}><Search className="size-4" /></ShellActionButton>
        </> : secondarySessionID && sessionQuery.data?.title ? <span className="pudding-workspace-session-label max-w-24 truncate text-[11px] text-muted-foreground">{sessionQuery.data.title}</span> : null}{toolbarActions}</>}
      />
  );
  return (
    <FloatingLayerScope active={presented} scopeKey={JSON.stringify([actorSessionID, activeTab])}>
    <aside className="pudding-workspace-pane relative flex h-full shrink-0 flex-col bg-[var(--workspace-chrome-background)] text-sidebar-foreground">
      {tabBar}
      <div className="relative z-0 min-h-0 flex-1 overflow-hidden">
        {activeTaskID ? (
          <section data-workspace-task-detail={activeTaskID} className="absolute inset-0 overflow-y-auto bg-[var(--workspace-chrome-background)]">
            <div className="mx-auto w-full max-w-4xl p-5">
              {activeTask ? <ScheduledTaskDetail key={`${actorSessionID}:${activeTask.id}`} token={token} task={activeTask}
                backLabel={t("browser.newTab")} onBack={() => openStartPage(false)} onOpenSession={openTaskSession} />
                : scheduledTasksQuery.isError ? <div role="alert" className="flex items-center gap-2 text-sm">
                  {t("schedule.error")}<Button variant="ghost" onClick={() => void scheduledTasksQuery.refetch()}>{t("common.refresh")}</Button>
                </div> : scheduledTasksQuery.isLoading ? <Spinner className="mx-auto my-8 size-5" /> : null}
            </div>
          </section>
        ) : null}
        {children.filter((child) => workspaceUI.tabOrder.includes(`child:${child.session.id}`)).map((child) => (
          <div key={child.session.id} className={cn("absolute inset-0 flex flex-col bg-background", activeChildID === child.session.id ? "z-10" : "hidden")}>
            <ChildConversationWorkspace parentSessionID={actorSessionID} session={child.session} token={token}
              parentProjectID={sessionQuery.data?.projectID}
              presented={presented && activeChildID === child.session.id} searchFocusSignal={childSearchFocus}
              searchOpen={childSearchOpen && activeChildID === child.session.id} onSearchOpenChange={setChildSearchOpen} />
          </div>
        ))}
        {activeChildID && childrenQuery.isLoading ? <div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div> : null}
        {activeChildID && childrenQuery.isError ? <div role="alert" className="p-4 text-sm">{t("collaboration.loadFailed")}<Button variant="ghost" onClick={() => void childrenQuery.refetch()}>{t("common.refresh")}</Button></div> : null}
        {startPages.map(tab => <WorkspaceLibrary key={`${actorSessionID}:${tab ? browserWorkspaceTabKey(tab.id) : "library"}`} searchRef={librarySearchRef}
          hasProject={hasProject} onOpenTab={openTabFromStart}
          browserTab={tab} navigating={creatingBrowserTab || openSavedMutation.isPending || closingBrowserTabIDs.length > 0}
          active={startActive && tab?.id === activeBlank?.id} sessionID={actorSessionID} token={token} entries={libraryQuery.data?.entries || []}
          childSessions={children} childrenQuery={childrenQuery}
          openedItemIDs={openedItemIDs}
          assistantTasks={assistantConversation ? assistantTasks.data?.tasks : undefined}
          assistantTasksQuery={assistantConversation ? assistantTasks : undefined}
          scheduledTasks={scheduledTasks} scheduledTasksQuery={scheduledTasksQuery}
          browserTabsQuery={browserTabsQuery}
          savedQuery={libraryQuery}
          onOpenSaved={(entry) => {
            const existing = openMounts.find(mount => mount.itemID === entry.id);
            if (existing) setWorkspaceActiveTab(actorSessionID, studioWorkspaceTabKey(existing.id));
            else openSavedMutation.mutate({ entry, targetSessionID: actorSessionID, openTab: openTabFromStart });
          }}
          onOpenBrowserURL={(url) => capabilities.embeddedBrowser ? openBrowserLink(url, tab?.id) : void openExternalURL(url)}
        />)}
        {activeApp === "browser" && !browserSurfaceTabs.length && !browserSurfacePending && browserSurfaceError ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
            <p>{t("browser.loadFailed")}</p>
            <Button variant="outline" onClick={() => void retryBrowserTabs()}>{t("common.refresh")}</Button>
          </div>
        ) : null}
        {widgetsToRender.map((widget) => {
          const visible = presented && !filePreviewActive && activeApp === "artifacts"
            && widget.sessionID === actorSessionID && widget.mountID === activeMount?.id;
          return (
            <div key={`${widget.sessionID}:${widget.mountID}:${widget.revision}`} aria-hidden={!visible}
              className={cn("absolute inset-0 flex min-h-0 flex-col bg-background", visible ? "z-10" : "hidden")}>
              <StudioItemDetail token={token} id={widget.itemID} sessionID={widget.sessionID}
                visible={visible} initialRevision={widget.revision || undefined}
                onArchived={() => {
                  void invalidateStudioItems(queryClient);
                  closeWorkspaceTab(widget.sessionID, studioWorkspaceTabKey(widget.mountID));
                }} />
            </div>
          );
        })}
        {activeApp === "artifacts" && !filePreviewActive && itemsQuery.isLoading && items.length === 0 ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--workspace-background)] text-muted-foreground">
            <Spinner className="size-5" />
          </div>
        ) : null}
        {actorSessionID ? (
          <ProjectBrowserSurface
            active={projectActive && presented}
            activePreviewID={activeFilePreview?.id}
            projectStateReady={projectRevealReady}
            sessionID={actorSessionID}
            token={token}
            previewTabs={filePreviews}
            onActivatePreview={selectFilePreview}
            onClosePreviews={closeFilePreviews}
            onDeactivatePreview={deactivateFilePreview}
            onVisibleContextChange={setProjectUIContext}
          />
        ) : null}
        {actorSessionID && !activeBlank && (browserSurfaceTabs.length > 0 || browserSurfacePending) ? (
          <BrowserWorkspaceSurface
            key={`browser:${actorSessionID}`}
            active={browserActive && presented}
            activeTabID={activeBrowserTabID}
            pending={browserSurfacePending}
            sessionID={actorSessionID}
            tabs={browserSurfaceTabs}
            token={token}
          />
        ) : null}
      </div>
      {appGrantsSessionID && capabilities.configuration && capabilities.sessionManagement ? <ComputerAppGrantsDialog key={appGrantsSessionID} token={token} sessionID={appGrantsSessionID} onClose={() => setAppGrantsSessionID(null)} /> : null}
    </aside>
    </FloatingLayerScope>
  );
});

function ChildConversationWorkspace({ parentSessionID, parentProjectID, session, token, presented, searchFocusSignal, searchOpen, onSearchOpenChange }: {
  parentProjectID?: string;
  parentSessionID: string; session: Session; token: string; presented: boolean;
  searchFocusSignal: number; searchOpen: boolean; onSearchOpenChange: (open: boolean) => void;
}): ReactElement {
  const { t } = useI18n();
  const resourcesOpen = useWorkspaceOpen(session.id);
  const queryClient = useQueryClient();
  // Only the presented child needs a token stream. The main card and approvals
  // use their snapshots, so completed/hidden child tabs never hold HTTP slots.
  useSessionEvents(presented ? session.id : undefined, token);
  useEffect(() => {
    if (presented) void refreshLatestTurns(queryClient, token, session.id).catch((error) => {
      console.warn("failed to refresh child conversation", error);
    });
  }, [presented, queryClient, session.id, token]);
  return <>
    <div className={cn("min-h-0 flex-1 flex-col", resourcesOpen ? "hidden" : "flex")}>
      <ChildProjectNavigation token={token} parentSessionID={parentProjectID && parentProjectID === session.projectID ? parentSessionID : undefined}>
        <Conversation active={presented && !resourcesOpen} parentSessionID={parentSessionID} session={session} token={token}
          searchSlot={`workspace:${session.id}`} searchFocusSignal={searchFocusSignal}
          searchOpen={searchOpen && !resourcesOpen} onSearchOpenChange={onSearchOpenChange} />
      </ChildProjectNavigation>
    </div>
    {resourcesOpen ? <div className="flex min-h-0 flex-1 flex-col">
      <Button className="m-1 self-start" variant="ghost" size="sm" onClick={() => setWorkspaceOpen(session.id, false)}>
        <ArrowLeft className="size-3.5" />{t("collaboration.backToConversation")}
      </Button>
      <div className="min-h-0 flex-1">
        <WorkspacePane token={token} sessionID={session.id} activeSessionID={session.id} presented={presented}
          onRevealConversation={() => setWorkspaceOpen(session.id, false)} />
      </div>
    </div> : null}
  </>;
}
