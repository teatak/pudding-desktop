import { useClientCapabilities } from "@/lib/clientCapabilities";
import { desktopBridge, type ProjectMediaResult } from "@/lib/desktopBridge";
import { droppedHandles, readDroppedFile, saveDroppedFile } from "./droppedFile";
import { dataTransferHasFiles, droppedLocalItemsFromDataTransfer } from "@/lib/localFolders";
import { dataTransferHasProjectEntry, readProjectEntryDrag } from "@/lib/projectReferences";
import { openFilePreview } from "@/state/filePreviewStore";
import { resolveProjectFileReveal } from "./projectReveal";
import { primaryShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";
import { copyText } from "@/lib/clipboard";
import { UNTITLED_ROOT, getProjectFileDraft, putProjectFileDraft, projectFileDraftKey, useProjectFileDrafts, type FileDraftContent } from "@/state/projectFileDrafts";
import { AppTooltip } from "@/components/AppTooltip";
import { ActionFeedback, useActionFeedback } from "@/components/ActionFeedback";
import type { ProjectBrowserRoot } from "@/api/client";
import { FilePreviewSurface } from "@/components/workspace/FilePreviewSurface";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Undo2, Redo2, Plus, AlertTriangle, Eye, FileCode2, FilePenLine, Folders, Save, Search, WrapText } from "@/components/icons";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { toast } from "@/lib/notifications";

import { APIError, getProjectEntry, getProjectFile, projectResourceURL, saveProjectFile, type ProjectFile } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { TurnFileDiffSurface } from "@/components/workspace/TurnFileDiffSurface";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { WorkspaceStartPage } from "@/components/workspace/WorkspaceStartPage";
import { useI18n } from "@/i18n";
import { watchElectronProjectFile } from "@/desktop/projectFileWatcher";
import { useMarkdownLink } from "./useMarkdownLink";
import { resolveProjectMarkdownLink } from "./projectMarkdownLinks";
import { languageFromPath } from "@/lib/fileLanguage";
import { formatBytes } from "@/lib/fileSize";
import type { FilePreview } from "@/state/filePreviewStore";

import { ProjectImagePreview } from "./ProjectImagePreview";
import { FilePlayback } from "./FilePlayback";
import { ProjectFileTabs } from "./ProjectFileTabs";
import { ProjectFileToolbar } from "./ProjectFileToolbar";
import { ProjectStartIllustration } from "./ProjectStartIllustration";
import type { ProjectHistory, ProjectEditorSelection } from "./ProjectEditor";
import { ProjectGitCommitDiffViewer } from "./git/ProjectGitCommitDiffViewer";
import { ProjectGitDiffViewer } from "./git/ProjectGitDiffViewer";
import { projectBrowserError } from "./projectErrors";
import { projectSelectionKey, projectTabKey } from "./projectPaths";
import { isProjectImagePath, isProjectPDFPath, isProjectSVGPath, isSystemFile, projectDataPreviewKind, projectMediaKind } from "./projectPreviewKinds";
import type { ProjectCursor, ProjectEditorReveal } from "./projectReveal";
import { DROPPED_ROOT, isProjectGitCommitTab, isProjectGitDiffTab, isProjectGitTab, type ProjectSelection, type ProjectTab } from "./types";

const ProjectEditor = lazy(() => import("./ProjectEditor").then((module) => ({ default: module.ProjectEditor })));
const ProjectDataPreview = lazy(() => import("./ProjectDataPreview").then((module) => ({ default: module.ProjectDataPreview })));
const MarkdownEditor = lazy(() => import("../markdown/MarkdownEditor").then((module) => ({ default: module.MarkdownEditor })));

type FileViewMode = "preview" | "source";

type FileDraft = FileDraftContent;

type SaveDraftRequest = {
  draftID: string;
  expectedRevision: string;
  target: ProjectSelection;
  targetSessionID: string;
  value: string;
};

