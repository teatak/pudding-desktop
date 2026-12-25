import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Undo2,
  X,
} from "@/components/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { commitGitOnce, forgetGitAttempt, gitCommitAttempt } from "@/lib/projectGitRequests";
import { toast } from "@/lib/notifications";
import { useImeCompositionGuard } from "@/hooks/useImeCompositionGuard";
import { primaryShortcut } from "@/lib/keyboardShortcuts";

import {
  abortProjectGitMerge,
  APIError,
  discardProjectGit,
  fetchProjectGit,
  generateProjectGitCommitMessage,
  getProjectGitLog,
  getSettings,
  initializeProjectGit,
  publishProjectGit,
  pullProjectGit,
  pushProjectGit,
  resolveProjectGitConflicts,
  stageProjectGit,
  undoProjectGitCommit,
  unstageProjectGit,
  type ProjectGitCommitLogEntry,
  type ProjectGitStatus,
  type ProjectGitStatusFile,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { codexProfileID, isACPAgent } from "@/lib/modelCatalog";
import { gitCommitLanguageSetting, SETTINGS_KEYS } from "@/lib/appSettings";
import {
  AppContextMenuContent,
  AppContextMenuItem,
  AppContextMenuSeparator,
  AppDropdownMenuContent,
  AppDropdownMenuItem,
} from "@/components/AppMenu";
import { ShellActionButton } from "@/components/ShellActionButton";
import { AppTooltip, TruncatedTooltip } from "@/components/AppTooltip";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

import { projectFileName } from "../projectPaths";
import { ProjectFileTypeIcon } from "../ProjectFileTypeIcon";
import { antigravityWarningToastMessage, parseAntigravityWarning } from "@/components/transcript/TurnErrorRow";
import type { ProjectGitCommitSelection, ProjectGitDiffSelection, ProjectSelection } from "../types";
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
const inlineButtonOperations = new Set<string>([
  "project.gitFetch",
  "project.gitPull",
  "project.gitPush",
  "project.gitPublishBranch",
  "project.gitCommit",
  "project.gitGenerateCommitMessage",
]);
type GitRemoteRequest = { rootID: string; operation: keyof typeof remoteOperationLabels; upstream?: string; committedHead?: string };
type GitCommitRequest = {
  rootID: string;
  message: string;
  stageAll: boolean;
  amend: boolean;
  expectedRevision: string;
  pushAfterCommit?: { branch: string; upstream?: string };
};

function projectGitBranchStatusSuffix(status?: ProjectGitStatus): string {
  if (!status || status.clean) return "";
  const hasStaged = status.stagedCount > 0;
  const hasWorking = (status.fileCount - status.stagedCount) > 0 || status.files.some(isProjectGitWorking);
  if (hasWorking && hasStaged) return "*+";
  if (hasStaged) return "+";
  if (hasWorking) return "*";
  return "*";
}

function useGitCollapsed(section?: "repos" | "changes" | "commits") {
  const key = section && `pudding.project.git.${section}Collapsed`;
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return key ? window.localStorage.getItem(key) === "true" : false;
    } catch {
      return false;
    }
  });
  function toggle() {
    setCollapsed(!collapsed);
    if (!key) return;
    try {
      window.localStorage.setItem(key, String(!collapsed));
    } catch {
      // Keep the panel usable when local storage is unavailable.
    }
  }
  return [collapsed, toggle] as const;
}

const GIT_REPOS_HEIGHT_KEY = "pudding.project.git.reposHeight";
const GIT_COMMITS_HEIGHT_KEY = "pudding.project.git.commitsHeight";

function readStoredHeight(key: string): number | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = Number(window.localStorage.getItem(key));
    return Number.isFinite(raw) && raw > 0 ? raw : undefined;
  } catch {
    return undefined;
  }
}

function writeStoredHeight(key: string, value: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Ignore storage errors.
  }
}

