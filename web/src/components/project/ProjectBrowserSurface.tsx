import { desktopBridge } from "@/lib/desktopBridge";
import { isPrimaryModifier } from "@/lib/keyboardShortcuts";
import { type ProjectFileDraft, UNTITLED_ROOT, getProjectFileDraft, hasUnsavedChanges, useProjectFileDrafts, putProjectFileDraft } from "@/state/projectFileDrafts";
import { fileManagerLabels } from "@/lib/fileManager";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { ActionFeedback, useActionFeedback } from "@/components/ActionFeedback";
import { copyText } from "@/lib/clipboard";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { toast } from "@/lib/notifications";

import {
  APIError,
  copyProjectEntry,
  createProjectEntry,
  createProjectFile,
  deleteProjectEntry,
  getProjectGitStatus,
  moveProjectEntry,
  renameProjectEntry,
  type ProjectSearchMatch,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { watchElectronProjectDirectories } from "@/desktop/projectFileWatcher";
import { useI18n } from "@/i18n";
import { openDesktopTerminal, revealDesktopPath } from "@/lib/desktopBridge";
import { layoutStorageKeys, projectSidebarLayout, resizeTargetMinimumSize } from "@/lib/layoutConstants";
import { readPanelPixelSize, savePanelPixelSize } from "@/lib/panelLayout";
import { turnFileChangeFullPath, turnFileChangeLabel, turnFileDiffChanges } from "@/lib/turnFileChanges";
import { cn } from "@/lib/utils";
import { openFilePreview, type FilePreview } from "@/state/filePreviewStore";
import { consumeProjectFileReveal, useProjectFileReveal } from "@/state/projectRevealStore";
import { addProjectReferenceToSessionDraft } from "@/state/sessionDraftStore";
import type { UIContextPart } from "@/state/uiContextStore";

import { ProjectSaveAsDialog, type SaveDestination, ProjectDeleteDialog, ProjectMoveDialog, ProjectNameDialog, ProjectUnsavedCloseDialog } from "./ProjectDialogs";
import { ProjectFileViewer } from "./ProjectFileViewer";
import type { ProjectEditorSelection } from "./ProjectEditor";
import { ProjectGitSection } from "./git/ProjectGitSection";
import { projectGitFileKey, showProjectGitRepository } from "./git/gitStatus";
import { emptyProjectGitUIState, type ProjectGitRepositoryState, type ProjectGitUIState } from "./git/types";
import { ProjectSidebar, type ProjectSidebarView } from "./ProjectSidebar";
import { ProjectSearch } from "./ProjectSearch";
import { ProjectTree } from "./ProjectTree";
import { hasDirectoryRows, projectDirectoryQuery, projectRootsQuery } from "./projectTreeRows";
import { projectBrowserError } from "./projectErrors";
import { projectAbsolutePath, projectParentPath, projectPathContains, projectSelectionKey, projectTabKey } from "./projectPaths";
import { resolveProjectFileReveal, type ProjectCursor, type ProjectEditorReveal } from "./projectReveal";
import { DROPPED_ROOT, isProjectGitCommitTab, isProjectGitDiffTab, isProjectGitTab, type ProjectEntryTarget, type ProjectSelection, type ProjectTreeReveal } from "./types";
import { useProjectWorkspace } from "./useProjectWorkspace";

type NameRequest =
  | { mode: "newFile" | "newFolder"; target: ProjectEntryTarget }
  | { mode: "rename"; target: ProjectEntryTarget };

type ResourceClipboard = { mode: "copy" | "cut"; sessionID: string; target: ProjectEntryTarget };
type ProjectSurfaceMode = "wide" | "compact" | "narrow";

const compactProjectWidth = 520;
const narrowProjectWidth = 420;

function resolveProjectSurfaceMode(width: number): ProjectSurfaceMode {
  if (width < narrowProjectWidth) return "narrow";
  if (width < compactProjectWidth) return "compact";
  return "wide";
}

export const ProjectBrowserSurface = memo(function ProjectBrowserSurface({
  active,
  activePreviewID,
  projectStateReady,
  sessionID,
  token,
  previewTabs,
  onActivatePreview,
  onClosePreviews,
  onDeactivatePreview,
  onVisibleContextChange,
}: {
  active: boolean;
  activePreviewID?: string;
  projectStateReady: boolean;
  sessionID: string;
  token: string;
  previewTabs: FilePreview[];
  onActivatePreview: (previewID: string) => void;
  onClosePreviews: (previewIDs: string[]) => void;
  onDeactivatePreview: () => void;
  onVisibleContextChange?: (context?: UIContextPart) => void;
}) {
  const { t } = useI18n();
  const fileManager = fileManagerLabels(t);
  const capabilities = useClientCapabilities();
  const queryClient = useQueryClient();
  const workspace = useProjectWorkspace(sessionID);
  const fileReveal = useProjectFileReveal(sessionID);
  const currentSessionIDRef = useRef(sessionID);
  currentSessionIDRef.current = sessionID;
  const [saveAs, setSaveAs] = useState<{ selection: ProjectSelection; cursor?: ProjectCursor; closeKeys?: string[] }>();
  const [nameRequest, setNameRequest] = useState<NameRequest>();
  const [deleteTarget, setDeleteTarget] = useState<ProjectEntryTarget>();
  const [pendingClose, setPendingClose] = useState<{ sessionID: string; keys: string[] }>();
  const pendingCloseKeys = pendingClose?.sessionID === sessionID ? pendingClose.keys : [];
  const fileDrafts = useProjectFileDrafts(state => state.drafts);
  const [editorReveal, setEditorReveal] = useState<ProjectEditorReveal>();
  const [treeReveal, setTreeReveal] = useState<ProjectTreeReveal>();
  const [resourceClipboard, setResourceClipboard] = useState<ResourceClipboard>();
  const feedback = useActionFeedback(sessionID);
  const [dragMoveRequest, setDragMoveRequest] = useState<{ destination: ProjectEntryTarget; source: ProjectEntryTarget }>();
  const [sidebar, setSidebar] = useState<{ sessionID: string; view: ProjectSidebarView }>({ sessionID, view: "files" });
  const sidebarView = sidebar.sessionID === sessionID ? sidebar.view : "files";
  const setSidebarView = (view: ProjectSidebarView) => setSidebar({ sessionID, view });
  const [gitBySession, setGitBySession] = useState<Record<string, ProjectGitUIState>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [surfaceMode, setSurfaceMode] = useState<ProjectSurfaceMode>("wide");
  const surfaceModeRef = useRef(surfaceMode);
  surfaceModeRef.current = surfaceMode;
  const [sidebarWidth] = useState(() => readPanelPixelSize(layoutStorageKeys.projectSidebarWidth,
    projectSidebarLayout.defaultWidthPx, projectSidebarLayout.minWidthPx, projectSidebarLayout.maxWidthPx));
  const sidebarPanelRef = useRef<PanelImperativeHandle>(null);
  const sidebarHandleRef = useRef<HTMLDivElement>(null);
  const preferredSidebarWidth = useRef(sidebarWidth);
  const sidebarInteractionWidth = useRef<number | undefined>(undefined);
  const [narrowPane, setNarrowPane] = useState<"tree" | "viewer">("tree");
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const searchRevealSerial = useRef(0);

  const beginSidebarResize = (clientX: number, clientY: number, pointerType = "mouse") => {
    const rect = sidebarHandleRef.current!.getBoundingClientRect();
    const targetSize = pointerType === "mouse" ? resizeTargetMinimumSize.fine : resizeTargetMinimumSize.coarse;
    // The splitter's hit target extends beyond its one-pixel DOM element.
    if (Math.abs(clientX - (rect.left + rect.width / 2)) <= Math.max(rect.width, targetSize) / 2
      && clientY >= rect.top && clientY <= rect.bottom) sidebarInteractionWidth.current = surfaceRef.current?.clientWidth;
  };

  const restoreSidebarWidth = () => {
    if (!active || !surfaceRef.current || surfaceRef.current.clientWidth < narrowProjectWidth) return;
    const panel = sidebarPanelRef.current;
    if (panel && Math.abs(panel.getSize().inPixels - preferredSidebarWidth.current) > 1) panel.resize(preferredSidebarWidth.current);
  };
  // Own pixel sizing here, including recovery from responsive compression.
  // Restoring in a later animation frame exposes the old percentage when the
  // retained workspace moves between the conversation and Studio hosts.
  useLayoutEffect(restoreSidebarWidth, [active, surfaceMode]);

  useLayoutEffect(() => {
    if (!active) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const measure = () => {
      const nextMode = resolveProjectSurfaceMode(surface.clientWidth);
      setSurfaceMode((current) => current === nextMode ? current : nextMode);
      if (nextMode === surfaceModeRef.current) restoreSidebarWidth();
    };
    measure();
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(surface);
    return () => {
      observer.disconnect();
    };
  }, [active]);

  const dirtyKeys = useMemo(() => new Set(Object.values(fileDrafts).filter(draft => draft.sessionID === sessionID && hasUnsavedChanges(draft)).map(projectSelectionKey)), [fileDrafts, sessionID]);
  const dirtyRootIDs = useMemo(() => new Set(workspace.tabs.flatMap((tab) => (
    !isProjectGitTab(tab) && dirtyKeys.has(projectSelectionKey(tab)) ? [tab.rootID] : []
  ))), [dirtyKeys, workspace.tabs]);
  const rootsQuery = useQuery({
    ...projectRootsQuery(token, sessionID),
    enabled: projectStateReady && (active || Boolean(fileReveal)) && Boolean(sessionID) && hasAPIAuthentication(token),
  });
  const roots = useMemo(
    () => (rootsQuery.data?.roots || []).map((root) => root.temporary ? { ...root, name: t("workspace.sessionFiles") } : root),
    [rootsQuery.data?.roots, t],
  );
  const activePreview = previewTabs.find((preview) => preview.id === activePreviewID);
  const activeTurnDiff = activePreview?.source === "turn-diff" ? activePreview : undefined;
  const previewOnly = (activePreview?.source === "image" || activePreview?.source === "local-file")
    && rootsQuery.data !== undefined && roots.every(root => root.temporary);
  const narrow = surfaceMode === "narrow";
  const compact = surfaceMode !== "wide";
  const activeTurnChanges = useMemo(
    () => turnFileDiffChanges(activeTurnDiff?.fileChanges || []),
    [activeTurnDiff?.fileChanges],
  );
  const activeTurnChange = activeTurnChanges.find(
    (change) => change.id === activeTurnDiff?.selectedFileChangeID,
  ) || activeTurnChanges[0];
  const activeTurnDiffSelection = useMemo(
    () => activeTurnChange
      ? resolveProjectFileReveal(roots, {
          relativePath: activeTurnChange.path,
          rootPath: activeTurnChange.rootPath,
          serial: 0,
          sessionID,
        })
      : undefined,
    [activeTurnChange?.id, activeTurnChange?.path, activeTurnChange?.rootPath, roots, sessionID],
  );
  const rootPaths = roots.map((root) => root.path);
  const rootWatchSignature = roots.map((root) => `${root.id}\0${root.path}`).join("\n");
  const gitRoots = roots;
  const gitQueries = useQueries({
    queries: gitRoots.map((root) => ({
      enabled: active && Boolean(sessionID) && hasAPIAuthentication(token),
      queryKey: queryKeys.projectGitStatus(sessionID, root.id),
      queryFn: () => getProjectGitStatus(token, sessionID, root.id),
      notifyOnChangeProps: ["data", "error"],
      refetchInterval: active ? 5_000 : false,
      refetchIntervalInBackground: false,
      retry: false,
      staleTime: 5_000,
    })),
  });
  const gitRepositories: ProjectGitRepositoryState[] = gitRoots.map((root, index) => ({
    // A failed background refresh must not replace the last successful status.
    error: gitQueries[index]?.data ? undefined : gitQueries[index]?.error,
    loading: gitQueries[index]?.isLoading || false,
    root,
    status: gitQueries[index]?.data,
  })).filter(showProjectGitRepository);
  // Keep observing the lone scratch directory while its sidebar is hidden so the first file can bring it back.
  const inspectScratch = !previewOnly && roots.length === 1 && roots[0].temporary;
  const scratchQueries = inspectScratch
    ? [{ ...projectDirectoryQuery(token, sessionID, roots[0].id, "."), enabled: active }]
    : [];
  const [scratchListing] = useQueries({ queries: scratchQueries });
  const hasSidebar = rootsQuery.isError || (roots.length > 0 && !inspectScratch)
    || hasDirectoryRows(scratchListing) || gitRepositories.length > 0;
  const singlePane = narrow || previewOnly || !hasSidebar;
  const pane = hasSidebar ? narrowPane : "viewer";
  const treeVisible = !singlePane || pane === "tree";
  const viewerVisible = !singlePane || pane === "viewer";
  const gitStatuses = new Map(gitRepositories.flatMap((repository) => (
    repository.status?.available
      ? repository.status.files.map((file) => [projectGitFileKey(repository.root.id, file.path), file] as const)
      : []
  )));
  const selectedAbsolutePath = useMemo(() => {
    if (activePreview || !workspace.selected || isProjectGitTab(workspace.selected)) return undefined;
    if (workspace.selected.externalHandle) return workspace.selected.path;
    const root = roots.find((candidate) => candidate.id === workspace.selected?.rootID);
    return root ? projectAbsolutePath(root.path, workspace.selected.path) : undefined;
  }, [activePreview, roots, workspace.selected]);
  const visibleContext = useMemo<UIContextPart>(() => {
    if (activeTurnChange) {
      return {
        type: "ui_context",
        surface: "project",
        resource: "project_diff",
        id: activeTurnChange.id,
        name: turnFileChangeLabel(activeTurnChange, activeTurnChanges),
        path: turnFileChangeFullPath(activeTurnChange),
        kind: activeTurnChange.kind,
      };
    }
    const selected = workspace.selected;
    if (!selected || selected.rootID === UNTITLED_ROOT || selected.rootID === DROPPED_ROOT) {
      return { type: "ui_context", surface: "project" };
    }
    const commit = isProjectGitCommitTab(selected);
    const diff = isProjectGitDiffTab(selected);
    return {
      type: "ui_context",
      surface: "project",
      resource: commit || diff ? "project_diff" : "project_file",
      id: projectSelectionKey(selected),
      name: commit ? `${selected.shortHash} · ${selected.subject}` : projectFileName(selected.path),
      path: selected.path,
      rootID: selected.rootID,
      kind: diff ? (selected.staged ? "staged" : "unstaged") : commit ? "commit" : undefined,
    };
  }, [activeTurnChange, activeTurnChanges, workspace.selected]);

  useEffect(() => {
    onVisibleContextChange?.(active ? visibleContext : undefined);
  }, [active, onVisibleContextChange, visibleContext]);

  useEffect(() => workspace.ensureRootExpanded(roots), [roots.length, sessionID]);
  useEffect(() => { if (rootsQuery.isSuccess) workspace.removeUnavailableRoots(roots); }, [roots.map((root) => root.id).join("\n"), rootsQuery.isSuccess, sessionID]);
  useEffect(() => {
    if (activeTurnDiffSelection) {
      workspace.expandTo(activeTurnDiffSelection);
    }
  }, [activeTurnDiffSelection?.path, activeTurnDiffSelection?.rootID]);
  useLayoutEffect(() => {
    if (narrow || previewOnly) setNarrowPane(activePreview || workspace.selected ? "viewer" : "tree");
  }, [activePreview?.id, activePreview?.openedAt, previewOnly, narrow, sessionID, workspace.activeKey]);
  useEffect(() => {
    setSaveAs(undefined);
    setEditorReveal(undefined);
    setNameRequest(undefined);
    setDeleteTarget(undefined);
    setPendingClose(undefined);
    setResourceClipboard((current) => current?.sessionID === sessionID ? current : undefined);
    setDragMoveRequest(undefined);
    setSidebarView("files");
    setSearchQuery("");
    setTreeReveal(undefined);
  }, [sessionID]);
  useEffect(() => {
    if (!active) return;
    const refreshGit = () => void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] });
    window.addEventListener("focus", refreshGit);
    return () => window.removeEventListener("focus", refreshGit);
  }, [active, queryClient, sessionID]);
  useEffect(() => {
    if (!active || rootPaths.length === 0) return;
    return watchElectronProjectDirectories(rootPaths, (change) => {
      const changedRoot = resolveWatchedProjectRoot(roots, change.path);
      if (!changedRoot) {
        void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project"] });
        return;
      }
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "tree", changedRoot.id] }),
        queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "file", changedRoot.id] }),
        queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git", "status", changedRoot.id] }),
        queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git", "diff", changedRoot.id] }),
        queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "search"] }),
      ]);
    });
  }, [active, queryClient, rootWatchSignature, sessionID]);
  useEffect(() => {
    if (!fileReveal || !projectStateReady) {
      return;
    }
    if (rootsQuery.isLoading || rootsQuery.isFetching) {
      return;
    }
    if (rootsQuery.isError) {
      toast.warning(t("project.browserLoadFailed"));
      return;
    }
    if (roots.length === 0) {
      if (fileReveal.fallback) {
        openFilePreview(fileReveal.fallback);
      } else {
        toast.warning(t("project.browserRevealUnavailable"));
      }
      consumeProjectFileReveal(sessionID, fileReveal.serial);
      return;
    }
    const selection = resolveProjectFileReveal(roots, fileReveal, workspace.tabs.filter(tab => !isProjectGitTab(tab)));
    if (selection && fileReveal.kind === "dir") {
      revealInTree(selection);
    } else if (selection) {
      onDeactivatePreview();
      workspace.openPreview(selection);
      setNarrowPane("viewer");
      setEditorReveal(fileReveal.anchor !== undefined || (fileReveal.line && fileReveal.line > 0) ? {
        anchor: fileReveal.anchor,
        column: fileReveal.column,
        endLine: fileReveal.endLine,
        key: projectSelectionKey(selection),
        line: fileReveal.line || 1,
        serial: fileReveal.serial,
      } : undefined);
    } else if (fileReveal.fallback) {
      openFilePreview(fileReveal.fallback);
    } else {
      toast.warning(t("project.browserRevealUnavailable"));
    }
    consumeProjectFileReveal(sessionID, fileReveal.serial);
  }, [fileReveal?.serial, projectStateReady, rootWatchSignature, rootsQuery.isError, rootsQuery.isFetching, rootsQuery.isLoading, sessionID]);

  const invalidateProject = (targetSessionID: string) => queryClient.invalidateQueries({ queryKey: ["session", targetSessionID, "project"] });
  const refreshGitRoots = async (targetSessionID: string, rootIDs: string[]) => {
    const gitRootIDs = new Set(gitRoots.map((root) => root.id));
    const uniqueRootIDs = Array.from(new Set(rootIDs)).filter((rootID) => gitRootIDs.has(rootID));
    const statuses = await Promise.all(uniqueRootIDs.map((rootID) => getProjectGitStatus(token, targetSessionID, rootID)));
    statuses.forEach((status) => queryClient.setQueryData(queryKeys.projectGitStatus(targetSessionID, status.rootID), status));
  };
  function newFile() {
    let index = 1;
    const selection = { rootID: UNTITLED_ROOT, path: "" };
    do {
      selection.path = `${t("project.untitled")}-${index++}`;
    } while (getProjectFileDraft(sessionID, selection));
    putProjectFileDraft(sessionID, selection, { baseRevision: "", baseContent: "", content: "" });
    onDeactivatePreview();
    setSidebarView("files");
    setNarrowPane("viewer");
    workspace.openPinned(selection);
  }

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!active || !surface) return;
    const handleNewFile = (event: Event) => {
      event.preventDefault();
      newFile();
    };
    surface.addEventListener("pudding:new-file", handleNewFile);
    return () => surface.removeEventListener("pudding:new-file", handleNewFile);
  });

  function showCreatedFile(entry: ProjectSelection) {
    onDeactivatePreview();
    setSearchQuery("");
    setSidebarView("files");
    setNarrowPane("viewer");
    setTreeReveal({ ...entry, sessionID, scrollOnly: true });
  }

  const nativeSave = capabilities.nativeActions ? desktopBridge()?.saveNewFile : undefined;
  type SaveRequest = { draft: ProjectFileDraft; cursor?: ProjectCursor; closeKeys?: string[] } & (
    | { destination: SaveDestination }
    | { pick: NonNullable<typeof nativeSave> }
  );
  const saveAsMutation = useMutation({
    mutationFn: async (request: SaveRequest) => {
      const { draft } = request;
      const destination = "pick" in request
        ? await request.pick({ sessionID: draft.sessionID, filename: draft.path + ".md", content: draft.content })
        : { kind: "workspace" as const, ...request.destination };
      if (destination.kind !== "workspace") return destination;
      const { rootID, parentPath, name } = destination;
      const entry = await createProjectFile(token, draft.sessionID, { rootID, parentPath, name, content: draft.content });
      return { kind: "workspace" as const, entry };
    },
    onSuccess: async (result, { draft, cursor, closeKeys }) => {
      if (result.kind === "canceled") return;
      if (result.kind === "exists") {
        toast.error(t("project.browserEntryExists"));
        return;
      }
      if (result.kind === "workspace") await invalidateProject(draft.sessionID);
      else toast.success(t("project.browserSaved"), { description: result.path });
      const current = getProjectFileDraft(draft.sessionID, draft);
      if (current?.id !== draft.id || current.content !== draft.content) return;
      if (currentSessionIDRef.current === draft.sessionID) setSaveAs(undefined);
      if (closeKeys || result.kind === "external") {
        discardAndClose(draft.sessionID, closeKeys ?? [projectSelectionKey(draft)]);
      } else {
        const { entry } = result;
        workspace.replaceUntitled(draft.sessionID, draft, entry);
        putProjectFileDraft(draft.sessionID, draft);
        if (currentSessionIDRef.current === draft.sessionID) {
          showCreatedFile(entry);
          if (cursor) setEditorReveal({ ...cursor, key: projectSelectionKey(entry), serial: ++searchRevealSerial.current, focus: true, source: true });
        }
      }
    },
    onError: error => toast.error(error instanceof APIError ? projectBrowserError(error, t) : t("project.saveFailed")),
  });

  function requestSaveAs(selection: ProjectSelection, cursor?: ProjectCursor, closeKeys?: string[]) {
    if (saveAsMutation.isPending) return;
    if (nativeSave) {
      const draft = getProjectFileDraft(sessionID, selection);
      if (draft) saveAsMutation.mutate({ draft, cursor, closeKeys, pick: nativeSave });
    } else {
      setSaveAs({ selection, cursor, closeKeys });
    }
  }

  const closingDirtyKeys = pendingCloseKeys.filter(key => dirtyKeys.has(key));
  const closingDraft = closingDirtyKeys.length === 1
    ? workspace.tabs.find(tab => tab.rootID === UNTITLED_ROOT && projectTabKey(tab) === closingDirtyKeys[0])
    : undefined;
  const createMutation = useMutation({
    mutationFn: ({ name, request, targetSessionID }: { name: string; request: NameRequest; targetSessionID: string }) => createProjectEntry(token, targetSessionID, {
      rootID: request.target.rootID,
      parentPath: request.target.path,
      name,
      type: request.mode === "newFolder" ? "dir" : "file",
    }),
    onSuccess: (entry, variables) => {
      if (currentSessionIDRef.current === variables.targetSessionID) {
        setNameRequest(undefined);
      }
      void invalidateProject(variables.targetSessionID);
      if (entry.type === "file") {
        workspace.openPinnedInSession(variables.targetSessionID, entry);
        if (currentSessionIDRef.current === variables.targetSessionID) {
          showCreatedFile(entry);
          setEditorReveal({ key: projectSelectionKey(entry), line: 1, serial: ++searchRevealSerial.current, focus: true });
        }
      }
    },
    onError: (error) => toast.error(projectBrowserError(error, t)),
  });
  const renameMutation = useMutation({
    mutationFn: ({ name, target, targetSessionID }: { name: string; target: ProjectEntryTarget; targetSessionID: string }) => renameProjectEntry(token, targetSessionID, {
      rootID: target.rootID,
      path: target.path,
      name,
    }),
    onSuccess: (entry, variables) => {
      workspace.renameUnderInSession(variables.targetSessionID, variables.target, entry.path);
      if (currentSessionIDRef.current === variables.targetSessionID) {
        setNameRequest(undefined);
      }
      void invalidateProject(variables.targetSessionID);
    },
    onError: (error) => toast.error(projectBrowserError(error, t)),
  });
  const deleteMutation = useMutation({
    mutationFn: ({ target, targetSessionID }: { closingKeys: string[]; target: ProjectEntryTarget; targetSessionID: string }) => deleteProjectEntry(token, targetSessionID, target.rootID, target.path),
    onSuccess: (_result, variables) => {
      discardAndClose(variables.targetSessionID, variables.closingKeys);
      if (currentSessionIDRef.current === variables.targetSessionID) {
        setDeleteTarget(undefined);
      }
      void invalidateProject(variables.targetSessionID);
    },
    onError: (error) => toast.error(projectBrowserError(error, t)),
  });
  const copyMutation = useMutation({
    mutationFn: ({ destination, source, targetSessionID, unique }: {
      destination: ProjectEntryTarget;
      open: boolean;
      source: ProjectEntryTarget;
      targetSessionID: string;
      unique: boolean;
    }) => copyProjectEntry(token, targetSessionID, {
      sourceRootID: source.rootID,
      sourcePath: source.path,
      targetRootID: destination.rootID,
      targetParentPath: destination.path,
      unique,
    }),
    onSuccess: (entry, variables) => {
      void invalidateProject(variables.targetSessionID);
      if (variables.open && entry.type === "file") workspace.openPinnedInSession(variables.targetSessionID, entry);
      feedback.show(t("project.browserCopyDone"));
    },
    onError: (error) => toast.error(projectBrowserError(error, t)),
  });
  const moveMutation = useMutation({
    mutationFn: ({ destination, source, targetSessionID }: {
      clearClipboard: boolean;
      destination: ProjectEntryTarget;
      fromDrag: boolean;
      source: ProjectEntryTarget;
      targetSessionID: string;
    }) => moveProjectEntry(token, targetSessionID, {
      sourceRootID: source.rootID,
      sourcePath: source.path,
      targetRootID: destination.rootID,
      targetParentPath: destination.path,
    }),
    onSuccess: async (entry, variables) => {
      workspace.moveUnderInSession(variables.targetSessionID, variables.source, entry);
      if (variables.clearClipboard) setResourceClipboard(undefined);
      if (variables.fromDrag) setDragMoveRequest(undefined);
      await invalidateProject(variables.targetSessionID);
      await refreshGitRoots(variables.targetSessionID, [variables.source.rootID, variables.destination.rootID]).catch(() => undefined);
      feedback.show(t("project.browserMoveDone"));
    },
    onError: (error) => toast.error(projectBrowserError(error, t)),
  });

  function activateRemainingPreviewAfterClose(targetSessionID: string, keys: string[]) {
    if (targetSessionID !== sessionID || activePreview || previewTabs.length === 0) return;
    const closing = new Set(keys);
    if (workspace.tabs.every((tab) => closing.has(projectTabKey(tab)))) {
      onActivatePreview(previewTabs[0].id);
    }
  }

  function discardAndClose(targetSessionID: string, keys: string[]) {
    if (keys.length === 0) return;
    for (const draft of Object.values(useProjectFileDrafts.getState().drafts)) {
      if (draft.sessionID === targetSessionID && keys.includes(projectSelectionKey(draft))) putProjectFileDraft(targetSessionID, draft);
    }
    if (targetSessionID === sessionID && editorReveal && keys.includes(editorReveal.key)) setEditorReveal(undefined);
    workspace.closeKeysInSession(targetSessionID, keys);
    activateRemainingPreviewAfterClose(targetSessionID, keys);
  }

  // A save can finish while the close confirmation is open.
  useEffect(() => {
    if (!pendingCloseKeys.length || closingDirtyKeys.length) return;
    setPendingClose(undefined);
    discardAndClose(sessionID, pendingCloseKeys);
  }, [pendingClose, sessionID, closingDirtyKeys.length]);

  const requestClose = (keys: string[]) => {
    if (keys.length === 0) return;
    const dirty = keys.filter((key) => dirtyKeys.has(key));
    if (dirty.length > 0) {
      setPendingClose({ sessionID, keys });
      return;
    }
    discardAndClose(sessionID, keys);
  };

  const requestRename = (target: ProjectEntryTarget) => {
    if (workspace.tabs.some((tab) => dirtyKeys.has(projectSelectionKey(tab)) && projectPathContains(target, tab))) {
      feedback.show(t("project.browserSaveBeforeRename"));
      return;
    }
    setNameRequest({ mode: "rename", target });
  };

  const hasDirtyUnder = (target: ProjectEntryTarget) => workspace.tabs.some(
    (tab) => dirtyKeys.has(projectSelectionKey(tab)) && projectPathContains(target, tab),
  );

  const copyEntry = (target: ProjectEntryTarget) => {
    setResourceClipboard({ mode: "copy", sessionID, target });
    feedback.show(t("project.browserCopiedEntry"));
  };

  const cutEntry = (target: ProjectEntryTarget) => {
    if (hasDirtyUnder(target)) {
      feedback.show(t("project.browserSaveBeforeMove"));
      return;
    }
    setResourceClipboard({ mode: "cut", sessionID, target });
    feedback.show(t("project.browserCutEntryReady"));
  };

  const pasteEntry = (destination: ProjectEntryTarget) => {
    if (!resourceClipboard || resourceClipboard.sessionID !== sessionID || destination.type !== "dir") return;
    const variables = { destination, source: resourceClipboard.target, targetSessionID: sessionID };
    if (resourceClipboard.mode === "cut") {
      if (hasDirtyUnder(resourceClipboard.target)) {
        feedback.show(t("project.browserSaveBeforeMove"));
        return;
      }
      moveMutation.mutate({ ...variables, clearClipboard: true, fromDrag: false });
    } else {
      copyMutation.mutate({ ...variables, open: false, unique: false });
    }
  };

  const duplicateEntry = (target: ProjectEntryTarget) => {
    const destination: ProjectEntryTarget = {
      name: projectParentPath(target.path),
      path: projectParentPath(target.path),
      rootID: target.rootID,
      type: "dir",
    };
    copyMutation.mutate({ destination, open: true, source: target, targetSessionID: sessionID, unique: true });
  };

  const moveEntry = (source: ProjectEntryTarget, destination: ProjectEntryTarget) => {
    if (hasDirtyUnder(source)) {
      feedback.show(t("project.browserSaveBeforeMove"));
      return;
    }
    setDragMoveRequest({ destination, source });
  };

  const revealEntry = (target: ProjectEntryTarget) => {
    const root = roots.find((candidate) => candidate.id === target.rootID);
    if (!root) return;
    void revealDesktopPath(projectAbsolutePath(root.path, target.path)).then((revealed) => {
      if (!revealed) toast.error(fileManager.revealFailed);
    });
  };

  const openEntryTerminal = (target: ProjectEntryTarget) => {
    const root = roots.find((candidate) => candidate.id === target.rootID);
    if (!root) return;
    const directory = target.type === "dir" ? target.path : projectParentPath(target.path);
    void openDesktopTerminal(projectAbsolutePath(root.path, directory)).then((opened) => {
      if (!opened) toast.error(t("project.openTerminalFailed"));
    });
  };

  const copyPath = (target: ProjectEntryTarget) => {
    void copyText(target.path).then(
      () => feedback.show(t("project.browserPathCopied")),
      () => toast.error(t("project.browserPathCopyFailed")),
    );
  };

  const copyAbsolutePath = (target: ProjectEntryTarget) => {
    const root = roots.find((candidate) => candidate.id === target.rootID);
    if (!root) {
      toast.error(t("project.browserPathCopyFailed"));
      return;
    }
    void copyText(projectAbsolutePath(root.path, target.path)).then(
      () => feedback.show(t("project.browserAbsolutePathCopied")),
      () => toast.error(t("project.browserPathCopyFailed")),
    );
  };

  const referenceEntry = (target: ProjectEntryTarget) => {
    const root = roots.find((candidate) => candidate.id === target.rootID);
    if (!root) {
      toast.error(t("project.browserPathCopyFailed"));
      return;
    }
    addProjectReferenceToSessionDraft(sessionID, {
      name: target.name,
      path: target.path,
      sourcePath: projectAbsolutePath(root.path, target.path),
      rootID: target.rootID,
      kind: target.type,
    });
  };

  const referenceSelection = (selection: ProjectSelection, range: ProjectEditorSelection) => {
    const root = roots.find((candidate) => candidate.id === selection.rootID);
    if (!root) {
      toast.error(t("project.browserPathCopyFailed"));
      return;
    }
    addProjectReferenceToSessionDraft(sessionID, {
      name: projectFileName(selection.path),
      path: selection.path,
      sourcePath: projectAbsolutePath(root.path, selection.path),
      rootID: selection.rootID,
      kind: "file",
      ...range,
    });
  };

  const openSearchMatch = (match: ProjectSearchMatch) => {
    const selection = { rootID: match.rootID, path: match.path };
    onDeactivatePreview();
    workspace.openPreview(selection);
    setNarrowPane("viewer");
    searchRevealSerial.current += 1;
    setEditorReveal({
      key: projectSelectionKey(selection),
      line: match.line,
      serial: searchRevealSerial.current,
    });
  };

  function revealInTree(selection: ProjectSelection) {
    // A clicked file can be newer than the cached listing (e.g. created by an
    // external editor). Refresh the tree so its reveal row can actually mount.
    void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "tree", selection.rootID] });
    workspace.expandTo(selection);
    setSearchQuery("");
    setSidebarView("files");
    setNarrowPane("tree");
    setTreeReveal({ ...selection, sessionID });
  }

  const namePending = (createMutation.isPending && createMutation.variables?.targetSessionID === sessionID)
    || (renameMutation.isPending && renameMutation.variables?.targetSessionID === sessionID);
  const deletePending = deleteMutation.isPending && deleteMutation.variables?.targetSessionID === sessionID;
  const gitChangeCount = gitRepositories.reduce((count, repository) => count + (repository.status?.fileCount || 0), 0);
  const projectSidebar = (
    <ProjectSidebar
      activeView={sidebarView}
      files={(
        <ProjectSearch
          key={sessionID}
          active={active && treeVisible}
          query={searchQuery}
          roots={roots}
          sessionID={sessionID}
          token={token}
          onQueryChange={setSearchQuery}
          onOpen={openSearchMatch}
        >
          <ProjectTree
            active={active && treeVisible}
            canPaste={resourceClipboard?.sessionID === sessionID}
            error={rootsQuery.error}
            expandedKeys={workspace.expandedKeys}
            gitStatuses={gitStatuses}
            loading={rootsQuery.isLoading}
            roots={roots}
            reveal={treeReveal}
            selected={activePreview ? activeTurnDiffSelection : workspace.selected}
            sessionID={sessionID}
            token={token}
            onCopyAbsolutePath={copyAbsolutePath}
            onCopyEntry={copyEntry}
            onCopyPath={copyPath}
            newFile={nameRequest?.mode === "newFile" ? {
              target: nameRequest.target,
              pending: namePending,
              cancel: () => setNameRequest(undefined),
              submit: name => createMutation.mutate({ name, request: nameRequest, targetSessionID: sessionID }),
            } : undefined}
            onCreate={(target, type) => {
              if (type === "file") workspace.expandTo({ rootID: target.rootID, path: target.path === "." ? "new" : target.path + "/new" });
              setNameRequest({ mode: type === "dir" ? "newFolder" : "newFile", target });
            }}
            onCutEntry={cutEntry}
            onDelete={setDeleteTarget}
            onDuplicate={duplicateEntry}
            onMove={moveEntry}
            onOpenPinned={(selection) => {
              onDeactivatePreview();
              workspace.openPinned(selection);
              setNarrowPane("viewer");
            }}
            onOpenPreview={(selection) => {
              onDeactivatePreview();
              workspace.openPreview(selection);
              setNarrowPane("viewer");
            }}
            onOpenTerminal={capabilities.nativeActions ? openEntryTerminal : undefined}
            onPaste={pasteEntry}
            onReference={referenceEntry}
            onRename={requestRename}
            onRevealPath={capabilities.nativeActions ? revealEntry : undefined}
            onRevealed={(request) => setTreeReveal(current => current === request ? undefined : current)}
            onToggle={workspace.toggleDirectory}
          />
        </ProjectSearch>
      )}
      git={gitRepositories.length > 0 ? (
        <ProjectGitSection
          key={sessionID}
          active={active && treeVisible}
          uiState={gitBySession[sessionID] || emptyProjectGitUIState}
          onUIStateChange={(update) => setGitBySession((current) => ({ ...current, [sessionID]: update(current[sessionID] || emptyProjectGitUIState) }))}
          projectID={rootsQuery.data?.projectID}
          dirtyRootIDs={dirtyRootIDs}
          repositories={gitRepositories}
          sessionID={sessionID}
          token={token}
          onOpenCommit={(selection, pinned) => {
            onDeactivatePreview();
            workspace.openGitCommit(selection, pinned);
            setNarrowPane("viewer");
          }}
          onOpenDiff={(selection, pinned) => {
            onDeactivatePreview();
            workspace.openGitDiff(selection, pinned);
            setNarrowPane("viewer");
          }}
          onOpenFile={(selection, pinned) => {
            onDeactivatePreview();
            if (pinned) {
              workspace.openPinned(selection);
            } else {
              workspace.openPreview(selection);
            }
            setNarrowPane("viewer");
          }}
        />
      ) : undefined}
      gitChangeCount={gitChangeCount}
      onBackToFile={singlePane && treeVisible && (activePreview || workspace.selected) ? () => setNarrowPane("viewer") : undefined}
      onViewChange={setSidebarView}
    />
  );
  const projectViewer = (
    <ProjectFileViewer
      active={active && viewerVisible}
      activePreview={activePreview}
      activeTurnDiff={activeTurnDiff}
      activeTurnDiffSelection={activeTurnDiffSelection}
      absolutePath={selectedAbsolutePath}
      dirtyKeys={dirtyKeys}
      reveal={editorReveal}
      selection={activePreview ? undefined : workspace.selected}
      sessionID={sessionID}
      sidebarView={hasSidebar ? sidebarView : "files"}
      tabs={workspace.tabs}
      openFiles={workspace.openFiles}
      roots={roots}
      previewTabs={previewTabs}
      token={token}
      onActivate={(selection) => {
        onDeactivatePreview();
        workspace.activate(selection);
      }}
      onActivatePreview={onActivatePreview}
      onClosePreviews={onClosePreviews}
      onOpenPreview={(selection) => {
        onDeactivatePreview();
        workspace.openPreview(selection);
      }}
      onPin={workspace.pinTab}
      onPinInSession={workspace.openPinnedInSession}
      onMoveTab={workspace.moveTab}
      onReference={referenceSelection}
      onRequestClose={requestClose}
      onDropFile={selection => {
        onDeactivatePreview();
        workspace.openPinned(selection);
        setNarrowPane("viewer");
      }}
      onNewFile={newFile}
      onSaveAs={requestSaveAs}
      onReveal={revealInTree}
      onShowFiles={narrow && hasSidebar && !previewOnly ? () => setNarrowPane("tree") : undefined}
    />
  );
  return (
    <div
      ref={surfaceRef}
      tabIndex={-1}
      onKeyDownCapture={event => {
        if (active && !event.shiftKey && isPrimaryModifier(event) && event.key.toLowerCase() === "n") {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) newFile();
        }
      }}
      aria-hidden={!active}
      data-project-workspace
      className={cn("absolute inset-0 z-20 flex min-h-0 flex-col overflow-hidden bg-[var(--workspace-panel-background)] text-card-foreground", !active && "hidden")}
    >
      {/* Keep the viewer mounted so responsive layout changes preserve drafts and editor state. */}
      <ResizablePanelGroup
        className={cn("relative min-h-0 flex-1 overflow-hidden bg-[var(--workspace-panel-background)]", singlePane && "[&>[data-panel]]:absolute [&>[data-panel]]:inset-0")}
        disabled={singlePane}
        id="project-browser-layout"
        orientation="horizontal"
        resizeTargetMinimumSize={resizeTargetMinimumSize}
        onPointerDownCapture={(event) => { if (event.button === 0) beginSidebarResize(event.clientX, event.clientY, event.pointerType); }}
        onDoubleClickCapture={(event) => beginSidebarResize(event.clientX, event.clientY)}
        onLayoutChanged={(layout) => {
          const interactionWidth = sidebarInteractionWidth.current;
          sidebarInteractionWidth.current = undefined;
          // Only separator interactions set a preference. Window resizing and
          // the narrow single-pane layout must not overwrite it.
          if (!singlePane && interactionWidth && interactionWidth === surfaceRef.current?.clientWidth) {
            const pixels = (interactionWidth - sidebarHandleRef.current!.offsetWidth) * layout.tree / 100;
            preferredSidebarWidth.current = pixels;
            savePanelPixelSize(layoutStorageKeys.projectSidebarWidth, pixels);
          }
        }}
      >
        <ResizablePanel id="tree" hidden={!treeVisible} className="h-full min-w-0"
          panelRef={sidebarPanelRef} defaultSize={sidebarWidth}
          minSize={compact ? projectSidebarLayout.minWidthPx : 180} maxSize={projectSidebarLayout.maxWidthPx}>
          {projectSidebar}
        </ResizablePanel>
        <ResizableHandle elementRef={sidebarHandleRef} disabled={singlePane} className={cn("pudding-project-browser-resize-handle cursor-ew-resize bg-[var(--workspace-border)] transition-colors hover:bg-foreground/20 after:cursor-ew-resize", singlePane && "hidden")}
          onKeyDownCapture={(event) => {
            if (["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(event.key)) sidebarInteractionWidth.current = surfaceRef.current?.clientWidth;
          }} />
        <ResizablePanel id="viewer" hidden={!viewerVisible} className="h-full min-w-0" minSize={compact ? 240 : 280}>
          {projectViewer}
        </ResizablePanel>
      </ResizablePanelGroup>
      {feedback.message ? (
        <div className="pointer-events-none absolute bottom-2 left-3 z-30 rounded bg-background/90 px-2 py-0.5 shadow-sm backdrop-blur-sm border border-border/40">
          <ActionFeedback message={feedback.message} className="text-[10px]" />
        </div>
      ) : null}

      <ProjectNameDialog
        initialName={nameRequest?.mode === "rename" ? nameRequest.target.name : ""}
        mode={nameRequest?.mode === "rename" ? "rename" : "newFolder"}
        open={Boolean(nameRequest && nameRequest.mode !== "newFile")}
        pending={namePending}
        onOpenChange={(open) => !open && setNameRequest(undefined)}
        onSubmit={(name) => {
          if (!nameRequest) return;
          if (nameRequest.mode === "rename") {
            renameMutation.mutate({ name, target: nameRequest.target, targetSessionID: sessionID });
          } else {
            createMutation.mutate({ name, request: nameRequest, targetSessionID: sessionID });
          }
        }}
      />
      <ProjectDeleteDialog
        pending={deletePending}
        target={deleteTarget}
        onCancel={() => setDeleteTarget(undefined)}
        onConfirm={() => deleteTarget && deleteMutation.mutate({
          closingKeys: workspace.tabs.filter((tab) => projectPathContains(deleteTarget, tab)).map(projectTabKey),
          target: deleteTarget,
          targetSessionID: sessionID,
        })}
      />
      <ProjectMoveDialog
        destination={dragMoveRequest?.destination}
        pending={moveMutation.isPending && moveMutation.variables?.fromDrag === true}
        source={dragMoveRequest?.source}
        onCancel={() => setDragMoveRequest(undefined)}
        onConfirm={() => dragMoveRequest && moveMutation.mutate({
          clearClipboard: false,
          destination: dragMoveRequest.destination,
          fromDrag: true,
          source: dragMoveRequest.source,
          targetSessionID: sessionID,
        })}
      />
      {saveAs && <ProjectSaveAsDialog
        roots={roots}
        initialName={saveAs.selection.path}
        pending={saveAsMutation.isPending || rootsQuery.isLoading}
        onCancel={() => setSaveAs(undefined)}
        onSave={destination => {
          const draft = getProjectFileDraft(sessionID, saveAs.selection);
          if (draft) saveAsMutation.mutate({ draft, destination, cursor: saveAs.cursor, closeKeys: saveAs.closeKeys });
        }}
      />}
      <ProjectUnsavedCloseDialog
        onSave={closingDraft ? () => {
          requestSaveAs(closingDraft, undefined, pendingCloseKeys);
          setPendingClose(undefined);
        } : undefined}
        count={closingDirtyKeys.length}
        open={closingDirtyKeys.length > 0}
        onCancel={() => setPendingClose(undefined)}
        onDiscard={() => {
          discardAndClose(sessionID, pendingCloseKeys);
          setPendingClose(undefined);
        }}
      />
    </div>
  );
});

function projectFileName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function resolveWatchedProjectRoot(
  roots: Array<{ id: string; path: string }>,
  watchedPath: string,
) {
  const normalizedPath = watchedPath.replace(/\\/g, "/").replace(/\/+$/, "");
  return roots.find((root) => root.path.replace(/\\/g, "/").replace(/\/+$/, "") === normalizedPath);
}
