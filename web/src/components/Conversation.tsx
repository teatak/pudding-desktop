import { AssistantTaskList } from "@/components/assistant/AssistantTaskCard";
import { useAssistantTasks } from "@/hooks/useAssistantTasks";
import { useConversationSubmitError } from "@/hooks/useConversationSubmitError";
import { useChildSessions } from "@/hooks/useChildSessions";
import { Paperclip, Upload } from "@/components/icons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ComponentProps, type ReactNode } from "react";

import type { Session } from "@/api/client";
import { ChatColumn } from "@/components/ChatColumn";
import { Composer, type DroppedFilesBatch } from "@/components/Composer";
import { ConversationSearchBar } from "@/components/ConversationSearchBar";
import { Transcript } from "@/components/Transcript";
import { TranscriptErrorBoundary } from "@/components/transcript/TranscriptErrorBoundary";
import { TranscriptSelectionAction } from "@/components/transcript/TranscriptSelectionAction";
import { useConversationPresentation } from "@/studio/ConversationFrame";
import type { TranscriptSearchState } from "@/components/transcript/types";
import { ConversationActivity, type ConversationActivityPresentation } from "@/components/ConversationActivity";
import { ConversationActivityCard } from "@/components/ConversationActivityCard";
import { WorkspaceActivityPreview } from "@/components/WorkspaceActivityPreview";
import { useSessionWorkspaceVisible } from "@/hooks/useSessionWorkspacePresentation";
import type { WorkspaceArtifact } from "@/components/workspace/types";
import { useSessionWorkspaceArtifacts } from "@/hooks/useSessionWorkspaceArtifacts";
import { useScheduledTasks } from "@/lib/scheduledTasks";
import { dataTransferHasFiles, droppedLocalItemsFromDataTransfer } from "@/lib/localFolders";
import { dataTransferHasProjectReference, readProjectReferenceDrag } from "@/lib/projectReferences";
import { useRailCollapsed } from "@/state/railStore";
import { addProjectReferenceToSessionDraft, addStudioReferenceToSessionDraft, useSessionDraftStore } from "@/state/sessionDraftStore";
import {
  mergeWorkspaceTabOrder,
  useWorkspaceTabOrder,
  type WorkspaceTabKey,
} from "@/state/workspaceStore";