export function ProjectFileViewer({
  active,
  activePreview,
  activeTurnDiff,
  activeTurnDiffSelection,
  absolutePath,
  dirtyKeys,
  reveal,
  selection,
  sessionID,
  sidebarView,
  tabs,
  openFiles,
  roots,
  previewTabs,
  token,
  onActivate,
  onActivatePreview,
  onClosePreviews,
  onOpenPreview,
  onPin,
  onPinInSession,
  onMoveTab,
  onReference,
  onRequestClose,
  onReveal,
  onDropFile,
  onNewFile,
  onSaveAs,
  onShowFiles,
}: {
  onDropFile: (selection: ProjectSelection) => void;
  onNewFile: () => void;
  onSaveAs: (selection: ProjectSelection, cursor: ProjectCursor) => void;
  active: boolean;
  activePreview?: FilePreview;
  activeTurnDiff?: Extract<FilePreview, { source: "turn-diff" }>;
  activeTurnDiffSelection?: ProjectSelection;
  absolutePath?: string;
  dirtyKeys: ReadonlySet<string>;
  reveal?: ProjectEditorReveal;
  selection?: ProjectTab;
  sessionID: string;
  sidebarView?: "files" | "git";
  tabs: ProjectTab[];
  openFiles: { sessionID: string; selection: ProjectSelection }[];
  roots: ProjectBrowserRoot[];
  previewTabs: FilePreview[];
  token: string;
  onActivate: (selection: ProjectTab) => void;
  onActivatePreview: (previewID: string) => void;
  onClosePreviews: (previewIDs: string[]) => void;
  onOpenPreview: (selection: ProjectSelection) => void;
  onPin: (selection: ProjectTab) => void;
  onPinInSession: (sessionID: string, selection: ProjectSelection) => void;
  onMoveTab: (activeID: string, overID: string) => void;
  onReference: (selection: ProjectSelection, range: ProjectEditorSelection) => void;
  onRequestClose: (keys: string[]) => void;
  onReveal: (selection: ProjectSelection) => void;
  onShowFiles?: () => void;
}) {
  const { t } = useI18n();
  const { nativeActions } = useClientCapabilities();
  function acceptDrop(event: DragEvent) {
    const transfer = event.dataTransfer;
    if (!dataTransferHasFiles(transfer) && !dataTransferHasProjectEntry(transfer)) return;
    event.preventDefault();
    event.stopPropagation();
    transfer.dropEffect = "copy";
  }

  async function dropFiles(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    const transfer = event.dataTransfer;
    const unsupported = () => toast.error(t("project.browserUnsupportedFile"));
    const entry = readProjectEntryDrag(transfer);
    if (entry) {
      if (entry.kind !== "file" || !roots.some(root => root.id === entry.rootID)) return unsupported();
      onDropFile({ rootID: entry.rootID, path: entry.path });
      return;
    }
    const { files, fileSourcePaths, folderPaths, folderPathUnavailable } = droppedLocalItemsFromDataTransfer(transfer);
    const handles = nativeActions ? droppedHandles(transfer) : undefined;
    if (!files.length || folderPaths.length || folderPathUnavailable) unsupported();
    for (const [index, file] of files.entries()) {
      const absolutePath = fileSourcePaths[index];
      const selection = absolutePath && resolveProjectFileReveal(roots, { absolutePath });
      if (selection) {
        onDropFile(selection);
        continue;
      }
      const path = absolutePath || file.name;
      if (projectMediaKind(path) || isSystemFile(path)) {
        openFilePreview({ sessionID, path, source: "local-file", size: file.size, dropped: file });
        continue;
      }
      if (isProjectImagePath(path)) {
        openFilePreview({ sessionID, path, source: "image", image: file });
        continue;
      }
      try {
        if (isProjectPDFPath(path)) {
          if (await file.slice(0, 5).text() !== "%PDF-") unsupported();
          else openFilePreview({ sessionID, path, source: "pdf", file });
          continue;
        }
        const handle = await handles?.get(absolutePath);
        if (handle?.kind === "file") {
          const externalHandle = handle as FileSystemFileHandle;
          const normalized = path.replaceAll("\\", "/");
          await readDroppedFile(externalHandle, normalized);
          onDropFile({ rootID: DROPPED_ROOT, path: normalized, externalHandle });
          continue;
        }
        if (file.size > 2 * 1024 * 1024) {
          toast.error(t("project.browserFileTooLarge"));
          continue;
        }
        const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        if (content.includes("\0")) unsupported();
        else openFilePreview({ sessionID, path, source: "read", content, lineStart: 1, lineStep: 1, truncated: false });
      } catch (error) {
        toast.error(error instanceof APIError ? projectBrowserError(error, t) : t(error instanceof TypeError ? "project.browserUnsupportedFile" : "project.browserFileUnavailable"));
      }
    }
  }

  const [requestedView, setRequestedView] = useState<{ sessionID: string; key: string; mode: FileViewMode }>();
  const gitDiffSelection = selection && isProjectGitDiffTab(selection) ? selection : undefined;
  const gitCommitSelection = selection && isProjectGitCommitTab(selection) ? selection : undefined;
  const fileSelection = selection && !isProjectGitTab(selection) ? selection : undefined;
  const openGitDiffTabs = useMemo(() => tabs.filter(isProjectGitDiffTab), [tabs]);
  const openGitCommitTabs = useMemo(() => tabs.filter(isProjectGitCommitTab), [tabs]);
  const openTurnDiffTabs = useMemo(
    () => previewTabs.filter((preview): preview is Extract<FilePreview, { source: "turn-diff" }> => preview.source === "turn-diff"),
    [previewTabs],
  );
  const openTurnDiffFile = (mode: FileViewMode) => {
    if (!activeTurnDiffSelection) return;
    setRequestedView({ sessionID, key: projectSelectionKey(activeTurnDiffSelection), mode });
    onOpenPreview(activeTurnDiffSelection);
  };
  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[var(--workspace-file-editor-background)]">
      <ProjectFileTabs
        active={selection}
        activePreviewID={activePreview?.id}
        dirtyKeys={dirtyKeys}
        leadingAction={onShowFiles ? (
          <button
            aria-label={t("project.browserFiles")}
            className="pudding-round-action mx-0.5 inline-flex size-7 items-center justify-center text-muted-foreground after:-inset-x-0.5 hover:bg-(--interactive-hover) hover:text-foreground"
            type="button"
            onClick={onShowFiles}
          >
            <Folders className="size-4" />
          </button>
        ) : undefined}
        tabs={tabs}
        roots={roots}
        previewTabs={previewTabs}
        onActivate={onActivate}
        onActivatePreview={onActivatePreview}
        onClosePreviews={onClosePreviews}
        onPin={onPin}
        onMoveTab={onMoveTab}
        onRequestClose={onRequestClose}
        onReveal={onReveal}
      />
      {openTurnDiffTabs.map((turnDiff) => {
        const selected = activeTurnDiff?.id === turnDiff.id;
        return (
          <div key={turnDiff.id} className="relative min-h-0 flex-1" hidden={!selected}>
            <TurnFileDiffSurface
              active={active && selected}
              preview={turnDiff}
              token={token}
              onOpenPreview={selected && activeTurnDiffSelection ? () => openTurnDiffFile("preview") : undefined}
              onOpenSource={selected && activeTurnDiffSelection ? () => openTurnDiffFile("source") : undefined}
            />
          </div>
        );
      })}
      {activePreview && activePreview.source !== "turn-diff" ? (
        <div className="relative min-h-0 flex-1"><FilePreviewSurface active={active} preview={activePreview} token={token} /></div>
      ) : null}

      {openGitDiffTabs.map((diffTab) => {
        const key = projectTabKey(diffTab);
        const selected = Boolean(!activePreview && gitDiffSelection && projectTabKey(gitDiffSelection) === key);
        return (
          <div
            key={key}
            className="relative min-h-0 flex-1 flex flex-col"
            hidden={!selected}
          >
            <ProjectGitDiffViewer
              active={active && selected}
              selection={diffTab}
              sessionID={sessionID}
              token={token}
            />
          </div>
        );
      })}

      {openGitCommitTabs.map((commitTab) => {
        const key = projectTabKey(commitTab);
        const selected = Boolean(!activePreview && gitCommitSelection && projectTabKey(gitCommitSelection) === key);
        return (
          <div
            key={key}
            className="relative min-h-0 flex-1 flex flex-col"
            hidden={!selected}
          >
            <ProjectGitCommitDiffViewer
              active={active && selected}
              selection={commitTab}
              sessionID={sessionID}
              token={token}
            />
          </div>
        );
      })}

      {!selection && !activePreview ? (
        <div className="absolute inset-0" onDragEnter={acceptDrop} onDragOver={acceptDrop} onDrop={dropFiles}
          onDoubleClick={sidebarView === "git" ? undefined : onNewFile}>
          <WorkspaceStartPage icon={<ProjectStartIllustration />} title={t(sidebarView === "git" ? "project.gitStartTitle" : "workspace.projectStartTitle")}>
            {sidebarView !== "git" && <Button variant="outline" className="rounded-full" aria-keyshortcuts={primaryShortcut("N").aria}
              onDoubleClick={event => event.stopPropagation()} onClick={event => { if (event.detail <= 1) onNewFile(); }}>
              <Plus />{t("project.browserNewFile")}<kbd className={shortcutKeycapClassName}>{primaryShortcut("N").label}</kbd>
            </Button>}
          </WorkspaceStartPage>
        </div>
      ) : null}
      <div className="min-h-0 flex-1" hidden={Boolean(activePreview || gitDiffSelection || gitCommitSelection || !fileSelection)}
        {...(fileSelection?.rootID === DROPPED_ROOT && !fileSelection.externalHandle
          ? { onDragEnter: acceptDrop, onDragOver: acceptDrop, onDrop: dropFiles }
          : {})}>
        {/* Keep visited editors attached to their open tab; closing a tab disposes its editor. */}
        {openFiles.map(({ sessionID: documentSessionID, selection: documentSelection }) => {
          const key = projectSelectionKey(documentSelection);
          const selected = documentSessionID === sessionID && key === (fileSelection && projectSelectionKey(fileSelection)) && !activePreview;
          if (documentSelection.rootID === UNTITLED_ROOT) {
            return <UntitledDocument key={`${documentSessionID}:${key}`} sessionID={documentSessionID}
              selection={documentSelection} visible={selected} active={active && selected} onSave={cursor => onSaveAs(documentSelection, cursor)} />;
          }
          if (!dirtyKeys.has(key) && (projectMediaKind(documentSelection.path) || isSystemFile(documentSelection.path))) {
            return active && selected && absolutePath ? (
              <ProjectFilePlayback key={`${sessionID}:${key}`} selection={documentSelection}
                absolutePath={absolutePath} sessionID={sessionID} token={token} />
            ) : null;
          }
          return <ProjectFileDocument
            key={`${documentSessionID}:${key}`}
            active={active && selected}
            accessAvailable={documentSessionID === sessionID && (Boolean(documentSelection.externalHandle) || roots.some(root => root.id === documentSelection.rootID))}
            visible={selected}
            absolutePath={selected ? absolutePath : undefined}
            selection={documentSelection}
            sessionID={documentSessionID}
            roots={documentSessionID === sessionID ? roots : []}
            token={token}
            reveal={documentSessionID === sessionID && reveal?.key === key ? reveal : undefined}
            requestedView={requestedView?.sessionID === documentSessionID && requestedView.key === key ? requestedView : undefined}
            onPin={() => onPinInSession(documentSessionID, documentSelection)}
            onReference={onReference}
          />;
        })}
      </div>
    </div>
  );
}

