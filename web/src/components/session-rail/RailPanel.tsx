import { ExternalAgentsDialog } from "@/components/session-rail/ExternalAgentsDialog";
import { usePendingSessionPlacements } from "@/hooks/useSessionPlacement";
import {
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { Project, ScheduledTaskView, Session } from "@/api/client";
import type { Assistant } from "@/api/assistant";
import { AssistantIcon } from "@/components/assistant/AssistantAvatar";
import { AssistantActionsMenu } from "@/components/assistant/AssistantActionsMenu";
import { Spinner } from "@/components/Spinner";
import { ClockIcon, Folders, MessageCirclePlus, PluginIcon, Search } from "@/components/icons";
import { isSessionTurnRunning, sessionGroupActivity } from "@/components/session-rail/activity";
import {
  CollapsibleSessionGroupLabel,
  dragPreviewTransform,
  ProjectSortHeader,
  RailProjectActionsMenu,
  SessionDragPreview,
} from "@/components/session-rail/RailControls";
import {
  groupProjectSessions,
  normalizeProjectOrder,
  readCollapsedSessionGroups,
  readCustomProjectOrder,
  readProjectSortMode,
  sortPinnedSessions,
  sortProjectGroups,
  sortSessionsByActivity,
  type ProjectSortMode,
  writeCollapsedSessionGroups,
  writeCustomProjectOrder,
  writeProjectSortMode,
} from "@/components/session-rail/model";
import {
  SessionEmptyState,
  SessionItems,
  SessionListError,
  SessionListSkeleton,
} from "@/components/session-rail/SessionItems";
import { SessionProjectPickerDialog } from "@/components/session-rail/SessionProjectPickerDialog";
import { PuddingWordmark } from "@/components/PuddingWordmark";
import { RailIconAction } from "@/components/session-rail/RailIconAction";
import { SessionDirectoriesDialog } from "@/components/session-rail/SessionDirectoriesDialog";
import { CommandApprovalsDialog } from "@/components/session-rail/CommandApprovalsDialog";
import { ComputerAppGrantsDialog } from "@/components/session-rail/ComputerAppGrantsDialog";
import { RailGroup, RailPanelContent, RailPanelHeader, RailPanelMenuButton } from "@/components/session-rail/RailPanelLayout";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import {
  Sidebar,
  SidebarGroup,
  SidebarGroupContent,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useProjectFolderDrop } from "@/hooks/useProjectFolderDrop";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { getDesktopHomeDirectory } from "@/lib/desktopBridge";
import { primaryShortcut } from "@/lib/keyboardShortcuts";
import { cn } from "@/lib/utils";
import { useOverlayStore } from "@/state/overlayStore";
import { useSessionAttentionSessions } from "@/components/SessionAttentionProvider";

const dragAutoScrollEdgePx = 44;
const dragAutoScrollMaxStepPx = 14;

function handleVerticalMenuNavigation(event: ReactKeyboardEvent<HTMLElement>, selector: string) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
    return;
  }
  const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(selector) : null;
  if (!target || !event.currentTarget.contains(target)) {
    return;
  }
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(selector)).filter(
    (item) => !item.matches(":disabled,[aria-disabled=true]"),
  );
  const currentIndex = items.indexOf(target);
  if (currentIndex < 0 || items.length < 2) {
    return;
  }
  event.preventDefault();
  const nextIndex =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : event.key === "ArrowDown"
          ? (currentIndex + 1) % items.length
          : (currentIndex - 1 + items.length) % items.length;
  const next = items[nextIndex];
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest", inline: "nearest" });
}

type RailPanelProps = {
  assistant?: Pick<Assistant, "name" | "appearance" | "sessionID">;
  assistantSession?: Session;
  assistantActive?: boolean;
  onOpenAssistant: () => void;
  pluginsActive?: boolean;
  onOpenPlugins?: () => void;
  tasksActive?: boolean;
  onOpenTasks?: () => void;
  projectsActive?: boolean;
  onOpenProjects?: () => void;
  token: string;
  sessions: Session[];
  scheduledTasks: ScheduledTaskView[];
  projects: Project[];
  selectedSessionID: string | undefined;
  isLoading: boolean;
  isError: boolean;
  draftActive: boolean;
  draftProjectID?: string;
  archivePending: boolean;
  onCreate: () => void;
  onSearch: () => void;
  onCreateProject: () => void;
  onCreateProjectSession: (projectID: string) => void;
  onSelect: (id: string) => void;
  onOpenSplit: (id: string) => void;
  onArchive: (id: string) => void;
  onPinChange: (id: string, pinned: boolean, pinnedOrder?: number) => Promise<void>;
  onPlacementChange: (id: string, projectID: string) => Promise<void>;
  onProjectChange: (id: string, projectID: string) => Promise<void>;
  onRename: (id: string, title: string) => Promise<void>;
  onRefetch: () => void;
};

type SessionDropTarget =
  | { kind: "pinned"; index: number; indicatorIndex: number | null }
  | { kind: "recent" }
  | { kind: "project"; projectID: string };

type ProjectDropTarget = {
  index: number;
  top: number;
};