export function ProjectGitSection({ active = true, dirtyRootIDs, projectID, repositories, sessionID, token, uiState, onUIStateChange, onOpenCommit, onOpenDiff, onOpenFile }: {
  active?: boolean;
  dirtyRootIDs: ReadonlySet<string>;
  projectID?: string;
  repositories: ProjectGitRepositoryState[];
  sessionID: string;
  token: string;
  uiState: ProjectGitUIState;
  onUIStateChange: (update: (current: ProjectGitUIState) => ProjectGitUIState) => void;
  onOpenCommit?: (selection: ProjectGitCommitSelection, pinned: boolean) => void;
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
      const commit = typeof request !== "string" && "message" in request;
      return {
        rootID: typeof request === "string" ? request : request.rootID,
        commit,
        pushAfterCommit: commit && "pushAfterCommit" in request && Boolean(request.pushAfterCommit),
        label,
      };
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
  const [reposCollapsed, toggleRepos] = useGitCollapsed("repos");
  const [commitsCollapsed, toggleCommits] = useGitCollapsed("commits");
  const [reposHeight, setReposHeight] = useState<number | undefined>(() => readStoredHeight(GIT_REPOS_HEIGHT_KEY));
  const [commitsHeight, setCommitsHeight] = useState<number>(() => readStoredHeight(GIT_COMMITS_HEIGHT_KEY) ?? 200);
  const sectionRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [amendRootIDs, setAmendRootIDs] = useState<Record<string, boolean>>({});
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
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectGitLog(sessionID, status.rootID) });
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
    mutationFn: ({ message, rootID, stageAll, amend, expectedRevision }: GitCommitRequest) => (
      commitGitOnce(queryClient, token, sessionID, rootID, { message, stageAll, amend, expectedRevision })
    ),
    onSuccess: (status, { rootID, pushAfterCommit }) => {
      applyStatus(status);
      setCommitMessages((current) => ({ ...current, [status.rootID]: "" }));
      setAmendRootIDs((current) => {
        if (!current[status.rootID]) return current;
        const next = { ...current };
        delete next[status.rootID];
        return next;
      });
      if (!pushAfterCommit) return;
      if (!status.head || status.detached || status.branch !== pushAfterCommit.branch || status.upstream !== pushAfterCommit.upstream) {
        toast.warning(t("project.gitCommitted"), { description: t("project.gitReviewRequired") });
        return;
      }
      runRemoteOperation({ rootID, operation: status.upstream ? "push" : "publish", committedHead: status.head });
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
    onSettled: (status, _error, { pushAfterCommit }) => {
      // The remote mutation refreshes the repository when the second step finishes.
      if (!status || !pushAfterCommit) void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] });
    },
  });
  const undoCommitMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitUndoCommit" },
    mutationFn: ({ rootID, expectedRevision }: { rootID: string; expectedRevision?: string; subject?: string }) =>
      undoProjectGitCommit(
        token,
        sessionID,
        rootID,
        expectedRevision ? { clientRequestID: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, expectedRevision } : undefined,
      ),
    onSuccess: (status, { subject }) => {
      applyStatus(status);
      setAmendRootIDs((current) => {
        if (!current[status.rootID]) return current;
        const next = { ...current };
        delete next[status.rootID];
        return next;
      });
      if (subject) {
        setCommitMessages((current) => (current[status.rootID]?.trim() ? current : { ...current, [status.rootID]: subject }));
      }
      toast.success(t("project.gitCommitUndone"));
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] }); },
  });
  const abortMergeMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitAbortMerge" },
    mutationFn: (rootID: string) => abortProjectGitMerge(token, sessionID, rootID),
    onSuccess: (status) => {
      applyStatus(status, true);
      setCommitMessages((current) => ({ ...current, [status.rootID]: "" }));
      toast.success(t("project.gitMergeAborted"));
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] }); },
  });
  const resolveConflictMutation = useMutation({
    mutationKey,
    meta: { label: "project.gitConflicts" },
    mutationFn: ({ paths, rootID, strategy }: { paths: string[]; rootID: string; strategy: "ours" | "theirs" }) =>
      resolveProjectGitConflicts(token, sessionID, rootID, paths, strategy),
    onSuccess: (status) => {
      applyStatus(status, true);
      toast.success(t("project.gitConflictResolved"));
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project", "git"] }); },
  });
  const activeLogRootID = active && activeRepository?.status?.available ? activeRepository.root.id : undefined;
  const [commitLimit, setCommitLimit] = useState(10);
  useEffect(() => {
    setCommitLimit(10);
  }, [activeLogRootID]);
  const logQuery = useQuery({
    queryKey: queryKeys.projectGitLog(sessionID, activeLogRootID ?? "", commitLimit),
    queryFn: () => getProjectGitLog(token, sessionID, activeLogRootID!, commitLimit),
    enabled: Boolean(activeLogRootID),
    placeholderData: (previous) => previous,
    staleTime: 15_000,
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
    onError: (error, { rootID, operation, upstream, committedHead }) => {
      if (operation === "fetch") {
        onUIStateChange((current) => ({ ...current, remoteChecks: { ...current.remoteChecks, [rootID]: { upstream, error } } }));
      } else if (committedHead) {
        const description = error instanceof APIError && error.code === `git_${operation}_failed`
          ? error.detail : projectGitOperationError(error, t);
        toast.error(t(operation === "push" ? "project.gitCommittedPushFailed" : "project.gitCommittedPublishFailed"), { description });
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
  const activeMergeRootID = activeRepository?.status?.merging ? activeRepository.root.id : undefined;
  const activeMergeMessage = activeRepository?.status?.merging ? activeRepository.status.mergeMessage : undefined;
  useEffect(() => {
    if (!activeMergeRootID || !activeMergeMessage) return;
    setCommitMessages((current) => (current[activeMergeRootID]?.trim() ? current : { ...current, [activeMergeRootID]: activeMergeMessage }));
  }, [activeMergeMessage, activeMergeRootID]);
  const [generatingRootIDs, setGeneratingRootIDs] = useState<Record<string, boolean>>({});
  const handleGenerate = useCallback(async (rootID: string, choice: CommitModel): Promise<"unavailable" | void> => {
    setGeneratingRootIDs((current) => ({ ...current, [rootID]: true }));
    try {
      const commitLangPref = gitCommitLanguageSetting(settingsQuery.data?.settings?.[SETTINGS_KEYS.gitCommitLanguage]);
      const language = commitLangPref === "auto" ? locale : commitLangPref;
      const data = await generateProjectGitCommitMessage(token, sessionID, rootID, choice.provider, choice.model, language, choice.codexAccountID);
      if (mountedRef.current && data.message) {
        const warning = parseAntigravityWarning(data.message);
        if (warning) {
          toast.error(antigravityWarningToastMessage(warning, t));
          return;
        }
        forgetGitAttempt(queryClient, token, sessionID, rootID, "commit");
        setCommitMessages((current) => ({ ...current, [rootID]: data.message }));
        inputRefs.current[rootID]?.focus();
      }
    } catch (error) {
      if (mountedRef.current) {
        if (error instanceof APIError && error.code === "no_model") {
          const catalogKey = choice.provider === codexProfileID ? ["desktop", "codex-models"]
            : isACPAgent(choice.provider) ? queryKeys.acpCatalog(choice.provider) : queryKeys.providers();
          void queryClient.invalidateQueries({ queryKey: catalogKey });
          toast.error(t("models.unavailableTip"));
          return "unavailable";
        }
        const warningText = error instanceof APIError ? (error.detail || error.message) : error instanceof Error ? error.message : "";
        const warning = warningText ? parseAntigravityWarning(warningText) : null;
        toast.error(warning ? antigravityWarningToastMessage(warning, t) : projectGitOperationError(error, t));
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
      <div ref={sectionRef} data-project-git-list className="flex h-full min-h-0 flex-col overflow-hidden pt-1">
        <div
          data-project-git-repositories
          style={
            !reposCollapsed && repositories.length > 1 && reposHeight
              ? { height: `${reposHeight}px` }
              : undefined
          }
          className={cn(
            "flex shrink-0 flex-col overflow-hidden",
            !reposCollapsed && repositories.length > 1 && !reposHeight && "max-h-[35%]",
            (reposCollapsed || repositories.length <= 1) && "border-b border-[var(--workspace-border)]",
          )}
        >
          {repositories.length > 1 ? (
            <button
              type="button"
              aria-expanded={!reposCollapsed}
              onClick={toggleRepos}
              className="flex h-6 w-full shrink-0 items-center gap-1 pl-2 pr-3 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground select-none"
            >
              <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", !reposCollapsed && "rotate-90")} />
              <span className="shrink-0 uppercase tracking-wider">{t("project.gitRepositories")}</span>
              {reposCollapsed && activeRepository ? (
                <span className="min-w-0 flex-1 truncate font-normal text-foreground/80">
                  · {activeRepository.root.name}
                </span>
              ) : (
                <span className="min-w-0 flex-1" />
              )}
              <span className="shrink-0 font-mono text-[10px] font-normal tabular-nums">{repositories.length}</span>
            </button>
          ) : null}
          {!reposCollapsed || repositories.length <= 1 ? (
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-1 [scrollbar-width:thin]">
              {repositories.map((repo) => {
                const isSelected = repo.root.id === activeRepository?.root.id;
                const repoPending = Boolean(generatingRootIDs[repo.root.id]) || pendingRoots.includes(repo.root.id);

                return (
                  <ProjectGitRepositoryRow
                    key={repo.root.id}
                    branchPickerOpen={openBranchPickerRootID === repo.root.id}
                    dirtyRoot={dirtyRootIDs.has(repo.root.id)}
                    gitWrite={gitWrite}
                    isSelected={isSelected}
                    multiRepo={repositories.length > 1}
                    pending={repoPending}
                    repo={repo}
                    sessionID={sessionID}
                    token={token}
                    onBranchPickerOpenChange={(next) => {
                      if (next) {
                        setOpenBranchPickerRootID(repo.root.id);
                      } else {
                        setOpenBranchPickerRootID((current) => (current === repo.root.id ? undefined : current));
                      }
                    }}
                    onSelect={() => setSelectedRootID(repo.root.id)}
                    onStatus={applyStatus}
                  />
                );
              })}
            </div>
          ) : null}
        </div>
        {repositories.length > 1 && !reposCollapsed ? (
          <VerticalResizeHandle
            label={t("project.gitRepositories")}
            onResizeStart={() => sectionRef.current?.querySelector<HTMLElement>("[data-project-git-repositories]")?.getBoundingClientRect().height ?? 140}
            onResize={(startHeight, deltaY) => {
              const containerHeight = sectionRef.current?.getBoundingClientRect().height ?? 600;
              const maxHeight = Math.max(120, Math.round(containerHeight * 0.55));
              const next = Math.max(72, Math.min(maxHeight, startHeight + deltaY));
              setReposHeight(next);
              return next;
            }}
            onResizeEnd={(finalHeight) => writeStoredHeight(GIT_REPOS_HEIGHT_KEY, finalHeight)}
          />
        ) : null}

        {/* 当前选中存储库的工作区（不重复显示仓库标题，上面已高亮） */}
        {activeRepository ? (() => {
          const repository = activeRepository;
          const status = repository.status;
          const isGenerating = Boolean(generatingRootIDs[repository.root.id]);
          const repositoryPending = isGenerating || pendingRoots.includes(repository.root.id);
          const pending = pendingOperations.find(operation => operation.rootID === repository.root.id);
          const committing = Boolean(pending?.commit);
          const operationLabel = isGenerating ? "project.gitGenerateCommitMessage" : pending?.label;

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
                  className="pudding-round-action h-7 w-full bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] text-xs hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_9%)]"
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
          const attempt = committing ? undefined : gitCommitAttempt(queryClient, token, sessionID, repository.root.id);
          const message = commitMessages[repository.root.id] ?? attempt?.message ?? "";
          const commitLabel = t(attempt ? "project.gitConfirmCommit" : status.stagedCount > 0 ? "project.gitCommitStaged" : "project.gitCommitAll");
          const check = remoteChecks[repository.root.id];
          const remoteCheck = check?.upstream === status.upstream ? check : undefined;
          const remoteChecked = Boolean(remoteCheck?.checkedAt && !remoteCheck.error);
          const upstreamHint = status.upstreamMissing ? t("project.gitUpstreamMissing", { upstream: status.upstream! })
            : !status.upstream ? t("project.gitNoUpstream") : undefined;
          const remoteCountsKnown = Boolean(remoteChecked && status.upstream && !status.upstreamMissing && !status.detached);
          const checkedTime = remoteCheck?.checkedAt
            ? new Date(remoteCheck.checkedAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
            : undefined;
          const checkedLabel = checkedTime ? t("project.gitRemoteChecked", { time: checkedTime }) : undefined;
          const fetching = operationLabel === "project.gitFetch";
          const pulling = operationLabel === "project.gitPull";
          const pushing = operationLabel === "project.gitPush" || operationLabel === "project.gitPublishBranch";
          const remoteAction = status.upstream ? "push" : "publish";
          const RemoteIcon = status.upstream ? ArrowUp : CloudUpload;
          const nothingToPush = Boolean(status.upstream && !status.upstreamMissing && status.ahead === 0);
          const retryRemote = !nothingToPush && remoteMutation.isError && Boolean(status.head) && remoteMutation.variables.rootID === repository.root.id
            && remoteMutation.variables.operation === remoteAction && remoteMutation.variables.committedHead === status.head;
          const remoteLabel = retryRemote ? t(status.upstream ? "project.gitRetryPush" : "project.gitRetryPublish") : t(remoteOperationLabels[remoteAction]);
          const isSyncedWithRemote = Boolean(remoteCountsKnown && status.ahead === 0 && status.behind === 0);
          const isAmend = Boolean(amendRootIDs[repository.root.id]) && !status.merging;
          const effectiveCommitLabel = status.merging ? t("project.gitCompleteMerge") : isAmend ? t("project.gitAmendCommit") : commitLabel;
          const canCommit = Boolean(message.trim()) && Boolean(attempt || (status.revision && status.conflictedCount === 0 && (status.merging || isAmend || status.fileCount > 0))) && !repositoryPending;
          const defaultStageAll = status.stagedCount === 0 && status.fileCount > 0;
          const pushTarget = !attempt && !isAmend && !status.merging && !status.detached && status.branch
            ? { branch: status.branch, upstream: status.upstream } : undefined;
          const pushHint = [
            effectiveCommitLabel,
            status.upstream ? `${t("project.gitPush")} → ${status.upstream}` : `${t("project.gitPublishBranch")} ${status.branch}`,
            remoteCountsKnown && status.ahead > 0 && t("project.gitPushIncludes", { count: status.ahead }),
          ].filter(Boolean).join(" · ");
          const commit = (stageAll: boolean, pushAfterCommit?: GitCommitRequest["pushAfterCommit"]) => {
            if (gitWrite && canCommit) {
              setSelectedRootID(repository.root.id);
              setCommitMessages((current) => ({ ...current, [repository.root.id]: message }));
              commitMutation.mutate({ message: message.trim(), rootID: repository.root.id, stageAll, amend: isAmend, expectedRevision: status.revision!, pushAfterCommit });
            }
          };

          return (
            <div ref={workspaceRef} key={repository.root.id} className="flex min-h-0 flex-1 flex-col pb-1">
              <div data-project-git-actions className="shrink-0">
                <div data-project-git-remote className="space-y-1.5 border-b border-[var(--workspace-border)] px-2 py-2">
                  <div className="flex items-center gap-1">
                    <Button
                      aria-label={t("project.gitPull")}
                      className={cn(
                        "pudding-round-action h-7 min-w-0 flex-1 gap-1 px-2 text-xs font-normal",
                        remoteCountsKnown && status.behind > 0 && "border-border/80 bg-background font-medium text-foreground shadow-2xs hover:bg-muted/60 dark:border-input dark:bg-input/35 dark:hover:bg-input/55",
                      )}
                      variant="secondary"
                      size="sm"
                      type="button"
                      disabled={repositoryPending || !gitWrite || !status.upstream || status.upstreamMissing || status.detached}
                      title={upstreamHint}
                      onClick={() => runRemoteOperation({ rootID: repository.root.id, operation: "pull" })}
                    >
                      {pulling ? <Spinner className="size-3.5" /> : <ArrowDown className={cn("size-3.5", remoteCountsKnown && status.behind > 0 ? "text-foreground" : "text-muted-foreground")} />}
                      <span className="truncate">{t("project.gitPull")}</span>
                      {remoteCountsKnown && status.behind > 0 ? (
                        <span className="rounded-full bg-foreground/10 px-1 font-mono text-[10px] tabular-nums">{status.behind}</span>
                      ) : null}
                    </Button>
                    <Button
                      aria-label={remoteLabel}
                      className={cn(
                        "pudding-round-action h-7 min-w-0 flex-1 gap-1 px-2 text-xs font-normal",
                        remoteCountsKnown && status.ahead > 0 && "border-border/80 bg-background font-medium text-foreground shadow-2xs hover:bg-muted/60 dark:border-input dark:bg-input/35 dark:hover:bg-input/55",
                      )}
                      variant="secondary"
                      size="sm"
                      type="button"
                      disabled={repositoryPending || !gitWrite || !status.head || status.detached || nothingToPush}
                      onClick={() => runRemoteOperation({ rootID: repository.root.id, operation: remoteAction })}
                    >
                      {pushing ? <Spinner className="size-3.5" /> : !retryRemote && (
                        <RemoteIcon className={cn("size-3.5", remoteCountsKnown && status.ahead > 0 ? "text-foreground" : "text-muted-foreground")} />
                      )}
                      <span className="truncate">{pushing ? t(status.upstream ? "project.gitPushing" : "project.gitPublishing") : remoteLabel}</span>
                      {remoteCountsKnown && status.ahead > 0 ? (
                        <span className="rounded-full bg-foreground/10 px-1 font-mono text-[10px] tabular-nums">{status.ahead}</span>
                      ) : null}
                    </Button>
                    <AppTooltip content={checkedLabel ? `${t("project.gitFetch")} · ${checkedLabel}` : t("project.gitFetch")}>
                      <Button
                        aria-label={t("project.gitFetch")}
                        className="h-7 w-7 shrink-0 px-0 text-muted-foreground hover:text-foreground"
                        variant="secondary"
                        size="icon-sm"
                        type="button"
                        disabled={repositoryPending || !gitWrite}
                        onClick={() => runRemoteOperation({ rootID: repository.root.id, operation: "fetch", upstream: status.upstream })}
                      >
                        {fetching ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
                      </Button>
                    </AppTooltip>
                  </div>
                  {remoteCheck?.error ? (
                    <p role="alert" className="break-words text-[11px] leading-snug text-destructive">{projectGitOperationError(remoteCheck.error, t)}</p>
                  ) : null}
                  {upstreamHint ? (
                    <p className="text-[11px] leading-snug text-muted-foreground">{upstreamHint}</p>
                  ) : null}
                </div>
                {operationLabel && !inlineButtonOperations.has(operationLabel) ? <div role="status" className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-muted-foreground"><Spinner className="size-3.5" />{t("project.gitOperationRunning", { operation: t(operationLabel) })}</div> : null}
                {dirtyRootIDs.has(repository.root.id) ? <p data-project-git-unsaved className="px-2 py-1.5 text-[11px] text-muted-foreground">{t("project.gitUnsavedNotCommitted")}</p> : null}
                {status.merging ? (
                  <div
                    data-project-git-merging
                    className="flex items-center justify-between gap-2 border-b border-[var(--workspace-border)] bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-700 dark:bg-amber-500/15 dark:text-amber-400"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 font-medium">
                      <GitMerge className="size-3.5 shrink-0" />
                      <span className="truncate">{t("project.gitMergingBanner")}</span>
                    </span>
                    {gitWrite ? (
                      <Button
                        className="pudding-round-action h-6 shrink-0 px-2 text-[11px]"
                        disabled={repositoryPending}
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={() => abortMergeMutation.mutate(repository.root.id)}
                      >
                        {abortMergeMutation.isPending ? <Spinner className="size-3" /> : null}
                        {t("project.gitAbortMerge")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {gitWrite ? (
                  attempt || !status.clean || isAmend || status.merging ? (
                    <form
                      className="space-y-1.5 px-2 py-1.5"
                      onSubmit={(event) => {
                        event.preventDefault();
                        commit(defaultStageAll);
                      }}
                    >
                      {isAmend ? (
                        <div className="flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                          <span className="font-medium text-foreground">{t("project.gitAmendCommit")}</span>
                          <button
                            type="button"
                            aria-label={t("project.gitCancelAmend")}
                            title={t("project.gitCancelAmend")}
                            className="pudding-round-action inline-flex size-5 items-center justify-center hover:bg-interactive-hover hover:text-foreground"
                            onClick={() => {
                              setAmendRootIDs((current) => {
                                const next = { ...current };
                                delete next[repository.root.id];
                                return next;
                              });
                            }}
                          >
                            <X className="size-3" />
                          </button>
                        </div>
                      ) : null}
                      <div className="relative">
                        <Textarea
                          ref={(el) => { inputRefs.current[repository.root.id] = el; }}
                          aria-label={t("project.gitCommitMessage")}
                          aria-description={t("project.gitCommitShortcut", { shortcut: primaryShortcut("Enter").label })}
                          className="min-h-8 max-h-32 resize-none px-2.5 py-1.5 pr-14 text-xs leading-5"
                          disabled={committing || isGenerating}
                          maxLength={16 * 1024}
                          placeholder={`${t("project.gitCommitPlaceholder")} (${primaryShortcut("Enter").label})`}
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
                                commit(defaultStageAll);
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
                      <div className="@container flex flex-wrap gap-(--action-gap) [--action-gap:--spacing(1.5)] *:basis-[calc((100%-var(--action-gap))/2)]">
                        <ButtonGroup className="pudding-round-group max-w-full grow">
                          <AppTooltip content={<><span>{effectiveCommitLabel}</span><kbd>{primaryShortcut("Enter").label}</kbd></>}>
                            <Button
                              className="h-7 min-w-0 flex-auto border-r-0 px-1 text-xs"
                              disabled={!canCommit || !gitWrite}
                              size="sm"
                              type="submit"
                              variant={pushTarget ? "secondary" : "default"}
                              aria-label={effectiveCommitLabel}
                              aria-keyshortcuts={primaryShortcut("Enter").aria}
                            >
                              {committing && !pending?.pushAfterCommit ? <Spinner className="size-3.5" /> : !pushTarget ? <GitCommitHorizontal /> : null}
                              <span className="truncate">{pushTarget ? t("project.gitCommit") : effectiveCommitLabel}</span>
                            </Button>
                          </AppTooltip>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                aria-label={t("project.gitMoreActions")}
                                className="relative h-7 w-6 px-0 before:absolute before:inset-y-1.5 before:left-0 before:w-px before:bg-current/20"
                                disabled={!canCommit || !gitWrite || Boolean(attempt)}
                                size="sm"
                                type="button"
                                variant={pushTarget ? "secondary" : "default"}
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
                        {pushTarget ? (
                          <AppTooltip content={pushHint}>
                            <Button
                              className="pudding-round-action h-7 max-w-full grow px-1 text-xs"
                              disabled={!canCommit || !gitWrite}
                              size="sm"
                              type="button"
                              aria-description={pushHint}
                              onClick={() => commit(defaultStageAll, pushTarget)}
                            >
                              {pending?.pushAfterCommit ? <Spinner className="size-3.5" /> : (
                                <RemoteIcon className={status.upstream ? "hidden @min-[190px]:block" : "hidden @min-[230px]:block"} />
                              )}
                              <span className="truncate">
                                {pending?.pushAfterCommit ? t("project.gitCommitting") : t(status.upstream ? "project.gitCommitAndPush" : "project.gitCommitAndPublish")}
                              </span>
                            </Button>
                          </AppTooltip>
                        ) : null}
                      </div>
                    </form>
                  ) : null
                ) : (
                  <p className="px-2.5 py-1.5 text-[11px] text-muted-foreground">{t("remote.gitReadOnly")}</p>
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
                      onResolveConflict={(paths, strategy) => resolveConflictMutation.mutate({ paths, rootID: repository.root.id, strategy })}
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
                ) : !attempt ? (
                  <div
                    data-project-git-clean
                    className="flex flex-col items-center px-4 py-6 text-center select-none"
                  >
                    <div className="flex size-10 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                      <Check className="size-4.5 stroke-[2.5]" />
                    </div>
                    <p className="mt-2.5 text-xs font-medium text-foreground">
                      {t("project.gitCleanTitle")}
                    </p>
                    {isSyncedWithRemote ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {t("project.gitCleanSubtitle")}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {!commitsCollapsed ? (
                <VerticalResizeHandle
                  label={t("project.gitRecentCommits")}
                  onResizeStart={() => commitsHeight}
                  onResize={(startHeight, deltaY) => {
                    const containerHeight = workspaceRef.current?.getBoundingClientRect().height ?? 500;
                    const maxHeight = Math.max(160, Math.round(containerHeight * 0.72));
                    const next = Math.max(84, Math.min(maxHeight, startHeight - deltaY));
                    setCommitsHeight(next);
                    return next;
                  }}
                  onResizeEnd={(finalHeight) => writeStoredHeight(GIT_COMMITS_HEIGHT_KEY, finalHeight)}
                />
              ) : null}
              <ProjectGitRecentCommits
                canLoadMore={(logQuery.data?.commits.length ?? 0) >= commitLimit && commitLimit < 50}
                collapsed={commitsCollapsed}
                commits={logQuery.data?.commits}
                gitWrite={gitWrite}
                height={commitsHeight}
                loading={logQuery.isLoading}
                loadingMore={logQuery.isFetching && !logQuery.isLoading}
                pending={repositoryPending}
                onLoadMore={() => setCommitLimit((current) => Math.min(50, current + 20))}
                onToggleCollapsed={toggleCommits}
                onSelectCommit={(commit, pinned) => {
                  onOpenCommit?.({
                    rootID: repository.root.id,
                    path: commit.hash,
                    hash: commit.hash,
                    shortHash: commit.shortHash,
                    subject: commit.subject,
                    view: "git-commit",
                  }, pinned);
                }}
                onAmend={(commit) => {
                  setAmendRootIDs((current) => ({ ...current, [repository.root.id]: true }));
                  setCommitMessages((current) => ({ ...current, [repository.root.id]: commit.subject }));
                  window.setTimeout(() => inputRefs.current[repository.root.id]?.focus(), 0);
                }}
                onUndo={(commit) => {
                  undoCommitMutation.mutate({
                    rootID: repository.root.id,
                    expectedRevision: status.revision,
                    subject: commit.subject,
                  });
                }}
              />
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

function ProjectGitChangeGroup({ files, group, label, pending, rootID, onDiscard, onOpenDiff, onOpenFile, onResolveConflict, onStage, onUnstage }: {
  files: ProjectGitStatusFile[];
  group: GitChangeGroup;
  label: string;
  pending: boolean;
  rootID: string;
  onDiscard: (request: GitDiscardRequest) => void;
  onOpenDiff: (selection: ProjectGitDiffSelection, pinned: boolean) => void;
  onOpenFile?: (selection: ProjectSelection, pinned: boolean) => void;
  onResolveConflict?: (paths: string[], strategy: "ours" | "theirs") => void;
  onStage: (paths: string[]) => void;
  onUnstage: (paths: string[]) => void;
}) {
  const { t } = useI18n();
  const { gitWrite } = useClientCapabilities();
  const [collapsed, toggle] = useGitCollapsed(group === "working" ? "changes" : undefined);
  const open = !collapsed;
  if (files.length === 0) return null;
  const staged = group === "staged";
  const paths = projectGitMutationPaths(files);
  return (
    <div>
      <div className="group/git-heading flex h-7 items-center hover:bg-accent">
        <button className="flex h-full min-w-0 flex-1 items-center gap-1 px-2 text-left text-[11px] font-medium" type="button" aria-expanded={open} onClick={toggle}>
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
      {open ? files.map((file) => (
        <ProjectGitFileRow
          key={`${group}:${file.path}`}
          file={file}
          gitWrite={gitWrite}
          group={group}
          pending={pending}
          rootID={rootID}
          staged={staged}
          onDiscard={onDiscard}
          onOpenDiff={onOpenDiff}
          onOpenFile={onOpenFile}
          onResolveConflict={onResolveConflict}
          onStage={onStage}
          onUnstage={onUnstage}
        />
      )) : null}
    </div>
  );
}

function ProjectGitRepositoryRow({
  branchPickerOpen,
  dirtyRoot,
  gitWrite,
  isSelected,
  multiRepo,
  pending,
  repo,
  sessionID,
  token,
  onBranchPickerOpenChange,
  onSelect,
  onStatus,
}: {
  branchPickerOpen: boolean;
  dirtyRoot: boolean;
  gitWrite: boolean;
  isSelected: boolean;
  multiRepo: boolean;
  pending: boolean;
  repo: ProjectGitRepositoryState;
  sessionID: string;
  token: string;
  onBranchPickerOpenChange: (open: boolean) => void;
  onSelect: () => void;
  onStatus: (status: ProjectGitStatus, worktreeChanged?: boolean) => void;
}) {
  const { t } = useI18n();
  const nameRef = useRef<HTMLSpanElement>(null);
  const status = repo.status;
  const isDirty = Boolean(status && !status.clean);
  const branchSuffix = projectGitBranchStatusSuffix(status);

  return (
    <div
      className={cn(
        "group/repo relative flex h-7 cursor-default select-none items-center gap-1.5 rounded-md pl-2 pr-1 text-xs transition-colors",
        isSelected
          ? "bg-accent font-medium text-accent-foreground shadow-xs"
          : "text-muted-foreground hover:bg-interactive-hover hover:text-foreground",
      )}
    >
      <TruncatedTooltip content={repo.root.name} textRef={nameRef}>
        <button
          type="button"
          aria-pressed={isSelected}
          className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          onClick={onSelect}
        >
          <GitBranch className={cn("size-3.5 shrink-0", isSelected ? "text-foreground" : "text-muted-foreground")} />
          <span ref={nameRef} className={cn("min-w-0 flex-1 truncate", isSelected && "font-semibold text-foreground")}>
            {repo.root.name}
          </span>
        </button>
      </TruncatedTooltip>
      {status?.available ? (
        <div className="pointer-events-none relative z-10 flex shrink-0 items-center gap-1">
          {status.fileCount > 0 ? (
            <span
              data-project-git-repo-count
              className={cn(
                "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[10px] font-medium tabular-nums",
                isSelected
                  ? "bg-foreground/10 text-foreground dark:bg-foreground/15"
                  : "bg-foreground/6 text-muted-foreground dark:bg-foreground/10",
              )}
            >
              {status.fileCount}
            </span>
          ) : null}
          {status.behind > 0 ? (
            <span
              data-project-git-repo-behind
              className="inline-flex h-4 items-center rounded-full bg-sky-500/10 px-1 font-mono text-[10px] font-medium tabular-nums text-sky-600 dark:bg-sky-500/15 dark:text-sky-400"
            >
              <ArrowDown className="size-2.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">{t("project.gitPull")} </span>{status.behind}
            </span>
          ) : null}
          {status.ahead > 0 ? (
            <span
              data-project-git-repo-ahead
              className="inline-flex h-4 items-center rounded-full bg-emerald-500/10 px-1 font-mono text-[10px] font-medium tabular-nums text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400"
            >
              <ArrowUp className="size-2.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">{t("project.gitPush")} </span>{status.ahead}
            </span>
          ) : null}
          <div className="pointer-events-auto flex items-center">
            <ProjectGitBranchPicker
              branch={status.detached ? undefined : status.branch}
              head={status.head}
              dirty={isDirty}
              statusSuffix={branchSuffix}
              disabled={pending || !gitWrite}
              hasUnsavedChanges={dirtyRoot}
              open={branchPickerOpen}
              revealChevronOnHover={!isSelected && multiRepo}
              onOpenChange={onBranchPickerOpenChange}
              rootID={repo.root.id}
              sessionID={sessionID}
              token={token}
              onStatus={onStatus}
            />
          </div>
        </div>
      ) : repo.loading ? (
        <Spinner className="pointer-events-none mr-1 size-3 text-muted-foreground" />
      ) : null}
    </div>
  );
}

function ProjectGitFileRow({
  file,
  gitWrite,
  group,
  pending,
  rootID,
  staged,
  onDiscard,
  onOpenDiff,
  onOpenFile,
  onResolveConflict,
  onStage,
  onUnstage,
}: {
  file: ProjectGitStatusFile;
  gitWrite: boolean;
  group: GitChangeGroup;
  pending: boolean;
  rootID: string;
  staged: boolean;
  onDiscard: (request: GitDiscardRequest) => void;
  onOpenDiff: (selection: ProjectGitDiffSelection, pinned: boolean) => void;
  onOpenFile?: (selection: ProjectSelection, pinned: boolean) => void;
  onResolveConflict?: (paths: string[], strategy: "ours" | "theirs") => void;
  onStage: (paths: string[]) => void;
  onUnstage: (paths: string[]) => void;
}) {
  const { t } = useI18n();
  const nameRef = useRef<HTMLSpanElement>(null);
  const dirRef = useRef<HTMLSpanElement>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);

  const isTruncated = useCallback(() => {
    if (file.originalPath) return true;
    const nameEl = nameRef.current;
    const dirEl = dirRef.current;
    return Boolean(
      (nameEl && nameEl.scrollWidth > nameEl.clientWidth)
      || (dirEl && dirEl.scrollWidth > dirEl.clientWidth),
    );
  }, [file.originalPath]);

  useEffect(() => {
    if (!tooltipOpen) return;
    const nameEl = nameRef.current;
    const dirEl = dirRef.current;
    if (!nameEl && !dirEl) return;
    const observer = new ResizeObserver(() => {
      if (!isTruncated()) setTooltipOpen(false);
    });
    if (nameEl) observer.observe(nameEl);
    if (dirEl) observer.observe(dirEl);
    return () => observer.disconnect();
  }, [tooltipOpen, isTruncated, file.path]);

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
  const fileName = projectFileName(file.path);
  const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
  const tooltipText = file.originalPath ? `${file.originalPath} → ${file.path}` : file.path;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="group/git-file flex h-7 min-w-0 items-center hover:bg-accent hover:text-accent-foreground">
          <Tooltip open={tooltipOpen} onOpenChange={(next) => setTooltipOpen(Boolean(next && isTruncated()))}>
            <TooltipTrigger asChild>
              <button
                className="flex h-full min-w-0 flex-1 select-none items-center gap-1.5 pl-2 pr-1 text-left text-xs"
                type="button"
                onClick={() => handleOpen(false)}
                onDoubleClick={() => handleOpen(true)}
              >
                <ProjectFileTypeIcon className="size-3.5 shrink-0" path={file.path} />
                <span ref={nameRef} className="min-w-0 shrink truncate text-foreground">{fileName}</span>
                {dir ? (
                  <span
                    ref={dirRef}
                    className="min-w-0 flex-1 truncate text-left text-[10px] text-muted-foreground/80 [direction:rtl]"
                  >
                    <bdi>{dir}</bdi>
                  </span>
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" collisionPadding={8} className="max-w-[min(24rem,var(--radix-tooltip-content-available-width))] break-all">
              {tooltipText}
            </TooltipContent>
          </Tooltip>
          <div className="hidden shrink-0 items-center group-hover/git-file:flex! group-focus-within/git-file:flex!">
            {group === "conflicted" && onResolveConflict ? (
              <>
                <AppTooltip content={t("project.gitUseOurs")}>
                  <button
                    type="button"
                    disabled={pending || !gitWrite}
                    className="pudding-round-action mr-0.5 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-interactive-hover hover:text-foreground disabled:opacity-40"
                    onClick={() => onResolveConflict([file.path], "ours")}
                  >
                    Ours
                  </button>
                </AppTooltip>
                <AppTooltip content={t("project.gitUseTheirs")}>
                  <button
                    type="button"
                    disabled={pending || !gitWrite}
                    className="pudding-round-action mr-0.5 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-interactive-hover hover:text-foreground disabled:opacity-40"
                    onClick={() => onResolveConflict([file.path], "theirs")}
                  >
                    Theirs
                  </button>
                </AppTooltip>
              </>
            ) : null}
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
        {group === "conflicted" && onResolveConflict ? (
          <>
            <AppContextMenuItem disabled={pending || !gitWrite} onSelect={() => onResolveConflict([file.path], "ours")}>
              <Check />
              {t("project.gitUseOurs")}
            </AppContextMenuItem>
            <AppContextMenuItem disabled={pending || !gitWrite} onSelect={() => onResolveConflict([file.path], "theirs")}>
              <Check />
              {t("project.gitUseTheirs")}
            </AppContextMenuItem>
            <AppContextMenuSeparator />
          </>
        ) : null}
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

function ProjectGitRecentCommits({
  canLoadMore,
  collapsed,
  commits,
  gitWrite,
  height,
  loading,
  loadingMore,
  pending,
  onAmend,
  onLoadMore,
  onSelectCommit,
  onToggleCollapsed,
  onUndo,
}: {
  canLoadMore: boolean;
  collapsed: boolean;
  commits?: ProjectGitCommitLogEntry[];
  gitWrite: boolean;
  height: number;
  loading: boolean;
  loadingMore: boolean;
  pending: boolean;
  onAmend: (commit: ProjectGitCommitLogEntry) => void;
  onLoadMore: () => void;
  onSelectCommit: (commit: ProjectGitCommitLogEntry, pinned: boolean) => void;
  onToggleCollapsed: () => void;
  onUndo: (commit: ProjectGitCommitLogEntry) => void;
}) {
  const { locale, t } = useI18n();
  const list = commits ?? [];
  const formatRelativeTime = (iso: string) => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "";
    const diffSec = Math.round((ms - Date.now()) / 1000);
    const abs = Math.abs(diffSec);
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "narrow" });
    if (abs < 60) return rtf.format(diffSec, "second");
    const diffMin = Math.round(diffSec / 60);
    if (Math.abs(diffMin) < 60) return rtf.format(diffMin, "minute");
    const diffHour = Math.round(diffMin / 60);
    if (Math.abs(diffHour) < 24) return rtf.format(diffHour, "hour");
    const diffDay = Math.round(diffHour / 24);
    if (Math.abs(diffDay) < 30) return rtf.format(diffDay, "day");
    return new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" }).format(ms);
  };

  return (
    <div
      data-project-git-recent-commits
      style={!collapsed ? { height: `${height}px` } : undefined}
      className={cn(
        "flex shrink-0 flex-col overflow-hidden",
        collapsed && "border-t border-[var(--workspace-border)] pt-1",
      )}
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggleCollapsed}
        className="flex h-6 w-full shrink-0 items-center gap-1 pl-2 pr-3 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground select-none"
      >
        <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", !collapsed && "rotate-90")} />
        <span className="min-w-0 flex-1 truncate uppercase tracking-wider">{t("project.gitRecentCommits")}</span>
        {list.length > 0 ? (
          <span className="font-mono text-[10px] font-normal tabular-nums">{list.length}</span>
        ) : null}
      </button>
      {!collapsed ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 py-1 [scrollbar-width:thin]">
          {loading && list.length === 0 ? (
            <div className="flex items-center gap-1.5 px-2 py-2 text-[11px] text-muted-foreground">
              <Spinner className="size-3" />
              <span>{t("common.loading")}</span>
            </div>
          ) : list.length === 0 ? (
            <p className="px-2 py-2 text-[11px] text-muted-foreground">{t("project.gitNoCommits")}</p>
          ) : (
            <div className="space-y-0.5">
              {list.map((commit, index) => {
                const canRewrite = index === 0 && commit.unpushed && gitWrite;
                return (
                  <div
                    key={commit.hash}
                    className="group/commit relative flex h-7 items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground"
                  >
                    <button
                      type="button"
                      title={`${commit.subject}\n${commit.shortHash} · ${commit.author}`}
                      className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
                      onClick={() => onSelectCommit(commit, false)}
                      onDoubleClick={() => onSelectCommit(commit, true)}
                    >
                      {commit.unpushed ? (
                        <span
                          aria-label={t("project.gitUnpushed")}
                          title={t("project.gitUnpushed")}
                          className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                        />
                      ) : (
                        <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/30" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-foreground/90">{commit.subject}</span>
                    </button>
                    <div className="relative z-10 flex shrink-0 items-center gap-1">
                      {canRewrite ? (
                        <div className="hidden items-center gap-0.5 group-hover/commit:flex group-focus-within/commit:flex">
                          <AppTooltip content={t("project.gitAmendCommit")}>
                            <button
                              type="button"
                              aria-label={t("project.gitAmendCommit")}
                              disabled={pending}
                              className="pudding-round-action inline-flex size-5 items-center justify-center text-muted-foreground hover:bg-background/80 hover:text-foreground disabled:opacity-40"
                              onClick={() => onAmend(commit)}
                            >
                              <Pencil className="size-3" />
                            </button>
                          </AppTooltip>
                          <AppTooltip content={t("project.gitUndoCommit")}>
                            <button
                              type="button"
                              aria-label={t("project.gitUndoCommit")}
                              disabled={pending}
                              className="pudding-round-action inline-flex size-5 items-center justify-center text-muted-foreground hover:bg-background/80 hover:text-foreground disabled:opacity-40"
                              onClick={() => onUndo(commit)}
                            >
                              <Undo2 className="size-3" />
                            </button>
                          </AppTooltip>
                        </div>
                      ) : null}
                      <span className={cn("text-[10px] tabular-nums text-muted-foreground/65", canRewrite && "group-hover/commit:hidden group-focus-within/commit:hidden")}>
                        {formatRelativeTime(commit.authoredAt)}
                      </span>
                    </div>
                  </div>
                );
              })}
              {canLoadMore ? (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                  className="mt-1 flex h-6 w-full items-center justify-center gap-1.5 rounded-md text-[11px] text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground disabled:opacity-50"
                >
                  {loadingMore ? <Spinner className="size-3" /> : null}
                  {t("project.gitLoadMoreCommits")}
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function VerticalResizeHandle({
  label,
  onResize,
  onResizeEnd,
  onResizeStart,
}: {
  label: string;
  onResize: (startHeight: number, deltaY: number) => number;
  onResizeEnd: (finalHeight: number) => void;
  onResizeStart: () => number;
}) {
  const dragRef = useRef<{ startY: number; startHeight: number; latestHeight: number } | null>(null);

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      data-project-git-resize-handle
      className="relative z-10 h-px w-full shrink-0 cursor-ns-resize touch-none bg-[var(--workspace-border)] select-none after:absolute after:inset-x-0 after:top-1/2 after:h-2 after:-translate-y-1/2 after:cursor-ns-resize after:content-['']"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const startHeight = onResizeStart();
        dragRef.current = { startY: event.clientY, startHeight, latestHeight: startHeight };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!dragRef.current) return;
        const deltaY = event.clientY - dragRef.current.startY;
        dragRef.current.latestHeight = onResize(dragRef.current.startHeight, deltaY);
      }}
      onPointerUp={(event) => {
        if (!dragRef.current) return;
        const finalHeight = dragRef.current.latestHeight;
        dragRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        onResizeEnd(finalHeight);
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
    />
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
