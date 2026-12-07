import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitCommitHorizontal,
  Minus,
  Plus,
  RefreshCw,
  Undo2,
} from "@/components/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { commitGitOnce, forgetGitAttempt, gitCommitAttempt } from "@/lib/projectGitRequests";
import { toast } from "@/lib/notifications";
import { useImeCompositionGuard } from "@/hooks/useImeCompositionGuard";
import { primaryShortcut } from "@/lib/keyboardShortcuts";

import {
  APIError,
  discardProjectGit,
  fetchProjectGit,
  generateProjectGitCommitMessage,
  getSettings,
  initializeProjectGit,
  publishProjectGit,
  pullProjectGit,
  pushProjectGit,
  stageProjectGit,
  unstageProjectGit,
  type ProjectGitStatus,
  type ProjectGitStatusFile,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { antigravityProfileID, codexProfileID } from "@/lib/modelCatalog";
import { gitCommitLanguageSetting, SETTINGS_KEYS } from "@/lib/appSettings";
import {
  AppContextMenuContent,
  AppContextMenuItem,
  AppContextMenuSeparator,
  AppDropdownMenuContent,
  AppDropdownMenuItem,
} from "@/components/AppMenu";
import { ShellActionButton } from "@/components/ShellActionButton";
import { AppTooltip } from "@/components/AppTooltip";
import { Spinner } from "@/components/Spinner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

import { projectFileName } from "../projectPaths";
import { ProjectFileTypeIcon } from "../ProjectFileTypeIcon";
import type { ProjectGitDiffSelection, ProjectSelection } from "../types";
import { projectGitOperationError, projectGitReadError } from "../projectErrors";
import { isProjectGitStaged, isProjectGitWorking, projectGitStatusLabel, projectGitStatusTone } from "./gitStatus";
import { CommitMessageGenerator, type CommitModel } from "./CommitMessageGenerator";
import { ProjectGitBranchPicker } from "./ProjectGitBranchPicker";
import type { ProjectGitRepositoryState, ProjectGitUIState } from "./types";

type GitChangeGroup = "conflicted" | "staged" | "working";
type GitPathMutation = { paths: string[]; rootID: string };
type GitDiscardRequest = { files: ProjectGitStatusFile[]; rootID: string };
const remoteOperationLabels = { fetch: "project.gitFetch", pull: "project.gitPull", push: "project.gitPush", publish: "project.gitPublishBranch" } as const;
const branchOperationLabels = { create: "project.gitCreateBranch", delete: "project.gitDeleteBranch", rename: "project.gitRenameBranch", switch: "project.gitSwitchBranch" } as const;
type GitRemoteRequest = { rootID: string; operation: keyof typeof remoteOperationLabels; upstream?: string };

function projectGitBranchStatusSuffix(status?: ProjectGitStatus): string {
  if (!status || status.clean) return "";
  const hasStaged = status.stagedCount > 0;
  const hasWorking = (status.fileCount - status.stagedCount) > 0 || status.files.some(isProjectGitWorking);
  if (hasWorking && hasStaged) return "*+";
  if (hasStaged) return "+";
  if (hasWorking) return "*";
  return "*";
}

export function ProjectGitSection({ active = true, dirtyRootIDs, projectID, repositories, sessionID, token, uiState, onUIStateChange, onOpenDiff, onOpenFile }: {
  active?: boolean;
  dirtyRootIDs: ReadonlySet<string>;
  projectID?: string;
  repositories: ProjectGitRepositoryState[];
  sessionID: string;
  token: string;
  uiState: ProjectGitUIState;
  onUIStateChange: (update: (current: ProjectGitUIState) => ProjectGitUIState) => void;
  onOpenDiff: (selection: ProjectGitDiffSelection, pinned: boolean) => void;
  onOpenFile?: (selection: ProjectSelection, pinned: boolean) => void;
}) {
  const { locale, t } = useI18n();
  const { gitWrite } = useClientCapabilities();
  const ime = useImeCompositionGuard();
  const queryClient = useQueryClient();
  const mutationKey = queryKeys.projectGitOperation(sessionID);
  const pendingOperations = useMutationState({
    filters: { mutationKey, status: "pending" },
    select: (mutation) => {
      const request = mutation.state.variables as string | { rootID: string; operation?: keyof typeof remoteOperationLabels; mode?: keyof typeof branchOperationLabels };
      const label = typeof request !== "string" && request.operation ? remoteOperationLabels[request.operation]
        : typeof request !== "string" && request.mode ? branchOperationLabels[request.mode] : mutation.options.meta?.label as string | undefined;
      return { rootID: typeof request === "string" ? request : request.rootID, commit: typeof request !== "string" && "message" in request, label };
    },
  });
  const pendingRoots = pendingOperations.map(operation => operation.rootID);
  const settingsQuery = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: () => getSettings(token),
    enabled: Boolean(token),
    staleTime: 60_000,
  });
  const { commitMessages, selectedRootID, remoteChecks } = uiState;
  const setCommitMessages = (update: (current: Record<string, string>) => Record<string, string>) => onUIStateChange((current) => ({ ...current, commitMessages: update(current.commitMessages) }));
  const setSelectedRootID = (rootID: string) => onUIStateChange((current) => ({ ...current, selectedRootID: rootID }));
  const [openBranchPickerRootID, setOpenBranchPickerRootID] = useState<string>();
  const inputRefs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});
  const [discardRequest, setDiscardRequest] = useState<GitDiscardRequest>();
  const loading = repositories.length > 0 && repositories.every((repository) => repository.loading);

  useEffect(() => {
    if (selectedRootID && repositories.some((r) => r.root.id === selectedRootID)) {
      return;
    }
    if (repositories.length === 0) return;
    const withChanges = repositories.find((r) => r.status && !r.status.clean && r.status.fileCount > 0);
    setSelectedRootID((withChanges ?? repositories[0]).root.id);
  }, [repositories, selectedRootID]);

  const activeRepository = useMemo(() => {
    if (repositories.length === 0) return undefined;
    const current = repositories.find((r) => r.root.id === selectedRootID);
    if (current) return current;
    const withChanges = repositories.find((r) => r.status && !r.status.clean && r.status.fileCount > 0);
    return withChanges ?? repositories[0];
  }, [repositories, selectedRootID]);

  const applyStatus = (status: ProjectGitStatus, worktreeChanged = false) => {
    queryClient.setQueryData(queryKeys.projectGitStatus(sessionID, status.rootID), status);
    void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git", "diff", status.rootID] });
    if (worktreeChanged) {
      void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "file"] });
      void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "tree"] });
    }
  };

  const initializeMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitInitialize" },
    mutationFn: (rootID: string) => initializeProjectGit(token, sessionID, rootID),
    onSuccess: (status) => {
      applyStatus(status);
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
  });
  const stageMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitStage" },
    mutationFn: (request: GitPathMutation) => runGitPathMutation(request.paths, (paths) => stageProjectGit(token, sessionID, request.rootID, paths)),
    onSuccess: (status) => applyStatus(status),
    onError: (error) => toast.error(projectGitOperationError(error, t)),
  });
  const unstageMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitUnstage" },
    mutationFn: (request: GitPathMutation) => runGitPathMutation(request.paths, (paths) => unstageProjectGit(token, sessionID, request.rootID, paths)),
    onSuccess: (status) => applyStatus(status),
    onError: (error) => toast.error(projectGitOperationError(error, t)),
  });
  const discardMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitDiscard" },
    mutationFn: (request: GitPathMutation) => runGitPathMutation(request.paths, (paths) => discardProjectGit(token, sessionID, request.rootID, paths)),
    onSuccess: (status) => {
      applyStatus(status, true);
      setDiscardRequest(undefined);
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
  });
  const commitMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitCommit" },
    mutationFn: ({ message, rootID, stageAll, expectedRevision }: { message: string; rootID: string; stageAll: boolean; expectedRevision: string }) => (
      commitGitOnce(queryClient, token, sessionID, rootID, { message, stageAll, expectedRevision })
    ),
    onSuccess: (status) => {
      applyStatus(status);
      setCommitMessages((current) => ({ ...current, [status.rootID]: "" }));
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] }); },
  });
  const remoteMutation = useMutation({
    mutationKey,
    mutationFn: ({ rootID, operation }: GitRemoteRequest) => {
      const execute = { fetch: fetchProjectGit, pull: pullProjectGit, push: pushProjectGit, publish: publishProjectGit }[operation];
      return execute(token, sessionID, rootID);
    },
    onSuccess: (status, { operation }) => {
      applyStatus(status, operation === "pull");
      if (operation === "fetch" || operation === "pull") {
        onUIStateChange((current) => ({ ...current, remoteChecks: { ...current.remoteChecks, [status.rootID]: { upstream: status.upstream, checkedAt: Date.now() } } }));
      }
    },
    onError: (error, { rootID, operation, upstream }) => {
      if (operation === "fetch") {
        onUIStateChange((current) => ({ ...current, remoteChecks: { ...current.remoteChecks, [rootID]: { upstream, error } } }));
      } else {
        toast.error(projectGitOperationError(error, t));
      }
    },
    onSettled: (_status, _error, { operation }) => {
      void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] });
      if (operation === "pull") {
        void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "file"] });
        void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "tree"] });
      }
    },
  });
  // Local status polling never contacts a remote. Check only the selected
  // upstream repository when its visible panel is entered or selected.
  const autoFetchRootID = active && gitWrite && activeRepository?.status?.available && activeRepository.status.upstream
    ? activeRepository.root.id : undefined;
  const autoFetchUpstream = activeRepository?.status?.upstream;
  const autoFetchTarget = autoFetchRootID ? JSON.stringify([sessionID, autoFetchRootID, autoFetchUpstream]) : undefined;
  const lastAutoFetchTarget = useRef<string | undefined>(undefined);
  const autoFetchPending = Boolean(autoFetchRootID && pendingRoots.includes(autoFetchRootID));
  const runRemoteOperation = remoteMutation.mutate;
  useEffect(() => {
    if (!autoFetchTarget) { lastAutoFetchTarget.current = undefined; return; }
    if (!autoFetchRootID || autoFetchPending || lastAutoFetchTarget.current === autoFetchTarget) return;
    const pending = queryClient.isMutating({ mutationKey: queryKeys.projectGitOperation(sessionID), predicate: (mutation) => {
      const request = mutation.state.variables as string | { rootID: string };
      return (typeof request === "string" ? request : request.rootID) === autoFetchRootID;
    } });
    if (!pending) {
      lastAutoFetchTarget.current = autoFetchTarget;
      runRemoteOperation({ rootID: autoFetchRootID, operation: "fetch", upstream: autoFetchUpstream });
    }
  }, [autoFetchTarget, autoFetchRootID, autoFetchUpstream, autoFetchPending, queryClient, runRemoteOperation, sessionID, token]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [generatingRootIDs, setGeneratingRootIDs] = useState<Record<string, boolean>>({});
  const handleGenerate = useCallback(async (rootID: string, choice: CommitModel): Promise<"unavailable" | void> => {
    setGeneratingRootIDs((current) => ({ ...current, [rootID]: true }));
    try {
      const commitLangPref = gitCommitLanguageSetting(settingsQuery.data?.settings?.[SETTINGS_KEYS.gitCommitLanguage]);
      const language = commitLangPref === "auto" ? locale : commitLangPref;
      const data = await generateProjectGitCommitMessage(token, sessionID, rootID, choice.provider, choice.model, language);
      if (mountedRef.current && data.message) {
        forgetGitAttempt(queryClient, token, sessionID, rootID, "commit");
        setCommitMessages((current) => ({ ...current, [rootID]: data.message }));
        inputRefs.current[rootID]?.focus();
      }
    } catch (error) {
      if (mountedRef.current) {
        if (error instanceof APIError && error.code === "no_model") {
          const catalogKey = choice.provider === codexProfileID ? ["desktop", "codex-models"]
            : choice.provider === antigravityProfileID ? queryKeys.localAgentCatalog() : queryKeys.providers();
          void queryClient.invalidateQueries({ queryKey: catalogKey });
          toast.error(t("models.unavailableTip"));
          return "unavailable";
        }
        toast.error(projectGitOperationError(error, t));
      }
    } finally {
      if (mountedRef.current) {
        setGeneratingRootIDs((current) => {
          const next = { ...current };
          delete next[rootID];
          return next;
        });
      }
    }
  }, [locale, queryClient, sessionID, settingsQuery.data?.settings, t, token]);

  if (loading) {
    return <ProjectGitMessage><Spinner />{t("common.loading")}</ProjectGitMessage>;
  }
  if (repositories.length === 0) {
    return <ProjectGitMessage>{t("project.gitUnavailable")}</ProjectGitMessage>;
  }

  return (
    <>
      <div data-project-git-list className="flex h-full min-h-0 flex-col overflow-hidden pt-1">
        {/* 存储库索引列表：默认全部显示，不折叠 */}
        <div data-project-git-repositories className="mb-1 max-h-[35%] shrink-0 overflow-y-auto border-b border-border/50 pb-1 [scrollbar-width:thin]">
          {repositories.length > 1 ? (
            <div className="flex h-6 items-center justify-between px-2 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider select-none">
              <span>{t("project.gitRepositories")}</span>
              <span className="font-mono text-[10px] font-normal">{repositories.length}</span>
            </div>
          ) : null}
          <div className="p-1 space-y-0.5">
            {repositories.map((repo) => {
              const isSelected = repo.root.id === activeRepository?.root.id;
              const status = repo.status;
              const isDirty = Boolean(status && !status.clean);
              const branchSuffix = projectGitBranchStatusSuffix(status);
              const repoPending = Boolean(generatingRootIDs[repo.root.id]) || pendingRoots.includes(repo.root.id);
              const check = remoteChecks[repo.root.id];
              const remoteChecked = Boolean(check?.checkedAt && !check.error && check.upstream === status?.upstream && !status?.upstreamMissing);

              return (
                <div
                  key={repo.root.id}
                  className={cn(
                    "group/repo relative flex h-7 cursor-default select-none items-center gap-1.5 rounded-md pl-2 pr-1 text-xs transition-colors",
                    isSelected
                      ? "bg-accent font-medium text-accent-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-interactive-hover hover:text-foreground"
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
                    onClick={() => setSelectedRootID(repo.root.id)}
                  >
                    <GitBranch className={cn("size-3.5 shrink-0", isSelected ? "text-foreground" : "text-muted-foreground")} />
                    <span className={cn("min-w-0 flex-1 truncate", isSelected && "font-semibold text-foreground")}>
                      {repo.root.name}
                    </span>
                  </button>
                  {status?.available ? (
                    <div className="pointer-events-none relative z-10 flex shrink-0 items-center gap-1">
                      <div className="pointer-events-auto flex items-center">
                          <ProjectGitBranchPicker
                            branch={status.detached ? undefined : status.branch}
                            head={status.head}
                            dirty={isDirty}
                            statusSuffix={branchSuffix}
                            disabled={repoPending || !gitWrite}
                            hasUnsavedChanges={dirtyRootIDs.has(repo.root.id)}
                            open={openBranchPickerRootID === repo.root.id}
                            onOpenChange={(next) => {
                              if (next) {
                                setOpenBranchPickerRootID(repo.root.id);
                                setSelectedRootID(repo.root.id);
                              } else {
                                setOpenBranchPickerRootID((current) => (current === repo.root.id ? undefined : current));
                              }
                            }}
                            rootID={repo.root.id}
                            sessionID={sessionID}
                            token={token}
                            onStatus={applyStatus}
                          />
                      </div>
                      {remoteChecked && status.ahead ? <span className="pr-0.5 font-mono text-[10px] text-muted-foreground">↑{status.ahead}</span> : null}
                      {remoteChecked && status.behind ? <span className="pr-0.5 font-mono text-[10px] text-muted-foreground">↓{status.behind}</span> : null}
                    </div>
                  ) : repo.loading ? (
                    <Spinner className="pointer-events-none mr-1 size-3 text-muted-foreground" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* 当前选中存储库的工作区（不重复显示仓库标题，上面已高亮） */}
        {activeRepository ? (() => {
          const repository = activeRepository;
          const status = repository.status;
          const isGenerating = Boolean(generatingRootIDs[repository.root.id]);
          const repositoryPending = isGenerating || pendingRoots.includes(repository.root.id);
          const committing = pendingOperations.some(operation => operation.rootID === repository.root.id && operation.commit);
          const operationLabel = isGenerating ? "project.gitGenerateCommitMessage" : pendingOperations.find(operation => operation.rootID === repository.root.id)?.label;

          if (repository.error) {
            return (
              <ProjectGitMessage>{projectGitReadError(repository.error, t)}</ProjectGitMessage>
            );
          }
          if (repository.loading && !status) {
            return (
              <ProjectGitMessage><Spinner />{t("common.loading")}</ProjectGitMessage>
            );
          }
          if (!status?.available) {
            return (
              <div className="space-y-2 px-3 py-3">
                <p className="text-[11px] text-muted-foreground">{t("project.gitUnavailable")}</p>
                <Button
                  className="h-7 w-full bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] text-xs hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_9%)]"
                  disabled={repositoryPending || !gitWrite}
                  size="sm"
                  type="button"
                  variant="secondary"
                  onClick={() => initializeMutation.mutate(repository.root.id)}
                >
                  {initializeMutation.isPending && initializeMutation.variables === repository.root.id ? <Spinner /> : <GitBranch />}
                  {t("project.gitInitialize")}
                </Button>
              </div>
            );
          }

          const conflicted = status.files.filter((file) => file.kind === "conflicted");
          const staged = status.files.filter(isProjectGitStaged);
          const working = status.files.filter((file) => file.kind !== "conflicted" && isProjectGitWorking(file));
          const attempt = gitCommitAttempt(queryClient, token, sessionID, repository.root.id);
          const message = commitMessages[repository.root.id] ?? attempt?.message ?? "";
          const commitLabel = t(attempt ? "project.gitConfirmCommit" : status.stagedCount > 0 ? "project.gitCommitStaged" : "project.gitCommitAll");
          const check = remoteChecks[repository.root.id];
          const remoteCheck = check?.upstream === status.upstream ? check : undefined;
          const remoteChecked = Boolean(remoteCheck?.checkedAt && !remoteCheck.error);
          const upstreamHint = status.upstreamMissing ? t("project.gitUpstreamMissing", { upstream: status.upstream! })
            : !status.upstream ? t("project.gitNoUpstream") : undefined;
          const canCommit = Boolean(message.trim()) && Boolean(attempt || status.revision && status.fileCount > 0 && status.conflictedCount === 0) && !repositoryPending;
          const commit = (stageAll: boolean) => {
            if (gitWrite && canCommit) {
              setSelectedRootID(repository.root.id);
              setCommitMessages((current) => ({ ...current, [repository.root.id]: message }));
              commitMutation.mutate({ message: message.trim(), rootID: repository.root.id, stageAll, expectedRevision: status.revision! });
            }
          };

          return (
            <div key={repository.root.id} className="flex min-h-0 flex-1 flex-col pb-1">
              <div data-project-git-actions className="shrink-0">
                <div data-project-git-remote className="space-y-1.5 border-b border-border/50 px-2 py-2">
                  <div className="flex flex-wrap gap-1">
                    <Button className="h-7 flex-1 px-2 text-xs" variant="outline" size="sm" type="button" disabled={repositoryPending || !gitWrite} onClick={() => runRemoteOperation({ rootID: repository.root.id, operation: "fetch", upstream: status.upstream })}>
                      <RefreshCw className="size-3.5" />{t("project.gitFetch")}
                    </Button>
                    <Button className="h-7 px-2 text-xs" variant="outline" size="sm" type="button" disabled={repositoryPending || !gitWrite || !status.upstream || status.upstreamMissing || status.detached} title={upstreamHint} onClick={() => runRemoteOperation({ rootID: repository.root.id, operation: "pull" })}>
                      {t("project.gitPull")}
                    </Button>
                    <Button className="h-7 px-2 text-xs" variant="outline" size="sm" type="button" disabled={repositoryPending || !gitWrite || !status.head || status.detached} onClick={() => runRemoteOperation({ rootID: repository.root.id, operation: status.upstream ? "push" : "publish" })}>
                      {t(status.upstream ? "project.gitPush" : "project.gitPublishBranch")}
                    </Button>
                  </div>
                  {remoteCheck?.error ? (
                    <p role="alert" className="break-words text-[11px] text-destructive">{projectGitOperationError(remoteCheck.error, t)}</p>
                  ) : <p className="text-[11px] text-muted-foreground">{remoteChecked
                    ? t("project.gitRemoteChecked", { time: new Date(remoteCheck!.checkedAt!).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) })
                    : t("project.gitRemoteUnchecked")}</p>}
                  {upstreamHint ? <p className="text-[11px] text-muted-foreground">{upstreamHint}</p>
                    : remoteChecked ? <p className="text-[11px] text-muted-foreground">{t("project.gitRemoteCounts", { behind: status.behind, ahead: status.ahead })}</p> : null}
                </div>
                {operationLabel ? <div role="status" className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-muted-foreground"><Spinner className="size-3.5" />{t("project.gitOperationRunning", { operation: t(operationLabel) })}</div> : null}
                {dirtyRootIDs.has(repository.root.id) ? <p data-project-git-unsaved className="px-2 py-1.5 text-[11px] text-muted-foreground">{t("project.gitUnsavedNotCommitted")}</p> : null}
                {gitWrite ? (
                  attempt || !status.clean ? (
                    <form
                      className="space-y-1.5 px-2 py-1.5"
                      onSubmit={(event) => {
                        event.preventDefault();
                        commit(status.stagedCount === 0);
                      }}
                    >
                      <div className="relative">
                        <Textarea
                          ref={(el) => { inputRefs.current[repository.root.id] = el; }}
                          aria-label={t("project.gitCommitMessage")}
                          className="min-h-7 max-h-32 resize-none px-2 py-1 pr-14 text-xs leading-5"
                          disabled={committing || isGenerating}
                          maxLength={16 * 1024}
                          placeholder={t("project.gitCommitPlaceholder")}
                          rows={1}
                          value={message}
                          onCompositionStart={ime.onCompositionStart}
                          onCompositionEnd={ime.onCompositionEnd}
                          onChange={(event) => {
                            forgetGitAttempt(queryClient, token, sessionID, repository.root.id, "commit");
                            setCommitMessages((current) => ({ ...current, [repository.root.id]: event.target.value }));
                          }}
                          onKeyDown={(event) => {
                            if (ime.isComposing(event)) return;
                            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                              event.preventDefault();
                              if (canCommit) {
                                commit(status.stagedCount === 0);
                              }
                            }
                          }}
                        />
                        <CommitMessageGenerator
                          token={token}
                          scope={projectID ? `project:${projectID}` : `session:${sessionID}`}
                          generating={isGenerating}
                          disabled={repositoryPending || !gitWrite || status.fileCount === 0 || isGenerating}
                          onGenerate={choice => handleGenerate(repository.root.id, choice)}
                        />
                      </div>
                      <p className="text-[10px] text-muted-foreground">{t("project.gitCommitShortcut", { shortcut: primaryShortcut("Enter").label })}</p>
                      <ButtonGroup className="w-full">
                        <AppTooltip content={commitLabel}>
                          <Button
                            className="h-7 min-w-0 flex-1 border-r-0 text-xs"
                            disabled={!canCommit || !gitWrite}
                            size="sm"
                            type="submit"
                            aria-keyshortcuts={primaryShortcut("Enter").aria}
                          >
                            {committing ? <Spinner /> : <GitCommitHorizontal />}
                            <span className="truncate">{commitLabel}</span>
                          </Button>
                        </AppTooltip>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              aria-label={t("project.gitMoreActions")}
                              className="h-7 w-8 px-0"
                              disabled={repositoryPending || !gitWrite || Boolean(attempt)}
                              size="sm"
                              type="button"
                            >
                              <ChevronDown />
                            </Button>
                          </DropdownMenuTrigger>
                          <AppDropdownMenuContent align="end">
                            <AppDropdownMenuItem disabled={!message.trim() || status.stagedCount === 0} onSelect={() => commit(false)}>
                              <GitCommitHorizontal />
                              {t("project.gitCommitStaged")}
                            </AppDropdownMenuItem>
                            <AppDropdownMenuItem disabled={!message.trim() || status.fileCount === 0 || status.conflictedCount > 0} onSelect={() => commit(true)}>
                              <GitCommitHorizontal />
                              {t("project.gitCommitAll")}
                            </AppDropdownMenuItem>
                          </AppDropdownMenuContent>
                        </DropdownMenu>
                      </ButtonGroup>
                    </form>
                  ) : (
                    <p className="px-2 py-4 text-xs text-muted-foreground">{t("project.gitCleanTitle")}</p>
                  )
                ) : (
                  <p className="px-3 py-2 text-xs text-muted-foreground">{t("remote.gitReadOnly")}</p>
                )}
              </div>
              <div data-project-git-changes className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:thin]">
                {!status.clean ? (
                  <>
                    <ProjectGitChangeGroup
                      files={conflicted}
                      group="conflicted"
                      label={t("project.gitConflicts")}
                      pending={repositoryPending}
                      rootID={repository.root.id}
                      onDiscard={setDiscardRequest}
                      onOpenDiff={onOpenDiff}
                      onOpenFile={onOpenFile}
                      onStage={(paths) => stageMutation.mutate({ paths, rootID: repository.root.id })}
                      onUnstage={(paths) => unstageMutation.mutate({ paths, rootID: repository.root.id })}
                    />
                    <ProjectGitChangeGroup
                      files={staged}
                      group="staged"
                      label={t("project.gitStagedChanges")}
                      pending={repositoryPending}
                      rootID={repository.root.id}
                      onDiscard={setDiscardRequest}
                      onOpenDiff={onOpenDiff}
                      onOpenFile={onOpenFile}
                      onStage={(paths) => stageMutation.mutate({ paths, rootID: repository.root.id })}
                      onUnstage={(paths) => unstageMutation.mutate({ paths, rootID: repository.root.id })}
                    />
                    <ProjectGitChangeGroup
                      files={working}
                      group="working"
                      label={t("project.gitChanges")}
                      pending={repositoryPending}
                      rootID={repository.root.id}
                      onDiscard={setDiscardRequest}
                      onOpenDiff={onOpenDiff}
                      onOpenFile={onOpenFile}
                      onStage={(paths) => stageMutation.mutate({ paths, rootID: repository.root.id })}
                      onUnstage={(paths) => unstageMutation.mutate({ paths, rootID: repository.root.id })}
                    />
                  </>
                ) : null}
              </div>
            </div>
          );
        })() : null}
      </div>
      <GitDiscardDialog
        pending={discardMutation.isPending}
        request={discardRequest}
        onCancel={() => setDiscardRequest(undefined)}
        onConfirm={() => discardRequest && discardMutation.mutate({
          paths: discardRequest.files.map((file) => file.path),
          rootID: discardRequest.rootID,
        })}
      />
    </>
  );
}

function ProjectGitChangeGroup({ files, group, label, pending, rootID, onDiscard, onOpenDiff, onOpenFile, onStage, onUnstage }: {
  files: ProjectGitStatusFile[];
  group: GitChangeGroup;
  label: string;
  pending: boolean;
  rootID: string;
  onDiscard: (request: GitDiscardRequest) => void;
  onOpenDiff: (selection: ProjectGitDiffSelection, pinned: boolean) => void;
  onOpenFile?: (selection: ProjectSelection, pinned: boolean) => void;
  onStage: (paths: string[]) => void;
  onUnstage: (paths: string[]) => void;
}) {
  const { t } = useI18n();
  const { gitWrite } = useClientCapabilities();
  const [open, setOpen] = useState(true);
  if (files.length === 0) return null;
  const staged = group === "staged";
  const paths = projectGitMutationPaths(files);
  return (
    <div>
      <div className="group/git-heading flex h-7 items-center hover:bg-accent">
        <button className="flex h-full min-w-0 flex-1 items-center gap-1 px-2 text-left text-[11px] font-medium" type="button" onClick={() => setOpen((value) => !value)}>
          <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
          <span className="min-w-0 truncate uppercase tracking-wide">{label}</span>
          <span className="text-muted-foreground">{files.length}</span>
          <span className="min-w-0 flex-1" />
        </button>
        {group === "working" ? (
          <ShellActionButton
            aria-label={t("project.gitDiscardAll")}
            className="size-6 opacity-0 group-hover/git-heading:opacity-100 focus-visible:opacity-100"
            disabled={pending || !gitWrite}
            size="icon-xs"
            onClick={() => onDiscard({ files, rootID })}
          >
            <Undo2 />
          </ShellActionButton>
        ) : null}
        <ShellActionButton
          aria-label={staged ? t("project.gitUnstageAll") : t("project.gitStageAll")}
          className="mr-1 size-6 opacity-0 group-hover/git-heading:opacity-100 focus-visible:opacity-100"
          disabled={pending || !gitWrite}
          size="icon-xs"
          onClick={() => staged ? onUnstage(paths) : onStage(paths)}
        >
          {staged ? <Minus /> : <Plus />}
        </ShellActionButton>
      </div>
      {open ? files.map((file) => {
        const isNewFile = file.kind === "untracked" || file.kind === "added" || (staged ? file.indexStatus === "A" : file.worktreeStatus === "A");
        const handleOpen = (pinned: boolean) => {
          if (!staged && isNewFile && onOpenFile) {
            onOpenFile({ rootID, path: file.path }, pinned);
          } else {
            const selection: ProjectGitDiffSelection = {
              rootID,
              path: file.path,
              originalPath: file.originalPath,
              staged,
              view: "git-diff",
            };
            onOpenDiff(selection, pinned);
          }
        };
        return (
          <ContextMenu key={`${group}:${file.path}`}>
            <ContextMenuTrigger asChild>
              <div className="group/git-file flex h-7 min-w-0 items-center hover:bg-accent hover:text-accent-foreground">
                <button
                  className="flex h-full min-w-0 flex-1 select-none items-center gap-1.5 pl-2 text-left text-xs"

                  type="button"
                  onClick={() => handleOpen(false)}
                  onDoubleClick={() => handleOpen(true)}
                >
                  <ProjectFileTypeIcon className="size-3.5" path={file.path} />
                  <span className="min-w-0 flex-1 truncate">{projectFileName(file.path)}</span>
                  <span className="min-w-0 max-w-20 truncate text-[10px] text-muted-foreground">{file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : ""}</span>
                </button>
                <div className="hidden shrink-0 items-center group-hover/git-file:flex! group-focus-within/git-file:flex!">
                  <ShellActionButton
                    aria-label={staged ? t("project.gitUnstage") : t("project.gitStage")}
                    className="size-6"
                    disabled={pending || !gitWrite}
                    size="icon-xs"
                    onClick={() => staged ? onUnstage(projectGitMutationPaths([file])) : onStage(projectGitMutationPaths([file]))}
                  >
                    {staged ? <Minus /> : <Plus />}
                  </ShellActionButton>
                  {group === "working" ? (
                    <ShellActionButton
                      aria-label={t("project.gitDiscard")}
                      className="size-6"
                      disabled={pending || !gitWrite}
                      size="icon-xs"
                      onClick={() => onDiscard({ files: [file], rootID })}
                    >
                      <Undo2 />
                    </ShellActionButton>
                  ) : null}
                </div>
                <span className={cn("mr-2 w-3 shrink-0 text-center font-mono text-[11px] font-semibold", projectGitStatusTone(file))}>
                  {projectGitStatusLabel(file, staged)}
                </span>
              </div>
            </ContextMenuTrigger>
            <AppContextMenuContent>
              <AppContextMenuItem disabled={pending || !gitWrite} onSelect={() => staged ? onUnstage(projectGitMutationPaths([file])) : onStage(projectGitMutationPaths([file]))}>
                {staged ? null : <Plus />}
                {staged ? t("project.gitUnstage") : t("project.gitStage")}
              </AppContextMenuItem>
              {group === "working" ? (
                <>
                  <AppContextMenuSeparator />
                  <AppContextMenuItem disabled={pending || !gitWrite} variant="destructive" onSelect={() => onDiscard({ files: [file], rootID })}>
                    <Undo2 />
                    {t("project.gitDiscard")}
                  </AppContextMenuItem>
                </>
              ) : null}
            </AppContextMenuContent>
          </ContextMenu>
        );
      }) : null}
    </div>
  );
}

function projectGitMutationPaths(files: ProjectGitStatusFile[]) {
  return Array.from(new Set(files.flatMap((file) => (
    file.originalPath ? [file.path, file.originalPath] : [file.path]
  ))));
}

function GitDiscardDialog({ pending, request, onCancel, onConfirm }: {
  pending: boolean;
  request?: GitDiscardRequest;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const { gitWrite } = useClientCapabilities();
  const hasUntracked = request?.files.some((file) => file.kind === "untracked");
  return (
    <AlertDialog open={Boolean(request)} onOpenChange={(open) => !open && !pending && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("project.gitDiscardTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(hasUntracked ? "project.gitDiscardUntrackedDescription" : "project.gitDiscardDescription")
              .replace("{count}", String(request?.files.length || 0))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="max-h-32 overflow-auto rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px]">
          {request?.files.map((file) => <div key={file.path} className="truncate" >{file.path}</div>)}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending || !gitWrite}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction disabled={pending || !gitWrite} variant="destructive" onClick={onConfirm}>
            {pending ? <Spinner /> : null}{t("project.gitDiscardConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ProjectGitMessage({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">{children}</div>;
}

async function runGitPathMutation(
  paths: string[],
  operation: (batch: string[]) => Promise<ProjectGitStatus>,
): Promise<ProjectGitStatus> {
  let status: ProjectGitStatus | undefined;
  for (let offset = 0; offset < paths.length; offset += 512) {
    status = await operation(paths.slice(offset, offset + 512));
  }
  if (!status) throw new Error("Git operation requires at least one path");
  return status;
}