// 面板三段:新建 / 列表 / 脚部。四边间距由外层容器(aside / popover)统一给 8px,
// 内部不再叠加水平 margin,保证两种形态边缘视觉一致。
export function RailPanel({
  assistant,
  assistantSession,
  assistantActive,
  onOpenAssistant,
  pluginsActive,
  onOpenPlugins,
  tasksActive,
  onOpenTasks,
  projectsActive,
  onOpenProjects,
  token,
  sessions,
  scheduledTasks,
  projects,
  selectedSessionID,
  isLoading,
  isError,
  draftActive,
  draftProjectID,
  archivePending,
  onCreate,
  onSearch,
  onCreateProject,
  onCreateProjectSession,
  onSelect,
  onOpenSplit,
  onArchive,
  onPinChange,
  onPlacementChange,
  onProjectChange,
  onRename,
  onRefetch,
}: RailPanelProps) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const scheduledTaskCounts = new Map<string, number>();
  for (const task of scheduledTasks) {
    if (!task.deleted) {
      scheduledTaskCounts.set(task.sessionID, (scheduledTaskCounts.get(task.sessionID) || 0) + 1);
    }
  }
  const projectFolderDrop = useProjectFolderDrop({ token, projects, onOpenProject: onCreateProjectSession, enabled: capabilities.nativeActions && capabilities.configuration });
  const completedSessions = useOverlayStore((state) => state.completedSessions);
  const attentionSessions = useSessionAttentionSessions();
  const runningTurns = useOverlayStore((state) => state.runningTurns);
  const turnPhases = useOverlayStore((state) => state.turnPhases);
  const assistantActivity = sessionGroupActivity(assistantSession ? [assistantSession] : [], runningTurns, turnPhases, completedSessions, attentionSessions);
  const [draggingSessionID, setDraggingSessionID] = useState<string | null>(null);
  const [projectPickerSessionID, setProjectPickerSessionID] = useState<string | null>(null);
  const pendingPlacements = usePendingSessionPlacements();
  const [directoriesSessionID, setDirectoriesSessionID] = useState<string | null>(null);
  const [commandApprovalsSessionID, setCommandApprovalsSessionID] = useState<string | null>(null);
  const [externalAgentsSessionID, setExternalAgentsSessionID] = useState<string | null>(null);
  const [appGrantsSessionID, setAppGrantsSessionID] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<SessionDropTarget | null>(null);
  const [dragPreview, setDragPreview] = useState<{
    id: string;
    title: string;
    x: number;
    y: number;
  } | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => readCollapsedSessionGroups());
  const [projectSortMode, setProjectSortMode] = useState<ProjectSortMode>(() => readProjectSortMode());
  const [customProjectOrder, setCustomProjectOrder] = useState<string[]>(() => readCustomProjectOrder());
  const [draggingProjectKey, setDraggingProjectKey] = useState<string | null>(null);
  const [projectDropTarget, setProjectDropTarget] = useState<ProjectDropTarget | null>(null);
  const [optimisticPinnedOrder, setOptimisticPinnedOrder] = useState<string[] | null>(null);
  const [contentFade, setContentFade] = useState({ top: false, bottom: false });
  const [homeDirectory, setHomeDirectory] = useState("");
  const draggingSessionIDRef = useRef<string | null>(null);
  const dragPreviewRef = useRef<HTMLDivElement | null>(null);
  const dragPreviewPointRef = useRef({ x: 0, y: 0 });
  const dragPreviewFrameRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollContentRef = useRef<HTMLDivElement | null>(null);
  const autoScrollFrameRef = useRef<number | null>(null);
  const autoScrollPointerRef = useRef<{ x: number; y: number } | null>(null);
  const optimisticPinnedIndexes = optimisticPinnedOrder === null
    ? null
    : new Map(optimisticPinnedOrder.map((sessionID, index) => [sessionID, index]));
  const displayedSessions = optimisticPinnedIndexes === null
    ? sessions
    : sessions.map((session) => {
        const optimisticIndex = optimisticPinnedIndexes.get(session.id);
        if (optimisticIndex !== undefined) {
          return { ...session, pinned: true, pinnedOrder: optimisticIndex + 1 };
        }
        return session.pinned ? { ...session, pinned: false, pinnedOrder: 0 } : session;
      });
  const pinnedSessions = sortPinnedSessions(displayedSessions.filter((session) => session.pinned));
  const unpinnedSessions = sortSessionsByActivity(displayedSessions.filter((session) => !session.pinned));
  const chatSessions = unpinnedSessions.filter((session) => !session.projectID);
  const groupedProjects = groupProjectSessions(
    projects,
    unpinnedSessions.filter((session) => Boolean(session.projectID)),
  );
  const projectGroups = sortProjectGroups(groupedProjects, projectSortMode, customProjectOrder);
  const projectPickerSession = projectPickerSessionID
    ? displayedSessions.find((session) => session.id === projectPickerSessionID)
    : undefined;
  const showPinnedGroup = pinnedSessions.length > 0 || Boolean(draggingSessionID);
  const draggedSession = draggingSessionID
    ? displayedSessions.find((session) => session.id === draggingSessionID)
    : undefined;
  const draggedSessionRunning = Boolean(
    draggedSession && isSessionTurnRunning(draggedSession, runningTurns, turnPhases),
  );
  const recentDropEnabled = Boolean(
    draggedSession && !draggedSessionRunning && (draggedSession.pinned || draggedSession.projectID),
  );
  const pinnedCollapsed = collapsedGroups.has("pinned");
  const chatCollapsed = collapsedGroups.has("chat");
  const projectsCollapsed = collapsedGroups.has("projects");

  useEffect(() => {
    if (!capabilities.nativeActions) return;
    let current = true;
    void getDesktopHomeDirectory().then((directory) => {
      if (current) setHomeDirectory(directory);
    });
    return () => {
      current = false;
    };
  }, [capabilities.nativeActions]);

  function toggleGroupCollapsed(groupID: string) {
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(groupID)) {
        next.delete(groupID);
      } else {
        next.add(groupID);
      }
      writeCollapsedSessionGroups(next);
      return next;
    });
  }

  function changeProjectSortMode(mode: ProjectSortMode) {
    if (mode === "custom") {
      setCustomProjectOrder((previous) => {
        const next = normalizeProjectOrder(projectGroups, previous);
        writeCustomProjectOrder(next);
        return next;
      });
    }
    setProjectSortMode(mode);
    writeProjectSortMode(mode);
  }

  function clearProjectDragState() {
    setDraggingProjectKey(null);
    setProjectDropTarget(null);
  }

  function handleProjectDragStart(event: ReactDragEvent<HTMLButtonElement>, key: string) {
    if (projectSortMode !== "custom") {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", key);
    setDraggingProjectKey(key);
    setProjectDropTarget(null);
  }

  function resolveProjectDropTarget(
    container: HTMLElement,
    clientY: number,
    sourceKey: string,
  ): ProjectDropTarget | null {
    const containerRect = container.getBoundingClientRect();
    const allProjectRows = Array.from(
      container.querySelectorAll<HTMLElement>("[data-project-group-key]"),
    );
    const sourceIndex = allProjectRows.findIndex((row) => row.dataset.projectGroupKey === sourceKey);
    const projectRows = allProjectRows.filter((row) => row.dataset.projectGroupKey !== sourceKey);
    const nextRowIndex = projectRows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    });
    const index = nextRowIndex < 0 ? projectRows.length : nextRowIndex;
    if (sourceIndex < 0 || index === sourceIndex) {
      return null;
    }
    const anchorRect = projectRows[index]?.getBoundingClientRect();
    const lastRect = projectRows.at(-1)?.getBoundingClientRect();

    return {
      index,
      top: anchorRect
        ? anchorRect.top - containerRect.top
        : lastRect
          ? lastRect.bottom - containerRect.top
          : 0,
    };
  }

  function handleProjectDragOver(event: ReactDragEvent<HTMLDivElement>) {
    if (!draggingProjectKey) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const nextTarget = resolveProjectDropTarget(
      event.currentTarget,
      event.clientY,
      draggingProjectKey,
    );
    if (!nextTarget) {
      setProjectDropTarget(null);
      return;
    }
    setProjectDropTarget((previous) =>
      previous?.index === nextTarget.index && Math.abs(previous.top - nextTarget.top) < 0.5
        ? previous
        : nextTarget,
    );
  }

  function handleProjectDragLeave(event: ReactDragEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) {
      return;
    }
    const relatedTarget = event.relatedTarget;
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) {
      return;
    }
    setProjectDropTarget(null);
  }

  function handleProjectDrop(event: ReactDragEvent<HTMLDivElement>) {
    if (!draggingProjectKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const target = resolveProjectDropTarget(event.currentTarget, event.clientY, draggingProjectKey);
    if (!target) {
      clearProjectDragState();
      return;
    }
    const order = projectGroups.map((group) => group.key).filter((groupKey) => groupKey !== draggingProjectKey);
    order.splice(Math.min(target.index, order.length), 0, draggingProjectKey);
    setCustomProjectOrder(order);
    writeCustomProjectOrder(order);
    clearProjectDragState();
  }

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const content = scrollContentRef.current;
    if (!container || !content) {
      return;
    }
    const update = () => updateContentFade(container);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  function updateContentFade(container: HTMLDivElement) {
    const next = {
      top: container.scrollTop > 1,
      bottom: container.scrollTop + container.clientHeight < container.scrollHeight - 1,
    };
    setContentFade((previous) =>
      previous.top === next.top && previous.bottom === next.bottom ? previous : next,
    );
  }

  useEffect(() => {
    if (!draggingSessionID) {
      return;
    }
    const cursorLock = document.createElement("style");
    cursorLock.textContent = "* { cursor: grabbing !important; }";
    document.head.append(cursorLock);
    return () => {
      cursorLock.remove();
    };
  }, [draggingSessionID]);

  useEffect(() => {
    return () => {
      if (dragPreviewFrameRef.current !== null) {
        window.cancelAnimationFrame(dragPreviewFrameRef.current);
      }
      if (autoScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(autoScrollFrameRef.current);
      }
    };
  }, []);

  function clearDragState() {
    if (dragPreviewFrameRef.current !== null) {
      window.cancelAnimationFrame(dragPreviewFrameRef.current);
      dragPreviewFrameRef.current = null;
    }
    if (autoScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(autoScrollFrameRef.current);
      autoScrollFrameRef.current = null;
    }
    autoScrollPointerRef.current = null;
    draggingSessionIDRef.current = null;
    setDraggingSessionID(null);
    setDragTarget(null);
    setDragPreview(null);
  }

  function moveDragPreview(clientX: number, clientY: number) {
    dragPreviewPointRef.current = { x: clientX, y: clientY };
    if (dragPreviewFrameRef.current !== null) {
      window.cancelAnimationFrame(dragPreviewFrameRef.current);
    }
    dragPreviewFrameRef.current = window.requestAnimationFrame(() => {
      dragPreviewFrameRef.current = null;
      if (dragPreviewRef.current) {
        dragPreviewRef.current.style.transform = dragPreviewTransform(clientX, clientY);
      }
    });
  }

  function scheduleDragAutoScroll(clientX: number, clientY: number) {
    autoScrollPointerRef.current = { x: clientX, y: clientY };
    if (autoScrollFrameRef.current !== null) {
      return;
    }
    autoScrollFrameRef.current = window.requestAnimationFrame(runDragAutoScroll);
  }

  function runDragAutoScroll() {
    autoScrollFrameRef.current = null;
    const pointer = autoScrollPointerRef.current;
    const container = scrollContainerRef.current;
    if (!pointer || !container) {
      return;
    }
    const rect = container.getBoundingClientRect();
    if (pointer.x < rect.left - dragAutoScrollEdgePx || pointer.x > rect.right + dragAutoScrollEdgePx) {
      return;
    }
    let delta = 0;
    if (pointer.y < rect.top + dragAutoScrollEdgePx) {
      const strength = Math.min(1, (rect.top + dragAutoScrollEdgePx - pointer.y) / dragAutoScrollEdgePx);
      delta = -Math.ceil(strength * dragAutoScrollMaxStepPx);
    } else if (pointer.y > rect.bottom - dragAutoScrollEdgePx) {
      const strength = Math.min(1, (pointer.y - (rect.bottom - dragAutoScrollEdgePx)) / dragAutoScrollEdgePx);
      delta = Math.ceil(strength * dragAutoScrollMaxStepPx);
    }
    if (delta === 0) {
      return;
    }
    const previousScrollTop = container.scrollTop;
    container.scrollTop += delta;
    if (container.scrollTop !== previousScrollTop) {
      setDragTarget(findDropTarget(pointer.x, pointer.y));
      autoScrollFrameRef.current = window.requestAnimationFrame(runDragAutoScroll);
    }
  }

  function findDropTarget(clientX: number, clientY: number): SessionDropTarget | null {
    const target = document.elementFromPoint(clientX, clientY);
    const zone = target?.closest<HTMLElement>("[data-session-drop-target]");
    const kind = zone?.dataset.sessionDropTarget;
    if (!zone || !kind) {
      return null;
    }
    if (kind === "recent") {
      return { kind };
    }
    if (kind === "project") {
      const projectID = zone.dataset.sessionProjectId;
      return projectID ? { kind, projectID } : null;
    }
    if (kind !== "pinned") {
      return null;
    }
    const itemElements = Array.from(zone.querySelectorAll<HTMLElement>("[data-session-item-id]"));
    const nextItemIndex = itemElements.findIndex((item) => {
      const rect = item.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    });
    const indicatorIndex = nextItemIndex === -1 ? itemElements.length : nextItemIndex;
    const draggedItemIndex = pinnedSessions.findIndex(
      (session) => session.id === draggingSessionIDRef.current,
    );
    const index = draggedItemIndex >= 0 && indicatorIndex > draggedItemIndex
      ? indicatorIndex - 1
      : indicatorIndex;
    return {
      kind,
      index,
      indicatorIndex: draggedItemIndex >= 0 && index === draggedItemIndex ? null : indicatorIndex,
    };
  }

  function handlePointerDragStart(sessionID: string, clientX: number, clientY: number) {
    if (!capabilities.sessionManagement) return;
    const session = displayedSessions.find((item) => item.id === sessionID);
    draggingSessionIDRef.current = sessionID;
    dragPreviewPointRef.current = { x: clientX, y: clientY };
    setDraggingSessionID(sessionID);
    setDragPreview({
      id: sessionID,
      title: session?.title || t("session.untitled"),
      x: clientX,
      y: clientY,
    });
  }

  function handlePointerDragMove(clientX: number, clientY: number) {
    moveDragPreview(clientX, clientY);
    scheduleDragAutoScroll(clientX, clientY);
    setDragTarget(findDropTarget(clientX, clientY));
  }

  function releaseOptimisticPinnedOrder(expectedOrder: string[]) {
    setOptimisticPinnedOrder((current) => {
      if (
        current?.length === expectedOrder.length &&
        current.every((sessionID, index) => sessionID === expectedOrder[index])
      ) {
        return null;
      }
      return current;
    });
  }

  function handlePointerDrop(sessionID: string, clientX: number, clientY: number) {
    if (!capabilities.sessionManagement) return;
    const target = findDropTarget(clientX, clientY);
    const session = displayedSessions.find((item) => item.id === sessionID);
    if (!session) {
      clearDragState();
      return;
    }
    if (!target) {
      clearDragState();
      return;
    }
    if (target.kind !== "pinned") {
      const nextOrder = session.pinned
        ? pinnedSessions.filter((item) => item.id !== sessionID).map((item) => item.id)
        : null;
      if (nextOrder) {
        setOptimisticPinnedOrder(nextOrder);
      }
      const projectID = target.kind === "project" ? target.projectID : "";
      void onPlacementChange(session.id, projectID).finally(() => {
        if (nextOrder) {
          releaseOptimisticPinnedOrder(nextOrder);
        }
      });
      clearDragState();
      return;
    }

    const pinnedWithoutDragged = pinnedSessions.filter((item) => item.id !== sessionID);
    const insertIndex = Math.max(0, Math.min(target.index, pinnedWithoutDragged.length));
    const nextPinned = [
      ...pinnedWithoutDragged.slice(0, insertIndex),
      { ...session, pinned: true },
      ...pinnedWithoutDragged.slice(insertIndex),
    ];
    const nextOrder = nextPinned.map((item) => item.id);
    const currentOrder = pinnedSessions.map((item) => item.id);
    if (
      nextOrder.length === currentOrder.length &&
      nextOrder.every((itemID, index) => itemID === currentOrder[index])
    ) {
      clearDragState();
      return;
    }
    setOptimisticPinnedOrder(nextOrder);
    const updates = nextPinned.flatMap((item, index) => {
      const pinnedOrder = index + 1;
      if (!item.pinned || item.pinnedOrder !== pinnedOrder || item.id === sessionID) {
        return [onPinChange(item.id, true, pinnedOrder)];
      }
      return [];
    });
    void Promise.all(updates).finally(() => {
      releaseOptimisticPinnedOrder(nextOrder);
    });
    clearDragState();
  }

  return (
      <SidebarProvider className="pudding-session-rail !contents">
        <Sidebar
          className="min-h-0 w-full flex-1 bg-transparent"
          collapsible="none"
          {...(capabilities.nativeActions && capabilities.configuration ? projectFolderDrop.handlers : {})}
        >
          <RailPanelHeader
            title={capabilities.studio ? undefined : <PuddingWordmark />}
          >
            <RailPanelMenuButton
              actionHighlightsRow={false}
              data-rail-header-action
              icon={<MessageCirclePlus />}
              isActive={draftActive && !draftProjectID}
              label={t("session.create")}
              action={(
                <Tooltip>
                  <TooltipTrigger asChild>
                    <RailIconAction
                      aria-haspopup="dialog"
                      aria-keyshortcuts={primaryShortcut("K").aria}
                      aria-label={t("rail.search")}
                      className="text-muted-foreground opacity-100"
                      data-rail-search
                      onClick={(event) => {
                        event.stopPropagation();
                        onSearch();
                      }}
                    >
                      <Search className="size-3.5" />
                    </RailIconAction>
                  </TooltipTrigger>
                  <TooltipContent className="flex items-center gap-2" side="bottom">
                    <span>{t("rail.search")}</span>
                    <kbd>{primaryShortcut("K").label}</kbd>
                  </TooltipContent>
                </Tooltip>
              )}
              onClick={onCreate}
            />
            <RailPanelMenuButton
              data-rail-assistant
              icon={<AssistantIcon appearance={assistant?.appearance} />}
              isActive={assistantActive}
              label={assistant?.name || t("assistant.defaultName")}
              action={capabilities.sessionManagement && <AssistantActionsMenu key={assistant?.sessionID} token={token} session={assistantSession} assistantSessionID={assistant?.sessionID} canDelete={Boolean(assistant)} surface="sidebar" />}
              badge={assistantActivity && <span data-session-attention={assistantActivity}
                aria-label={assistantActivity === "waiting" ? t("notification.attentionRequired") : assistantActivity === "running" ? t("session.processing") : t("session.completed")}
                className="flex items-center justify-center">
                {assistantActivity === "running" ? <Spinner className="size-3" /> : <span className={cn("size-2 rounded-full", assistantActivity === "waiting" ? "bg-warning" : "bg-success")} />}
              </span>}
              onClick={onOpenAssistant}
            />
          </RailPanelHeader>
          <RailPanelContent
            ref={scrollContainerRef}
            className={cn(
              contentFade.top && contentFade.bottom
                ? "pudding-session-rail-content-fade-both"
                : contentFade.top
                  ? "pudding-session-rail-content-fade-top"
                  : contentFade.bottom
                    ? "pudding-session-rail-content-fade-bottom"
                    : undefined,
            )}
            onKeyDown={(event) => handleVerticalMenuNavigation(event, "[data-rail-session-action]")}
            onScroll={(event) => updateContentFade(event.currentTarget)}
          >
            <div ref={scrollContentRef} className="flex shrink-0 flex-col gap-0.5">
              {(capabilities.plugins && onOpenPlugins) || (capabilities.tasks && onOpenTasks) || (capabilities.projects && onOpenProjects) ? (
                <RailGroup>
                  {capabilities.plugins && onOpenPlugins ? (
                    <RailPanelMenuButton
                      aria-current={pluginsActive ? "page" : undefined}
                      data-rail-plugins
                      icon={<PluginIcon />}
                      isActive={Boolean(pluginsActive)}
                      label={t("rail.plugins")}
                      onClick={onOpenPlugins}
                    />
                  ) : null}
                  {capabilities.tasks && onOpenTasks ? (
                    <RailPanelMenuButton
                      aria-current={tasksActive ? "page" : undefined}
                      data-rail-tasks
                      icon={<ClockIcon />}
                      isActive={Boolean(tasksActive)}
                      label={t("schedule.title")}
                      onClick={onOpenTasks}
                    />
                  ) : null}
                  {capabilities.projects && onOpenProjects ? (
                    <RailPanelMenuButton
                      aria-current={projectsActive ? "page" : undefined}
                      data-rail-projects
                      icon={<Folders />}
                      isActive={Boolean(projectsActive)}
                      label={t("project.overview")}
                      onClick={onOpenProjects}
                    />
                  ) : null}
                </RailGroup>
              ) : null}
              {isLoading ? (
                <SessionListSkeleton />
              ) : isError ? (
                <SessionListError onRefetch={onRefetch} />
              ) : (
                <>
                  {showPinnedGroup ? (
                    <Collapsible asChild open={Boolean(draggingSessionID) || !pinnedCollapsed}>
                      <SidebarGroup
                        className="rounded-md px-2 pt-2 pb-0"
                        data-session-drop-target={draggingSessionID ? "pinned" : undefined}
                      >
                        <CollapsibleSessionGroupLabel
                          activity={pinnedCollapsed
                            ? sessionGroupActivity(pinnedSessions, runningTurns, turnPhases, completedSessions, attentionSessions)
                            : undefined}
                          collapsed={draggingSessionID ? false : pinnedCollapsed}
                          icon="pinned"
                          interactionDisabled={Boolean(draggingSessionID)}
                          label={t("session.pinned")}
                          onToggle={() => toggleGroupCollapsed("pinned")}
                        />
                        <CollapsibleContent
                          className={cn(
                            "pudding-session-group-content",
                            draggingSessionID ? "overflow-visible" : "overflow-hidden",
                          )}
                        >
                          <SidebarGroupContent className="pt-0.5">
                            <SessionItems
                              scheduledTaskCounts={scheduledTaskCounts}
                              archivePending={archivePending}
                              hasProjects={projects.length > 0}
                              pendingPlacements={pendingPlacements}
                              selectedSessionID={selectedSessionID}
                              sessions={pinnedSessions}
                              showEmptyState={false}
                              draggingSessionID={draggingSessionID}
                              dropIndex={dragTarget?.kind === "pinned" ? dragTarget.indicatorIndex : null}
                              showEmptyDropTarget={Boolean(draggingSessionID && pinnedSessions.length === 0)}
                              onArchive={onArchive}
                              onOpenSplit={onOpenSplit}
                              onOpenProjectPicker={setProjectPickerSessionID}
                              onDirectories={setDirectoriesSessionID}
                              onCommandApprovals={setCommandApprovalsSessionID}
                              onExternalAgents={setExternalAgentsSessionID}
                              onAppGrants={setAppGrantsSessionID}
                              onPinChange={onPinChange}
                              onProjectChange={onProjectChange}
                              onPointerDragCancel={clearDragState}
                              onPointerDragEnd={handlePointerDrop}
                              onPointerDragMove={handlePointerDragMove}
                              onPointerDragStart={handlePointerDragStart}
                              onRename={onRename}
                              onSelect={onSelect}
                            />
                          </SidebarGroupContent>
                        </CollapsibleContent>
                      </SidebarGroup>
                    </Collapsible>
                  ) : null}
                  <div className="flex flex-col gap-0.5 rounded-md">
                    {sessions.length === 0 && projects.length === 0 ? (
                      <SessionEmptyState />
                    ) : chatSessions.length > 0 || recentDropEnabled ? (
                      <Collapsible asChild open={recentDropEnabled || !chatCollapsed}>
                        <SidebarGroup className="rounded-md px-2 pt-2 pb-0">
                          <CollapsibleSessionGroupLabel
                            activity={chatCollapsed
                              ? sessionGroupActivity(chatSessions, runningTurns, turnPhases, completedSessions, attentionSessions)
                              : undefined}
                            collapsed={recentDropEnabled ? false : chatCollapsed}
                            icon="chat"
                            interactionDisabled={Boolean(draggingSessionID)}
                            label={t("session.chats")}
                            onToggle={() => toggleGroupCollapsed("chat")}
                          />
                          <CollapsibleContent className="pudding-session-group-content overflow-hidden">
                            <SidebarGroupContent
                              className={cn(
                                "rounded-md pt-0.5",
                                recentDropEnabled && "min-h-8",
                                dragTarget?.kind === "recent" &&
                                  "pudding-session-drop-row pudding-session-drop-row-active",
                              )}
                              data-session-drop-target={recentDropEnabled ? "recent" : undefined}
                            >
                              <SessionItems
                                scheduledTaskCounts={scheduledTaskCounts}
                                archivePending={archivePending}
                                hasProjects={projects.length > 0}
                                pendingPlacements={pendingPlacements}
                                selectedSessionID={selectedSessionID}
                                sessions={chatSessions}
                                showEmptyState={sessions.length === 0}
                                draggingSessionID={draggingSessionID}
                                dropIndex={null}
                                showEmptyDropTarget={Boolean(recentDropEnabled && chatSessions.length === 0)}
                                onArchive={onArchive}
                                onOpenSplit={onOpenSplit}
                                onOpenProjectPicker={setProjectPickerSessionID}
                                onDirectories={setDirectoriesSessionID}
                                onCommandApprovals={setCommandApprovalsSessionID}
                                onExternalAgents={setExternalAgentsSessionID}
                                onAppGrants={setAppGrantsSessionID}
                                onPinChange={onPinChange}
                                onProjectChange={onProjectChange}
                                onPointerDragCancel={clearDragState}
                                onPointerDragEnd={handlePointerDrop}
                                onPointerDragMove={handlePointerDragMove}
                                onPointerDragStart={handlePointerDragStart}
                                onRename={onRename}
                                onSelect={onSelect}
                              />
                            </SidebarGroupContent>
                          </CollapsibleContent>
                        </SidebarGroup>
                      </Collapsible>
                    ) : null}
                    {projectGroups.length > 0 ? (
                      <Collapsible open={Boolean(draggingSessionID) || !projectsCollapsed}>
                        <ProjectSortHeader
                          activity={projectsCollapsed ? sessionGroupActivity(unpinnedSessions.filter(session => Boolean(session.projectID)), runningTurns, turnPhases, completedSessions, attentionSessions) : undefined}
                          collapsed={draggingSessionID ? false : projectsCollapsed}
                          interactionDisabled={Boolean(draggingSessionID)}
                          mode={projectSortMode}
                          onCreateProject={capabilities.configuration && capabilities.nativeActions ? onCreateProject : undefined}
                          onModeChange={changeProjectSortMode}
                          onToggle={() => toggleGroupCollapsed("projects")}
                        />
                        <CollapsibleContent
                          className="pudding-session-group-content overflow-hidden"
                          style={draggingProjectKey ? { overflow: "visible" } : undefined}
                        >
                          <div
                            className="relative flex flex-col gap-0.5 py-0.5"
                            onDragLeave={handleProjectDragLeave}
                            onDragOver={handleProjectDragOver}
                            onDrop={handleProjectDrop}
                          >
                            {projectDropTarget ? (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute right-3 left-3 z-20 h-0 overflow-visible"
                                style={{ top: projectDropTarget.top }}
                              >
                                <span className="absolute top-0 right-0 left-2 h-0.5 -translate-y-1/2 rounded-full bg-info" />
                                <span className="absolute top-0 left-0.5 size-2.5 -translate-y-1/2 rounded-full border-2 border-info bg-sidebar" />
                              </span>
                            ) : null}
                            {projectGroups.map((group) => {
                              const projectCollapsed = collapsedGroups.has(`project:${group.key}`);
                              const hasSessions = group.sessions.length > 0;
                              const isDraggedSessionSourceProject = Boolean(
                                draggedSession &&
                                !draggedSession.pinned &&
                                group.project &&
                                draggedSession.projectID === group.project.id,
                              );
                              const projectDropEnabled = Boolean(
                                draggedSession &&
                                !draggedSessionRunning &&
                                group.project &&
                                (draggedSession.pinned || draggedSession.projectID !== group.project.id),
                              );
                              const projectDropActive = Boolean(
                                dragTarget?.kind === "project" &&
                                dragTarget.projectID === group.project?.id,
                              );
                              return (
                                <Collapsible
                                  key={group.key}
                                  asChild
                                  open={draggingProjectKey ? false : !projectCollapsed}
                                >
                                  <SidebarGroup
                                    className={cn(
                                      "rounded-md px-2 py-0",
                                      projectDropActive && "pudding-session-drop-project-active",
                                    )}
                                    data-project-group-key={group.key}
                                    data-session-drop-target={projectDropEnabled ? "project" : undefined}
                                    data-session-project-id={projectDropEnabled ? group.project?.id : undefined}
                                  >
                                    <div className="rounded-md">
                                      <CollapsibleSessionGroupLabel
                                        active={draftActive && draftProjectID === group.projectID}
                                        activity={projectCollapsed
                                          ? sessionGroupActivity(group.sessions, runningTurns, turnPhases, completedSessions, attentionSessions)
                                          : undefined}
                                        actions={group.project && capabilities.configuration && capabilities.nativeActions ? (
                                          <RailProjectActionsMenu
                                            homeDirectory={homeDirectory}
                                            project={group.project}
                                            token={token}
                                          />
                                        ) : undefined}
                                        collapsed={projectCollapsed}
                                        dropTargetActive={projectDropActive}
                                        interactionDisabled={isDraggedSessionSourceProject}
                                        icon="project"
                                        label={group.label}
                                        reorderable={projectSortMode === "custom"}
                                        dragging={draggingProjectKey === group.key}
                                        actionLabel={t("session.create")}
                                        onAction={group.projectID ? () => onCreateProjectSession(group.projectID!) : undefined}
                                        onDragEnd={clearProjectDragState}
                                        onDragStart={(event) => handleProjectDragStart(event, group.key)}
                                        onToggle={() => toggleGroupCollapsed(`project:${group.key}`)}
                                      />
                                    </div>
                                    {hasSessions ? (
                                      <CollapsibleContent className="pudding-session-group-content overflow-hidden">
                                        <SidebarGroupContent className="pt-0.5">
                                          <SessionItems
                                            scheduledTaskCounts={scheduledTaskCounts}
                                            archivePending={archivePending}
                                            hasProjects={projects.length > 0}
                                            pendingPlacements={pendingPlacements}
                                            selectedSessionID={selectedSessionID}
                                            sessions={group.sessions}
                                            showEmptyState={false}
                                            draggingSessionID={draggingSessionID}
                                            dropIndex={null}
                                            showEmptyDropTarget={false}
                                            onArchive={onArchive}
                                            onOpenSplit={onOpenSplit}
                                            onOpenProjectPicker={setProjectPickerSessionID}
                                            onDirectories={setDirectoriesSessionID}
                                            onCommandApprovals={setCommandApprovalsSessionID}
                                            onExternalAgents={setExternalAgentsSessionID}
                                            onAppGrants={setAppGrantsSessionID}
                                            onPinChange={onPinChange}
                                            onProjectChange={onProjectChange}
                                            onPointerDragCancel={clearDragState}
                                            onPointerDragEnd={handlePointerDrop}
                                            onPointerDragMove={handlePointerDragMove}
                                            onPointerDragStart={handlePointerDragStart}
                                            onRename={onRename}
                                            onSelect={onSelect}
                                          />
                                        </SidebarGroupContent>
                                      </CollapsibleContent>
                                    ) : null}
                                  </SidebarGroup>
                                </Collapsible>
                              );
                            })}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    ) : null}
                  </div>
                </>
              )}
            </div>
            {dragPreview ? (
              <SessionDragPreview
                point={dragPreviewPointRef.current}
                preview={dragPreview}
                previewRef={dragPreviewRef}
              />
            ) : null}
          </RailPanelContent>
          {capabilities.nativeActions && capabilities.configuration && projectFolderDrop.active ? (
            <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center bg-info/[0.055] px-4 text-center text-sm font-medium text-info backdrop-blur-[1px] dark:bg-info/[0.08]">
              <span className="rounded-full bg-background/90 px-3 py-2 shadow-sm ring-1 ring-border/80">
                {t("project.folderDropCreateHint")}
              </span>
            </div>
          ) : null}
        </Sidebar>
        <SessionProjectPickerDialog
          open={capabilities.sessionManagement && Boolean(projectPickerSessionID)}
          pending={Boolean(projectPickerSession && (pendingPlacements.includes(projectPickerSession.id) || isSessionTurnRunning(projectPickerSession, runningTurns, turnPhases)))}
          projects={projects}
          session={projectPickerSession}
          onOpenChange={(open) => {
            if (!open) {
              setProjectPickerSessionID(null);
            }
          }}
          onSelect={(projectID) => {
            if (!capabilities.sessionManagement || !projectPickerSessionID) {
              return Promise.resolve();
            }
            return onProjectChange(projectPickerSessionID, projectID);
          }}
        />
        {capabilities.configuration && capabilities.sessionManagement && directoriesSessionID ? <SessionDirectoriesDialog key={directoriesSessionID} token={token} sessionID={directoriesSessionID} onClose={() => setDirectoriesSessionID(null)} /> : null}
        {capabilities.configuration && capabilities.sessionManagement && commandApprovalsSessionID ? <CommandApprovalsDialog key={commandApprovalsSessionID} token={token} sessionID={commandApprovalsSessionID} onClose={() => setCommandApprovalsSessionID(null)} /> : null}
        {capabilities.configuration && capabilities.sessionManagement && externalAgentsSessionID ? <ExternalAgentsDialog key={externalAgentsSessionID} token={token} sessionID={externalAgentsSessionID} onClose={() => setExternalAgentsSessionID(null)} /> : null}
        {capabilities.configuration && capabilities.sessionManagement && appGrantsSessionID ? <ComputerAppGrantsDialog key={appGrantsSessionID} token={token} sessionID={appGrantsSessionID} onClose={() => setAppGrantsSessionID(null)} /> : null}
      </SidebarProvider>
  );
}