// 会话体:Transcript 的滚动视口始终铺满整列,Composer 作为底部浮层覆盖在其上。
// Composer 的实测高度通过 CSS 变量提供给 Transcript 的底部占位,因此输入区变高时
// 只改变 scrollHeight,不会再挤压滚动视口的 clientHeight。
export function Conversation({
  parentSessionID,
  searchFocusSignal,
  searchOpen,
  searchSlot,
  session,
  token,
  workspaceClosingWidth,
  workspaceOpening = false,
  active = true,
  live,
  composerOptions,
  renderEmptyState,
  onSearchOpenChange,
}: {
  parentSessionID?: string;
  searchFocusSignal: number;
  searchOpen: boolean;
  searchSlot: "primary" | "split" | `workspace:${string}`;
  session: Session;
  token: string;
  workspaceClosingWidth?: number;
  workspaceOpening?: boolean;
  active?: boolean;
  live?: { previewHost: HTMLDivElement | null };
  composerOptions?: Pick<ComponentProps<typeof Composer>, "autoFocus" | "assistantAppearance" | "assistantConversation" | "prepareSubmission" | "onReferenceRemoved" | "onSubmitted">;
  renderEmptyState?: (onChoosePrompt: (text: string) => void) => ReactNode;
  onSearchOpenChange: (open: boolean) => void;
}) {
  const childrenQuery = useChildSessions(token, session.id, !parentSessionID, session.running);
  const children = childrenQuery.data?.children || [];
  const { error: submitError, report: handleSubmitError } = useConversationSubmitError(token, session.id);
  const [submitSignal, setSubmitSignal] = useState(0);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const quoteSelection = useCallback((selectedText: string) => {
    addStudioReferenceToSessionDraft(session.id, { kind: "transcript", selectedText });
    setComposerFocusSignal(signal => signal + 1);
  }, [session.id]);
  const choosePrompt = useCallback((text: string) => {
    const drafts = useSessionDraftStore.getState();
    const current = drafts.ensure(session.id).text;
    drafts.setText(session.id, current ? `${current}\n${text}` : text);
    setComposerFocusSignal(signal => signal + 1);
  }, [session.id]);
  const [dragMode, setDragMode] = useState<"files" | "project_reference" | null>(null);
  const [droppedFiles, setDroppedFiles] = useState<DroppedFilesBatch | null>(null);
  const [activityPresentation, setActivityPresentation] = useState<ConversationActivityPresentation>("toolbar");
  const floating = useConversationPresentation();
  const assistantAppearance = floating ? undefined : composerOptions?.assistantAppearance;
  const revealHistory = floating?.revealHistory;
  useLayoutEffect(() => {
    if (searchOpen) revealHistory?.(session.id);
  }, [searchOpen, searchFocusSignal, session.id, revealHistory]);
  const fullHistory = !floating || floating.mode === "full";
  const [historyRendered, setHistoryRendered] = useState(fullHistory);
  useEffect(() => {
    if (fullHistory) setHistoryRendered(true);
    else {
      const timer = setTimeout(() => setHistoryRendered(false), 260);
      return () => clearTimeout(timer);
    }
  }, [fullHistory]);
  const [searchState, setSearchState] = useState<TranscriptSearchState>({ terms: [] });
  const droppedFilesNonceRef = useRef(0);
  const conversationRef = useRef<HTMLDivElement | null>(null);
  const composerOverlayRef = useRef<HTMLDivElement | null>(null);
  const railCollapsed = useRailCollapsed();
  const workspaceOpen = useSessionWorkspaceVisible(session.id);
  const activityRailExiting = workspaceOpen && workspaceOpening;
  const workspaceArtifacts = useSessionWorkspaceArtifacts(session.id, token, !workspaceOpen);
  const scheduledTasksQuery = useScheduledTasks(token);
  const scheduledTasks = (scheduledTasksQuery.data?.tasks || []).filter(
    (task) => task.sessionID === session.id && task.state !== "deleted",
  );
  const workspaceTabOrder = useWorkspaceTabOrder(session.id);
  const orderedWorkspaceArtifacts = useMemo(
    () => orderWorkspaceArtifacts(workspaceArtifacts, workspaceTabOrder),
    [workspaceArtifacts, workspaceTabOrder],
  );
  const activeChildren = useMemo(() => children.filter((child) => !child.archivedAt), [children]);
  const assistantTasks = useAssistantTasks(token, session.id, Boolean(composerOptions?.assistantConversation && active && !floating && (!workspaceOpen || activityRailExiting)));
  const assignedTasks = assistantTasks.data?.tasks ?? [];
  const showAssistantTask = composerOptions?.assistantConversation && (!workspaceOpen || activityRailExiting) && Boolean(assignedTasks.length || assistantTasks.isError);
  const showTasks = (!workspaceOpen || activityRailExiting) && (scheduledTasks.length > 0 || (!parentSessionID && activeChildren.length > 0));
  const showArtifacts = (!workspaceOpen || activityRailExiting) && orderedWorkspaceArtifacts.length > 0;
  // The overview owns task and artifact cards while this session's workspace is open.
  // Wide cards share space with the centered reading column. At smaller widths,
  // the toolbar previews the same list without reserving space in the transcript.
  // Execution previews use the same width breakpoint without reserving a rail.
  const showActivityRail = !floating && (showTasks || showArtifacts || showAssistantTask);
  const activityCardProps = {
    sessionID: session.id,
    token,
    assistantTask: showAssistantTask ? <AssistantTaskList token={token} tasks={assignedTasks} error={assistantTasks.isError} onRetry={() => void assistantTasks.refetch()} /> : undefined,
    artifacts: showArtifacts ? orderedWorkspaceArtifacts : [],
    children: showTasks && !parentSessionID ? activeChildren : [],
    scheduledTasks: showTasks ? scheduledTasks : [],
  };
  const handleSubmitStart = useCallback(() => {
    setSubmitSignal((signal) => signal + 1);
  }, []);
  useLayoutEffect(() => {
    const conversation = conversationRef.current;
    const composerOverlay = composerOverlayRef.current;
    if (!conversation || !composerOverlay) {
      return;
    }
    let currentHeight = -1;
    const updateComposerInset = (entry?: ResizeObserverEntry) => {
      const nextHeight = Math.ceil(
        entry?.borderBoxSize[0]?.blockSize ?? composerOverlay.offsetHeight,
      );
      if (currentHeight === nextHeight) {
        return;
      }
      currentHeight = nextHeight;
      conversation.style.setProperty("--pudding-composer-overlay-height", `${nextHeight}px`);
    };
    updateComposerInset();
    const observer = new ResizeObserver(([entry]) => updateComposerInset(entry));
    observer.observe(composerOverlay, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const conversation = conversationRef.current;
    // Keep the wide cards in place while they fade out.
    if (!conversation || activityRailExiting) {
      return;
    }
    const updateActivityRailFit = (entry?: ResizeObserverEntry) => {
      // Studio moves the portal into its column after child layout effects.
      // Read inherited tokens when measuring, once the element is connected.
      const style = getComputedStyle(conversation);
      const minimumWidth = Number.parseFloat(style.getPropertyValue("--pudding-activity-rail-min-width"));
      const activityWidth = workspaceClosingWidth ?? entry?.borderBoxSize[0]?.inlineSize ?? conversation.clientWidth;
      setActivityPresentation(activityWidth >= minimumWidth ? "wide" : "toolbar");
    };
    // 切换会话及父布局恢复侧栏后，在绘制前同步选择形态，避免沿用旧宽度。
    updateActivityRailFit();
    const observer = new ResizeObserver(([entry]) => updateActivityRailFit(entry));
    observer.observe(conversation, { box: "border-box" });
    return () => observer.disconnect();
  }, [session.id, railCollapsed, workspaceClosingWidth, activityRailExiting]);

  const resetDragState = useCallback(() => {
    setDragMode(null);
  }, []);

  useEffect(() => {
    window.addEventListener("dragend", resetDragState);
    window.addEventListener("drop", resetDragState);
    window.addEventListener("blur", resetDragState);
    return () => {
      window.removeEventListener("dragend", resetDragState);
      window.removeEventListener("drop", resetDragState);
      window.removeEventListener("blur", resetDragState);
    };
  }, [resetDragState]);

  const handleDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    const mode = composerDragMode(event.dataTransfer);
    if (!mode) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setDragMode(mode);
  }, []);

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    const mode = composerDragMode(event.dataTransfer);
    if (!mode) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDragMode(mode);
  }, []);

  const handleDragLeave = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!composerDragMode(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const nextTarget = event.relatedTarget;
      if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
        return;
      }
      resetDragState();
    },
    [resetDragState],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!composerDragMode(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      resetDragState();
      const projectReference = readProjectReferenceDrag(event.dataTransfer);
      if (projectReference) {
        addProjectReferenceToSessionDraft(session.id, projectReference);
        return;
      }
      const dropped = droppedLocalItemsFromDataTransfer(event.dataTransfer);
      if (dropped.files.length > 0 || dropped.folderPaths.length > 0 || dropped.folderPathUnavailable) {
        droppedFilesNonceRef.current += 1;
        setDroppedFiles({ ...dropped, nonce: droppedFilesNonceRef.current });
      }
    },
    [resetDragState, session.id],
  );

  return (
    <div
      ref={conversationRef}
      className={
        "pudding-conversation relative flex min-h-0 flex-1 flex-col overflow-hidden [--pudding-composer-overlay-height:0px] [&.file-drop-target-active_.pudding-drop-overlay]:opacity-100 " +
        "bg-background" + (floating ? " pudding-floating-conversation" : "")
      }
      data-file-drop-target=""
      data-assistant-appearance={assistantAppearance ? "" : undefined}
      data-activity-rail={!workspaceOpen && showActivityRail ? activityPresentation : undefined}
      data-workspace-closing={workspaceClosingWidth !== undefined ? "" : undefined}
      data-pudding-drop-target="conversation"
      data-session-id={session.id}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div className="pudding-transcript-top-fade pointer-events-none absolute inset-x-0 top-0 z-20">
          <ChatColumn>
            <div className="h-6 bg-gradient-to-b from-background to-transparent" />
          </ChatColumn>
      </div>
      <div data-studio-conversation-history={floating ? "" : undefined}
        hidden={!!floating && !historyRendered}
        className={floating ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "contents"}>
        <TranscriptErrorBoundary key={`${searchSlot}:${session.id}`} sessionID={session.id}>
          <Transcript
            searchSlot={searchSlot}
            searchState={searchState}
            sessionID={session.id}
            sessionRunning={session.running}
            submitSignal={submitSignal}
            token={token}
            emptyState={renderEmptyState?.(choosePrompt)}
          />
        </TranscriptErrorBoundary>
      </div>
      {active && !live && fullHistory && (
        <TranscriptSelectionAction
          key={session.id}
          conversationRef={conversationRef}
          composerRef={composerOverlayRef}
          onQuote={quoteSelection}
        />
      )}
      {active && !floating && <>
        <ConversationActivity
          key={session.id}
          {...activityCardProps}
          live={live}
          presentation={activityPresentation}
          transition={activityRailExiting ? "exiting" : workspaceClosingWidth !== undefined ? "entering" : undefined}
        />
        <WorkspaceActivityPreview sessionID={session.id} enabled={Boolean(!live && showActivityRail && !workspaceOpen && activityPresentation === "toolbar")}>
          <ConversationActivityCard {...activityCardProps} preview />
        </WorkspaceActivityPreview>
      </>}
      <div
        ref={composerOverlayRef}
        data-conversation-composer
        className={floating ? "studio-conversation-composer pointer-events-none relative z-30 mt-auto min-h-0 shrink-0" : "pointer-events-none absolute inset-x-0 bottom-0 z-30"}
      >
          <Composer
            {...composerOptions}
            focusSignal={composerFocusSignal}
            autoFocus={composerOptions?.autoFocus ?? searchSlot === "primary"}
            assistantAppearance={assistantAppearance}
            portalMenus={!!floating}
            parentSessionID={parentSessionID}
            children={parentSessionID ? [] : children}
            droppedFiles={droppedFiles}
            submitError={submitError}
            token={token}
            session={session}
            onSubmitStart={handleSubmitStart}
            onSubmitError={handleSubmitError}
          />
      </div>
      <ConversationSearchBar
          focusSignal={searchFocusSignal}
          open={searchOpen}
          sessionID={session.id}
          token={token}
          onOpenChange={onSearchOpenChange}
          onSearchChange={setSearchState}
      />
      <ChatDropOverlay mode={dragMode} />
    </div>
  );
}