function ProjectFilePlayback({ absolutePath, selection, sessionID, token }: {
  absolutePath: string; selection: ProjectSelection; sessionID: string; token: string;
}) {
  const { t } = useI18n();
  const { rootID, path } = selection;
  const { nativeActions } = useClientCapabilities();
  const media = projectMediaKind(path);
  const openMedia = nativeActions && media ? desktopBridge()?.openProjectMedia : undefined;
  // Native playback checks the entry in the main process, off the renderer's
  // HTTP connection pool. Other previews still validate before offering OS actions.
  const entry = useQuery({
    queryKey: queryKeys.projectEntry(sessionID, rootID, path),
    queryFn: () => getProjectEntry(token, sessionID, rootID, path),
    enabled: !openMedia,
    retry: false,
  });
  const [revision, setRevision] = useState(0);
  const [local, setLocal] = useState<ProjectMediaResult | { reason: "failed" }>();
  useEffect(() => watchElectronProjectFile(absolutePath, () => {
    setRevision(value => value + 1);
    if (openMedia) setLocal(undefined);
    else void entry.refetch();
  }), [absolutePath, entry.refetch, openMedia]);
  useEffect(() => {
    if (!openMedia) return;
    // A URL belongs to this active preview only, even if the tab closes
    // while Core is resolving the file.
    let disposed = false;
    let url: string | undefined;
    void openMedia({ sessionID, rootID, path }).then(result => {
      if ("src" in result) {
        url = result.src;
        if (disposed) void desktopBridge()?.releaseLocalMedia?.(url);
      }
      if (!disposed) setLocal(result);
    }, () => {
      if (!disposed) setLocal({ reason: "failed" });
    });
    return () => {
      disposed = true;
      if (url) void desktopBridge()?.releaseLocalMedia?.(url);
    };
  }, [openMedia, sessionID, rootID, path, revision]);
  if (openMedia) {
    if (local && "reason" in local) {
      return <ProjectViewerStatus>{t({
        denied: "project.browserFileAccessDenied",
        unavailable: "project.browserFileUnavailable",
        unsupported: "project.browserUnsupportedFile",
        failed: "project.browserLoadFailed",
      }[local.reason])}</ProjectViewerStatus>;
    }
    return <FilePlayback key={revision} path={path} absolutePath={local && absolutePath} src={local?.src} />;
  }
  if (entry.isError) return <ProjectViewerStatus>{projectBrowserError(entry.error, t)}</ProjectViewerStatus>;
  if (entry.isPending) return <ProjectViewerStatus icon={<Spinner />}>{t("common.loading")}</ProjectViewerStatus>;
  if (entry.data.type !== "file") return <ProjectViewerStatus>{t("project.browserFileUnavailable")}</ProjectViewerStatus>;
  const url = media ? projectResourceURL(token, sessionID, rootID, path) : undefined;
  const src = url && revision ? `${url}${url.includes("?") ? "&" : "?"}v=${revision}` : url;
  return <FilePlayback key={revision} path={path} absolutePath={absolutePath} src={src} />;
}

