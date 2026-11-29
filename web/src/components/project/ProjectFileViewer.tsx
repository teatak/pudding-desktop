import { copyText } from "@/lib/clipboard";
import { getProjectFileDraft, putProjectFileDraft, projectFileDraftKey, useProjectFileDrafts, type FileDraftContent } from "@/state/projectFileDrafts";
import { AppTooltip } from "@/components/AppTooltip";
import { ActionFeedback, useActionFeedback } from "@/components/ActionFeedback";
import type { ProjectBrowserRoot } from "@/api/client";
import { FilePreviewSurface } from "@/components/workspace/FilePreviewSurface";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Eye, FileCode2, FilePenLine, Folders, Maximize2, Minimize2, Minus, Plus, Save } from "@/components/icons";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/lib/notifications";

import { APIError, getProjectFile, projectResourceURL, saveProjectFile, type ProjectFile } from "@/api/client";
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

import { ProjectFileTabs } from "./ProjectFileTabs";
import { ProjectFileToolbar } from "./ProjectFileToolbar";
import { ProjectStartIllustration } from "./ProjectStartIllustration";
import type { ProjectEditorSelection } from "./ProjectEditor";
import { ProjectGitDiffViewer } from "./git/ProjectGitDiffViewer";
import { projectBrowserError } from "./projectErrors";
import { projectSelectionKey, projectTabKey } from "./projectPaths";
import { isProjectImagePath, isProjectPDFPath, isProjectSVGPath, projectDataPreviewKind } from "./projectPreviewKinds";
import type { ProjectEditorReveal } from "./projectReveal";
import { isProjectGitDiffTab, type ProjectSelection, type ProjectTab } from "./types";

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
  showFilesAction = false,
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
  onShowFiles,
}: {
  active: boolean;
  activePreview?: FilePreview;
  activeTurnDiff?: FilePreview;
  activeTurnDiffSelection?: ProjectSelection;
  absolutePath?: string;
  dirtyKeys: ReadonlySet<string>;
  reveal?: ProjectEditorReveal;
  selection?: ProjectTab;
  sessionID: string;
  showFilesAction?: boolean;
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
  const [requestedView, setRequestedView] = useState<{ sessionID: string; key: string; mode: FileViewMode }>();
  const gitDiffSelection = selection && isProjectGitDiffTab(selection) ? selection : undefined;
  const fileSelection = selection && !isProjectGitDiffTab(selection) ? selection : undefined;
  const openGitDiffTabs = useMemo(() => tabs.filter(isProjectGitDiffTab), [tabs]);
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
        leadingAction={showFilesAction ? (
          <button
            aria-label={t("project.browserFiles")}
            className="inline-flex h-full w-8 items-center justify-center text-muted-foreground hover:bg-(--interactive-hover) hover:text-foreground"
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
      {activeTurnDiff ? (
        <div className="relative min-h-0 flex-1">
          <TurnFileDiffSurface
            active={active}
            preview={activeTurnDiff}
            token={token}
            onOpenPreview={activeTurnDiffSelection ? () => openTurnDiffFile("preview") : undefined}
            onOpenSource={activeTurnDiffSelection ? () => openTurnDiffFile("source") : undefined}
          />
        </div>
      ) : activePreview ? (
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

      {!selection && !activePreview ? <WorkspaceStartPage icon={<ProjectStartIllustration />} title={t(sidebarView === "git" ? "project.gitStartTitle" : "workspace.projectStartTitle")} /> : null}
      <div className="min-h-0 flex-1" hidden={Boolean(activePreview || gitDiffSelection || !fileSelection)}>
        {/* Keep visited editors attached to their open tab; closing a tab disposes its editor. */}
        {openFiles.map(({ sessionID: documentSessionID, selection: documentSelection }) => {
          const key = projectSelectionKey(documentSelection);
          const selected = documentSessionID === sessionID && key === (fileSelection && projectSelectionKey(fileSelection)) && !activePreview;
          return <ProjectFileDocument
            key={`${documentSessionID}:${key}`}
            active={active && selected}
            accessAvailable={documentSessionID === sessionID && roots.some(root => root.id === documentSelection.rootID)}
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
  const [viewMode, setViewMode] = useState<FileViewMode>("preview");
  const [expandedPaths, setExpandedPaths] = useState(["$"]);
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
    queryFn: () => getProjectFile(token, sessionID, selection.rootID, selection.path),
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
  const expandedDocumentPaths = useMemo(
    () => new Set(expandedPaths),
    [expandedPaths],
  );
  const resourceURL = useMemo(() => {
    if (!isResourcePreview) return "";
    const url = projectResourceURL(token, sessionID, selection.rootID, selection.path);
    return `${url}${url.includes("?") ? "&" : "?"}v=${resourceRevision}`;
  }, [selection.path, selection.rootID, isResourcePreview, resourceRevision, sessionID, token]);

  useEffect(() => {
    if (!reveal || reveal.key !== selectionKey) {
      return;
    }
    setViewMode(dataPreviewKind || isSVG ? "source" : "preview");
  }, [dataPreviewKind, isSVG, reveal?.serial, selectionKey]);

  useEffect(() => {
    if (!active || !absolutePath) {
      return;
    }
    const refetch = () => {
      if (isResourcePreview) setResourceRevision((current) => current + 1);
      if (!isResourcePreview || isSVG) void fileQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] });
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
      void queryClient.invalidateQueries({ queryKey: ["session", variables.targetSessionID, "project", "git"] });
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
      toast.error(projectBrowserError(error, t), {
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

  if (!visited.current) return null;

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
    {viewModeToggle}
    <AppTooltip content={t("project.browserSave")}><Button aria-label={t("project.browserSave")} disabled={!accessAvailable || !dirty || saveMutation.isPending || externalConflict || fileQuery.isError} size="icon-sm" type="button" variant="ghost" onClick={() => save()}>
      {saveMutation.isPending ? <Spinner /> : <Save />}
    </Button></AppTooltip>
  </>;
  const unavailableDraft = draft && (!accessAvailable || fileQuery.isError);
  const markdownEditing = !unavailableDraft && previewFile && isMarkdown && fileViewMode === "preview" && !fileQuery.isError;
  const renderToolbar = (editingActions?: ReactNode) => (
    <ProjectFileToolbar path={file?.path || selection.path} editingActions={editingActions}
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
              onReferenceSelection={referenceSelection}
            />
          </Suspense>
        ) : previewFile && dataPreviewKind && fileViewMode === "preview" ? (
          <Suspense fallback={<ProjectViewerStatus icon={<Spinner className="size-6" />}>{t("common.loading")}</ProjectViewerStatus>}>
            <ProjectDataPreview
              expandedPaths={expandedDocumentPaths}
              kind={dataPreviewKind}
              path={previewFile.path}
              value={content}
              onExpandedPathChange={(path, expanded) => {
                setExpandedPaths((current) => {
                  const next = new Set(current);
                  if (expanded) next.add(path);
                  else next.delete(path);
                  return Array.from(next);
                });
              }}
            />
          </Suspense>
        ) : previewFile ? (
          <Suspense fallback={<ProjectViewerStatus icon={<Spinner className="size-6" />}>{t("common.loading")}</ProjectViewerStatus>}>
            <ProjectEditor
              path={previewFile.path}
              reveal={reveal?.key === selectionKey ? reveal : undefined}
              value={content}
              onChange={changeContent}
              onSave={() => save()}
              onReferenceSelection={referenceSelection}
            />
          </Suspense>
        ) : null}
      </div>
      {file && !fileQuery.isError && (!isSVG || fileViewMode === "source") ? (
        <div className="flex h-8 shrink-0 items-center gap-2 border-t border-[var(--workspace-resize-border)] px-3 text-[10px] text-muted-foreground">
          <span>{dirty ? t("project.browserUnsaved") : t("project.browserSavedState")}</span>
          <span aria-hidden="true">·</span>
          <span>{formatBytes(new TextEncoder().encode(content).length)}</span>
          {languageFromPath(file.path) ? <><span aria-hidden="true">·</span><span>{languageFromPath(file.path)}</span></> : null}
          <ActionFeedback message={feedback.message} className="ml-auto text-[10px]" />
        </div>
      ) : null}
    </div>
  );
}

function ProjectViewerStatus({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">{icon}<span>{children}</span></div>;
}

function ProjectImagePreview({ active, alt, src, viewModeToggle }: { active: boolean; alt: string; src: string; viewModeToggle?: ReactNode }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ height: 0, width: 0 });
  const [imageSize, setImageSize] = useState({ height: 0, width: 0 });
  const [zoomMode, setZoomMode] = useState<"fit" | "custom">("fit");
  const [customScale, setCustomScale] = useState(1);

  useEffect(() => {
    if (!active) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    let resizeFrame = 0;
    const updateSize = () => {
      resizeFrame = 0;
      const height = viewport.clientHeight;
      const width = viewport.clientWidth;
      setViewportSize((current) =>
        current.height === height && current.width === width ? current : { height, width },
      );
    };
    const scheduleSizeUpdate = () => {
      if (resizeFrame) return;
      resizeFrame = window.requestAnimationFrame(updateSize);
    };
    scheduleSizeUpdate();
    const observer = new ResizeObserver(scheduleSizeUpdate);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
    };
  }, [active]);

  const fitScale = useMemo(() => {
    if (!viewportSize.width || !viewportSize.height || !imageSize.width || !imageSize.height) return 1;
    return Math.max(
      0.01,
      Math.min(
        1,
        (viewportSize.width - 48) / imageSize.width,
        (viewportSize.height - 48) / imageSize.height,
      ),
    );
  }, [imageSize.height, imageSize.width, viewportSize.height, viewportSize.width]);
  const layoutReady = Boolean(viewportSize.width && viewportSize.height && imageSize.width && imageSize.height);
  const scale = zoomMode === "fit" ? fitScale : customScale;
  const imageWidth = imageSize.width * scale;
  const imageHeight = imageSize.height * scale;

  const changeScale = (factor: number) => {
    setCustomScale(clampImageScale(scale * factor));
    setZoomMode("custom");
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-file-editor-background)]">
      <ProjectFileToolbar path={alt} actions={!failed ? (
          <>
            {viewModeToggle}
            <AppTooltip content={t("project.browserZoomOut")}><Button
              aria-label={t("project.browserZoomOut")}
              disabled={scale <= 0.1}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => changeScale(1 / 1.2)}
            >
              <Minus />
            </Button></AppTooltip>
            <span className="min-w-12 px-1.5 text-center text-xs tabular-nums">
              {layoutReady ? `${Math.round(scale * 100)}%` : null}
            </span>
            <AppTooltip content={t("project.browserZoomIn")}><Button
              aria-label={t("project.browserZoomIn")}
              disabled={scale >= 8}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => changeScale(1.2)}
            >
              <Plus />
            </Button></AppTooltip>
            <AppTooltip content={t(zoomMode === "fit" ? "project.browserZoomReset" : "project.browserZoomFit")}><Button
              aria-label={t(zoomMode === "fit" ? "project.browserZoomReset" : "project.browserZoomFit")}
              aria-pressed={zoomMode === "fit"}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => {
                if (zoomMode === "fit") {
                  setCustomScale(1);
                  setZoomMode("custom");
                  return;
                }
                setZoomMode("fit");
              }}
            >
              {zoomMode === "fit" ? <Maximize2 /> : <Minimize2 />}
            </Button></AppTooltip>
          </>
        ) : null} />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {failed ? (
          <ProjectViewerStatus>{t("project.browserUnsupportedFile")}</ProjectViewerStatus>
        ) : (
          <div
            ref={viewportRef}
            className="h-full min-h-0 overflow-auto"
            onWheel={(event) => {
              if (!event.ctrlKey && !event.metaKey) return;
              event.preventDefault();
              changeScale(event.deltaY < 0 ? 1.1 : 1 / 1.1);
            }}
          >
            <div
              className="flex min-h-full min-w-full items-center justify-center p-6"
              style={{
                height: layoutReady ? Math.max(viewportSize.height, imageHeight + 48) : undefined,
                width: layoutReady ? Math.max(viewportSize.width, imageWidth + 48) : undefined,
              }}
            >
              <img
                alt={alt}
                className="block shrink-0 object-contain"
                draggable={false}
                src={src}
                style={{
                  height: layoutReady ? imageHeight : 0,
                  width: layoutReady ? imageWidth : 0,
                }}
                onError={() => setFailed(true)}
                onLoad={(event) => {
                  setImageSize({
                    height: event.currentTarget.naturalHeight,
                    width: event.currentTarget.naturalWidth,
                  });
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function clampImageScale(scale: number) {
  return Math.min(8, Math.max(0.1, scale));
}

function ProjectPDFPreview({ src, title }: { src: string; title: string }) {
  return <iframe className="h-full min-h-0 w-full border-0 bg-[var(--workspace-file-editor-background)]" src={src} title={title} />;
}