function orderWorkspaceArtifacts(
  artifacts: WorkspaceArtifact[],
  savedOrder: WorkspaceTabKey[],
) {
  const artifactByTabID = new Map<WorkspaceTabKey, WorkspaceArtifact>(
    artifacts.map((artifact) => [workspaceArtifactTabID(artifact), artifact]),
  );
  const orderedTabIDs = mergeWorkspaceTabOrder(savedOrder, [...artifactByTabID.keys()]);
  return orderedTabIDs.flatMap((tabID) => {
    const artifact = artifactByTabID.get(tabID);
    return artifact ? [artifact] : [];
  });
}

function workspaceArtifactTabID(artifact: WorkspaceArtifact) {
  return `${artifact.kind === "browser" ? "browser" : "studio"}:${artifact.resourceID}` as const;
}

function ChatDropOverlay({ mode }: { mode: "files" | "project_reference" | null }) {
  const Icon = mode === "project_reference" ? Paperclip : Upload;
  return (
    <div
      className={
        "pudding-drop-overlay pointer-events-none absolute inset-0 z-50 bg-info/[0.055] backdrop-blur-[1px] transition-opacity dark:bg-info/[0.08] " +
        (mode ? "opacity-100" : "opacity-0")
      }
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-background/90 text-info shadow-sm ring-1 ring-border/80">
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

function composerDragMode(dataTransfer: DataTransfer): "files" | "project_reference" | null {
  if (dataTransferHasProjectReference(dataTransfer)) {
    return "project_reference";
  }
  return dataTransferHasFiles(dataTransfer) ? "files" : null;
}