function ProjectFileDocument({ active, accessAvailable, visible, absolutePath, selection, sessionID, roots, token, reveal, requestedView, onPin, onReference }: {
  active: boolean;
  accessAvailable: boolean;
  visible: boolean;
  absolutePath?: string;
  selection: ProjectSelection;
  sessionID: string;
  roots: ProjectBrowserRoot[];
  token: string;
  reveal?: ProjectEditorReveal;
  requestedView?: { mode: FileViewMode };
  onPin: () => void;
  onReference: (selection: ProjectSelection, range: ProjectEditorSelection) => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const draft = useProjectFileDrafts(state => state.drafts[projectFileDraftKey(sessionID, selection)]);
  const currentDraft = () => getProjectFileDraft(sessionID, selection);
  const updateDraft = (next: FileDraft | undefined) => putProjectFileDraft(sessionID, selection, next);
  const [viewMode, setViewMode] = useState<FileViewMode>(reveal?.source ? "source" : "preview");
  const visited = useRef(active);
  if (active) visited.current = true;
  const [resourceRevision, setResourceRevision] = useState(0);
  const selectionKey = projectSelectionKey(selection);
  const feedback = useActionFeedback(`${sessionID}:${selectionKey}`);
  const isImage = isProjectImagePath(selection.path);
  const isSVG = isProjectSVGPath(selection.path);
  const isPDF = isProjectPDFPath(selection.path);
  const isResourcePreview = isImage || isPDF;
  const dataPreviewKind = projectDataPreviewKind(selection.path);
  const fileQuery = useQuery({
    enabled: active && accessAvailable && (!isResourcePreview || isSVG),
    queryKey: queryKeys.projectFile(sessionID, selection.rootID, selection.path),
    queryFn: () => selection.externalHandle
      ? readDroppedFile(selection.externalHandle, selection.path)
      : getProjectFile(token, sessionID, selection.rootID, selection.path),
    retry: false,
    staleTime: 0,
  });
  const file = fileQuery.data;
  const content = draft?.content ?? file?.content ?? "";
  const dirty = Boolean(draft);
  const externalConflict = Boolean(draft?.externalRevision);
  const isMarkdown = file?.mime === "text/markdown" || /\.(?:md|markdown)$/i.test(file?.name || "");
  const supportsViewMode = isMarkdown || Boolean(dataPreviewKind) || isSVG;
  const fileViewMode = supportsViewMode ? viewMode : "source";
  const resourceURL = useMemo(() => {
    if (!isResourcePreview) return "";
    const url = projectResourceURL(token, sessionID, selection.rootID, selection.path);
    return `${url}${url.includes("?") ? "&" : "?"}v=${resourceRevision}`;
  }, [selection.path, selection.rootID, isResourcePreview, resourceRevision, sessionID, token]);

  useEffect(() => {
    if (!reveal || reveal.key !== selectionKey) {
      return;
    }
    setViewMode(reveal.source || dataPreviewKind || isSVG ? "source" : "preview");
  }, [dataPreviewKind, isSVG, reveal?.serial, selectionKey]);

  useEffect(() => {
    if (!active || !absolutePath) {
      return;
    }
    const refetch = () => {
      if (isResourcePreview) setResourceRevision((current) => current + 1);
      if (!isResourcePreview || isSVG) void fileQuery.refetch();
      if (!selection.externalHandle) void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] });
    };
    return watchElectronProjectFile(absolutePath, refetch);
  }, [absolutePath, active, isResourcePreview, isSVG, sessionID]);

  const openLink = useMarkdownLink({ current: selection, roots, sessionID, token });
  const imageSource = useCallback(async (path: string) => {
    const target = resolveProjectMarkdownLink(path, selection, roots);
    if (target.kind === "web") return target.url;
    if (target.kind !== "file" || !/\.(png|jpe?g|gif|webp)$/i.test(target.selection.path)) return undefined;
    return projectResourceURL(token, sessionID, target.selection.rootID, target.selection.path);
  }, [selection, roots, sessionID, token]);

  const saveMutation = useMutation({
    onMutate: (variables: SaveDraftRequest) => {
      const current = currentDraft();
      if (current?.id === variables.draftID) updateDraft({ ...current, submittedContent: variables.value });
    },
    mutationFn: ({ expectedRevision, target, targetSessionID, value }: SaveDraftRequest) => {
      if (selection.externalHandle) return saveDroppedFile(selection.externalHandle, target.path, value, expectedRevision);
      return saveProjectFile(token, targetSessionID, {
        rootID: target.rootID,
        path: target.path,
        content: value,
        expectedRevision,
      });
    },
    onSuccess: (saved, variables) => {
      const latest = getProjectFileDraft(variables.targetSessionID, variables.target);
      queryClient.setQueryData(queryKeys.projectFile(variables.targetSessionID, saved.rootID, saved.path), saved);
      if (!latest || latest.id !== variables.draftID) return;
      const latestContent = latest.content;
      if (!selection.externalHandle) void queryClient.invalidateQueries({ queryKey: ["session", variables.targetSessionID, "project", "git"] });
      if (isProjectSVGPath(saved.path)) setResourceRevision((current) => current + 1);
      updateDraft({ baseContent: saved.content, baseRevision: saved.revision, content: latestContent });
    },
    onError: async (error, variables) => {
      // A missing acknowledgement may follow a committed write. Read its result
      // before deciding that an edit back to the old base is clean.
      await fileQuery.refetch();
      if (error instanceof APIError && error.code === "project_file_revision_conflict") {
        return;
      }
      toast.error(selection.externalHandle && !(error instanceof APIError) ? t("project.saveFailed") : projectBrowserError(error, t), {
        id: `project-file-save-${JSON.stringify([variables.targetSessionID, variables.target.rootID, variables.target.path])}`,
        description: variables.target.path,
      });
    },
  });

  useEffect(() => {
    if (!active || !accessAvailable || !file || fileQuery.isFetching || fileQuery.isError || saveMutation.isPending) return;
    const existing = currentDraft();
    if (!existing || existing.content === file.content) {
      updateDraft(undefined);
      return;
    }
    if (existing.submittedContent === file.content) {
      updateDraft({ baseContent: file.content, baseRevision: file.revision, content: existing.content });
      return;
    }
    if (existing.submittedContent !== undefined && existing.baseContent === file.content) {
      updateDraft({ baseContent: file.content, baseRevision: file.revision, content: existing.content });
      return;
    }
    const externalRevision = existing.baseRevision === file.revision ? undefined : file.revision;
    if (existing.externalRevision !== externalRevision) updateDraft({ ...existing, externalRevision });
  }, [file, fileQuery.isFetching, fileQuery.isError, saveMutation.isPending, active, accessAvailable, selection, sessionID]);

  const save = (overwrite = false) => {
    const current = currentDraft();
    if (!accessAvailable || !current || saveMutation.isPending || fileQuery.isError) {
      return;
    }
    if ((current.externalRevision || (file && current.baseRevision !== file.revision)) && !overwrite) {
      return;
    }
    saveMutation.mutate({
      draftID: current.id,
      expectedRevision: overwrite && file ? file.revision : current.baseRevision,
      target: { rootID: selection.rootID, path: selection.path },
      targetSessionID: sessionID,
      value: current.content,
    });
  };

  const changeContent = (value: string) => {
    if (!file) return;
    const previous = currentDraft() || { baseContent: file.content, baseRevision: file.revision, content: file.content };
    let nextDirty = value !== previous.baseContent || (previous.submittedContent !== undefined && value !== previous.submittedContent);
    if (previous.externalRevision && (value === previous.baseContent || value === file.content)) {
      updateDraft({ baseContent: file.content, baseRevision: file.revision, content: file.content });
      nextDirty = false;
    } else {
      updateDraft({ ...previous, content: value, externalRevision: nextDirty ? previous.externalRevision : undefined });
    }
    if (nextDirty && !dirty) onPin();
  };

  const reloadExternal = () => {
    if (!file) return;
    updateDraft({ baseContent: file.content, baseRevision: file.revision, content: file.content });
  };

  const referenceSelection = (range: ProjectEditorSelection) => {
    if (!file || fileQuery.isError) return;
    const current = currentDraft();
    if (current?.externalRevision || (current && current.baseRevision !== file.revision)) {
      return;
    }
    // References contain file coordinates. Never send coordinates from a draft
    // that the file tools cannot read yet, including changes flushed on click.
    if (saveMutation.isPending || (current && current.content !== current.baseContent)) {
      feedback.show(t("project.browserSaveBeforeReference"));
      return;
    }
    onReference(selection, range);
  };

  const previewFile = useMemo<ProjectFile | undefined>(
    () => file ? { ...file, content, size: new TextEncoder().encode(content).length } : undefined,
    [content, file],
  );
  const sourceEditorVisible = Boolean(
    previewFile
      && !(isMarkdown && fileViewMode === "preview")
      && !(dataPreviewKind && fileViewMode === "preview")
      && !(isSVG && fileViewMode === "preview"),
  );
  useEffect(() => {
    if (requestedView) setViewMode(requestedView.mode);
  }, [requestedView]);

  const controls = useSourceControls();

  if (!visited.current) return null;

  if (active && accessAvailable && absolutePath && !draft && fileQuery.error instanceof APIError &&
      (fileQuery.error.code === "project_file_not_text" || fileQuery.error.code === "project_file_too_large")) {
    return <FilePlayback path={selection.path} absolutePath={absolutePath} tooLarge={fileQuery.error.code === "project_file_too_large"} />;
  }

  const nextViewMode = fileViewMode === "preview" ? "source" : "preview";
  const viewModeLabel = t(nextViewMode === "source"
    ? "project.browserSource"
    : isMarkdown ? "project.browserMarkdownEditor" : "project.browserPreview");
  const viewModeToggle = supportsViewMode ? (
    <AppTooltip content={viewModeLabel}>
      <Button aria-label={viewModeLabel} size="icon-sm" type="button" variant="ghost" onClick={() => setViewMode(nextViewMode)}>
        {nextViewMode === "source" ? <FileCode2 /> : isMarkdown ? <FilePenLine /> : <Eye />}
      </Button>
    </AppTooltip>
  ) : null;

  const fileActions = <>
    {sourceEditorVisible && controls.actions}
    {viewModeToggle}
    <SaveButton onSave={() => save()} pending={saveMutation.isPending}
      disabled={!accessAvailable || !dirty || externalConflict || fileQuery.isError} />
  </>;
  const unavailableDraft = draft && (!accessAvailable || fileQuery.isError);
  const markdownEditing = !unavailableDraft && previewFile && isMarkdown && fileViewMode === "preview" && !fileQuery.isError;
  const renderToolbar = (editingActions?: ReactNode) => (
    <ProjectFileToolbar path={file?.path || selection.path} editingActions={editingActions ?? (sourceEditorVisible ? controls.history : undefined)}
      actions={!isResourcePreview || isSVG ? fileActions : undefined} />
  );

  return (
    <div data-project-document={`${sessionID}:${selectionKey}`} hidden={!visible} className="flex h-full min-h-0 flex-col bg-[var(--workspace-file-editor-background)]">
      {!markdownEditing && (!isImage || (isSVG && fileViewMode === "source")) ? renderToolbar() : null}
      {externalConflict && !unavailableDraft && !fileQuery.isError ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{t("project.browserExternalChange")}</span>
          <Button size="sm" type="button" variant="outline" onClick={reloadExternal}>{t("project.browserReloadExternal")}</Button>
          <Button size="sm" type="button" variant="outline" onClick={() => save(true)}>{t("project.browserOverwriteExternal")}</Button>
        </div>
      ) : null}
      <div className={sourceEditorVisible ? "min-h-0 flex-1 overflow-hidden" : "relative min-h-0 flex-1 overflow-auto"}>
        {unavailableDraft ? (
          <div data-project-preserved-draft className="flex h-full min-h-0 flex-col gap-3 p-3">
            <p role="status" className="text-sm text-muted-foreground">{t("project.browserDraftRetained")}</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void copyText(draft.content).then(() => feedback.show(t("common.copied")), () => toast.error(t("project.browserDraftCopyFailed")))}>{t("project.browserCopyDraft")}</Button>
              {accessAvailable ? <Button size="sm" variant="outline" onClick={() => void fileQuery.refetch()}>{t("common.retry")}</Button> : null}
            </div>
            <Textarea aria-label={t("project.browserRetainedDraft")} className="min-h-40 flex-1 resize-none p-3 font-mono text-sm" readOnly value={draft.content} />
          </div>
        ) : isImage && (!isSVG || fileViewMode === "preview") ? (
          <ProjectImagePreview
            key={resourceURL}
            active={active}
            alt={selection.path}
            src={resourceURL}
            viewModeToggle={viewModeToggle}
          />
        ) : isPDF ? (
          <ProjectPDFPreview key={resourceURL} src={resourceURL} title={selection.path} />
        ) : fileQuery.isError ? (
          <ProjectViewerStatus>{projectBrowserError(fileQuery.error, t)}</ProjectViewerStatus>
        ) : fileQuery.isLoading && !file ? (
          <ProjectViewerStatus icon={<Spinner className="size-6" />}>{t("common.loading")}</ProjectViewerStatus>
        ) : previewFile && isMarkdown && fileViewMode === "preview" ? (
          <Suspense fallback={<ProjectViewerStatus icon={<Spinner className="size-6" />}>{t("common.loading")}</ProjectViewerStatus>}>
            <MarkdownEditor
              visible={active && visible}
              renderToolbar={renderToolbar}
              onOpenLink={openLink}
              imageSource={imageSource}
              path={previewFile.path}
              reveal={reveal?.key === selectionKey ? reveal : undefined}
              value={content}
              onChange={changeContent}
              onSave={() => save()}
              onReferenceSelection={selection.externalHandle ? undefined : referenceSelection}
            />
          </Suspense>
        ) : previewFile && dataPreviewKind && fileViewMode === "preview" ? (
          <Suspense fallback={<ProjectViewerStatus icon={<Spinner className="size-6" />}>{t("common.loading")}</ProjectViewerStatus>}>
            <ProjectDataPreview
              path={previewFile.path}
              value={content}
            />
          </Suspense>
        ) : previewFile ? (
          <Suspense fallback={<ProjectViewerStatus icon={<Spinner className="size-6" />}>{t("common.loading")}</ProjectViewerStatus>}>
            <ProjectEditor
              autoFocus={active && visible && (reveal?.focus || Boolean(selection.externalHandle))}
              {...controls.editorProps}
              path={previewFile.path}
              reveal={reveal?.key === selectionKey ? reveal : undefined}
              value={content}
              onChange={changeContent}
              onSave={() => save()}
              onReferenceSelection={selection.externalHandle ? undefined : referenceSelection}
            />
          </Suspense>
        ) : null}
      </div>
      {previewFile && !fileQuery.isError && (!isSVG || fileViewMode === "source") ? (
        <FileStatus dirty={dirty} size={previewFile.size} language={languageFromPath(previewFile.path)}>
          <ActionFeedback message={feedback.message} className="ml-auto text-[10px]" />
        </FileStatus>
      ) : null}
    </div>
  );
}

function ProjectViewerStatus({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">{icon}<span>{children}</span></div>;
}

function ProjectPDFPreview({ src, title }: { src: string; title: string }) {
  return <iframe className="h-full min-h-0 w-full border-0 bg-[var(--workspace-file-editor-background)]" src={src} title={title} />;
}

function useSourceControls() {
  const { t } = useI18n();
  const [history, setHistory] = useState<ProjectHistory>({});
  const [wordWrap, setWordWrap] = useState(false);
  const [findTrigger, setFindTrigger] = useState(0);

  return {
    editorProps: { onHistoryChange: setHistory, findTrigger, wordWrap: wordWrap ? "on" as const : "off" as const },
    history: <div className="pudding-editor-toolbar-group">
      {(["undo", "redo"] as const).map(action => {
        const Icon = action === "undo" ? Undo2 : Redo2;
        const label = t(`editor.${action}`);
        return <AppTooltip key={action} content={label}>
          <button type="button" aria-label={label} disabled={!history[action]}
            onMouseDown={event => event.preventDefault()} onClick={history[action]}><Icon /></button>
        </AppTooltip>;
      })}
    </div>,
    actions: (
      <>
        <AppTooltip content={t("browser.findPlaceholder")}>
          <Button aria-label={t("browser.findPlaceholder")} size="icon-sm" type="button" variant="ghost" onClick={() => setFindTrigger((count) => count + 1)}>
            <Search />
          </Button>
        </AppTooltip>
        <AppTooltip content={t(wordWrap ? "transcript.codeNoWrap" : "transcript.codeWrap")}>
          <Button aria-label={t(wordWrap ? "transcript.codeNoWrap" : "transcript.codeWrap")} aria-pressed={wordWrap} size="icon-sm" type="button" variant={wordWrap ? "secondary" : "ghost"} onClick={() => setWordWrap((current) => !current)}>
            <WrapText />
          </Button>
        </AppTooltip>
      </>
    ),
  };
}

function SaveButton({ onSave, disabled, pending }: { onSave: () => void; disabled?: boolean; pending?: boolean }) {
  const { t } = useI18n();
  return <AppTooltip content={t("project.browserSave")}>
    <Button aria-label={t("project.browserSave")} disabled={disabled || pending} size="icon-sm" type="button" variant="ghost" onClick={onSave}>
      {pending ? <Spinner /> : <Save />}
    </Button>
  </AppTooltip>;
}

function FileStatus({ dirty, size, language, children }: { dirty: boolean; size: number; language?: string; children?: ReactNode }) {
  const { t } = useI18n();
  return <div className="flex h-8 shrink-0 items-center gap-2 border-t border-[var(--workspace-resize-border)] px-3 text-[10px] text-muted-foreground">
    <span>{dirty ? t("project.browserUnsaved") : t("project.browserSavedState")}</span>
    <span aria-hidden="true">·</span>
    <span>{formatBytes(size)}</span>
    {language && <><span aria-hidden="true">·</span><span>{language}</span></>}
    {children}
  </div>;
}

function UntitledDocument({ sessionID, selection, visible, active, onSave }: {
  sessionID: string;
  selection: ProjectSelection;
  visible: boolean;
  active: boolean;
  onSave: (cursor: ProjectCursor) => void;
}) {
  const controls = useSourceControls();
  const cursorRef = useRef({ line: 1, column: 1 });
  const save = () => onSave(cursorRef.current);
  const { t } = useI18n();
  const draft = useProjectFileDrafts(state => state.drafts[projectFileDraftKey(sessionID, selection)]);
  if (!draft) return null;
  return (
    <div hidden={!visible} className="flex h-full min-h-0 flex-col">
      <ProjectFileToolbar path={selection.path} editingActions={controls.history}
        actions={<>{controls.actions}<SaveButton onSave={save} /></>} />
      <div className="relative min-h-0 flex-1">
        <Suspense fallback={<Spinner />}>
          <ProjectEditor {...controls.editorProps} path={selection.path} autoFocus={active} value={draft.content} cursorRef={cursorRef} onSave={save}
            onChange={content => putProjectFileDraft(sessionID, selection, { baseContent: "", baseRevision: "", content })} />
        </Suspense>
      </div>
      <FileStatus dirty size={new TextEncoder().encode(draft.content).length} language={t("project.plainText")} />
    </div>
  );
}
