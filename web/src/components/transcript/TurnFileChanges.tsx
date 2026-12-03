import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Columns2, Eye, FileDiff, Redo2, Undo2 } from "@/components/icons";
import { useState, useSyncExternalStore } from "react";
import { toast } from "@/lib/notifications";

import { APIError, type TurnFileChange } from "@/api/client";
import { ProjectFileTypeIcon } from "@/components/project/ProjectFileTypeIcon";
import { replayTurnFileChanges, subscribeTurnFileChangeRequests, turnFileChangeRequestStatus } from "@/lib/turnFileChangeRequests";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { turnFileChangeLabel, turnFileDiffChanges, turnFilePathParts } from "@/lib/turnFileChanges";
import { cn } from "@/lib/utils";
import { openTurnFileChanges } from "@/state/filePreviewStore";
import { requestProjectFileReveal } from "@/state/projectRevealStore";

// 窄卡片下操作按钮只留图标:三个按钮都有 aria-label,横挤时先让文件名保住位置。
const NARROW_ACTION_CLASS =
  "@max-[28rem]:size-7 @max-[28rem]:justify-center @max-[28rem]:gap-0 @max-[28rem]:px-0";
const FILE_PREVIEW_COUNT = 3;

export function TurnFileChanges({ changes, fileChangeState, fileChangeRevision, sessionID, token, turnID }: {
  changes: TurnFileChange[];
  fileChangeState?: "applied" | "undone";
  fileChangeRevision?: number;
  sessionID: string;
  token: string;
  turnID: string;
}) {
  const capabilities = useClientCapabilities();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(true);
  const [showAllFiles, setShowAllFiles] = useState(false);
  const visibleChanges = showAllFiles ? changes : changes.slice(0, FILE_PREVIEW_COUNT);
  const hiddenFileCount = changes.length - FILE_PREVIEW_COUNT;
  const additions = changes.reduce((sum, change) => sum + change.additions, 0);
  const deletions = changes.reduce((sum, change) => sum + change.deletions, 0);
  const maxDeletionChars = changes.reduce(
    (max, change) => Math.max(max, change.deletions > 0 ? String(change.deletions).length + 1 : 0),
    0,
  );
  const summary = t(
    changes.length === 1 ? "transcript.turnFilesSummaryOne" : "transcript.turnFilesSummary",
  ).replace("{count}", String(changes.length));
  const state = fileChangeState;
  const displayState = state || "applied";
  const reversible = capabilities.workspace && Boolean(state && fileChangeRevision) && changes.every((change) => change.reversible);
  const diffChanges = turnFileDiffChanges(changes);
  const reviewable = capabilities.workspace && diffChanges.length > 0;

  const requestStatus = useSyncExternalStore(
    (listener) => subscribeTurnFileChangeRequests(queryClient, listener),
    () => turnFileChangeRequestStatus(queryClient, token, sessionID, turnID),
    () => "idle",
  );
  const reconciling = requestStatus === "reconcile";
  const actionLabel = reconciling ? t("transcript.turnFilesCheckState") : state === "undone" ? t("transcript.turnFilesRedo") : t("transcript.turnFilesUndo");
  const actionMutation = useMutation({
    mutationFn: (action: "undo" | "redo") => replayTurnFileChanges(queryClient, token, sessionID, turnID, action, fileChangeRevision!),
    onSuccess: (result) => { if (result === "refreshed") toast.info(t("transcript.turnFilesStateRefreshed")); },
    onError: (error) => {
      if (error instanceof APIError && error.code === "workspace_busy") {
        toast.error(t("project.workspaceBusy"));
        return;
      }
      toast.error(t(turnFileChangeRequestStatus(queryClient, token, sessionID, turnID) === "reconcile"
        ? "transcript.turnFilesStateUnknown" : "transcript.turnFilesActionFailed"));
    },
  });

  const openReview = () => {
    if (diffChanges.length > 0) openTurnFileChanges(sessionID, turnID, changes, diffChanges[0].id);
  };

  return (
    <section className="@container mt-1 min-w-0 overflow-hidden rounded-lg border border-border/70 bg-card text-[13px] text-muted-foreground shadow-none dark:bg-background">
      <div className="flex min-h-10 items-center bg-background pr-1.5 transition-colors hover:bg-muted/80 dark:bg-muted/20 dark:hover:bg-muted/60">
        <button
          aria-expanded={expanded}
          className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch py-1.5 pr-2 pl-3 text-left"
          type="button"
          onClick={() => setExpanded((current) => !current)}
        >
          <FileDiff className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-foreground">
              {summary}
            </span>
            {additions > 0 || deletions > 0 ? (
              <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums opacity-85">
                {additions > 0 ? <span className="text-git-added">+{additions}</span> : null}
                {deletions > 0 ? <span className="text-git-deleted">−{deletions}</span> : null}
              </span>
            ) : null}
            <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-150", !expanded && "-rotate-90")} />
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40", NARROW_ACTION_CLASS)}
            aria-label={actionLabel}
            disabled={!reversible || requestStatus === "pending" || actionMutation.isPending}
            title={t(!reversible ? "transcript.turnFilesActionUnavailable" : "transcript.turnFilesReplayScope")}
            type="button"
            onClick={() => actionMutation.mutate(state === "undone" ? "redo" : "undo")}
          >
            {requestStatus === "pending" || actionMutation.isPending ? <Spinner className="size-3.5" /> : state === "undone" ? <Redo2 className="size-3.5" /> : <Undo2 className="size-3.5" />}
            <span className="@max-[28rem]:hidden">{actionLabel}</span>
          </button>
          {reviewable ? <button
            className={cn("inline-flex h-7 items-center gap-1.5 rounded-md border border-border/80 bg-background/70 px-2.5 text-xs font-medium text-foreground hover:bg-foreground/[0.08]", NARROW_ACTION_CLASS)}
            aria-label={t("transcript.turnFilesReview")}
            type="button"
            onClick={openReview}
          >
            <Columns2 className="size-3.5" />
            <span className="@max-[28rem]:hidden">{t("transcript.turnFilesReview")}</span>
          </button> : null}
        </div>
      </div>
      {expanded ? (
        <div className="border-t border-border/50">
          {visibleChanges.map((change) => {
            const relativePath = resourcePath(change, displayState);
            const diffable = diffChanges.some((candidate) => candidate.id === change.id);
            const canOpen = capabilities.workspace && (diffable || Boolean(relativePath));
            const label = turnFileChangeLabel(change, changes);
            const { base, dir } = turnFilePathParts(label);
            const directory = dir.replace(/\/$/, "");
            const openRow = () => {
              if (!canOpen) {
                return;
              }
              if (diffable) {
                openTurnFileChanges(sessionID, turnID, changes, change.id);
                return;
              }
              if (relativePath) {
                revealResource(sessionID, change, displayState);
              }
            };
            return (
              <div
                key={change.id}
                className={cn(
                  "group/change-row flex min-h-8 w-full min-w-0 items-center text-foreground/70 transition-colors hover:bg-muted/80 hover:text-foreground/90 dark:hover:bg-muted/60",
                  canOpen && "cursor-pointer",
                )}
                onClick={canOpen ? openRow : undefined}
              >
                <button
                  className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch overflow-hidden pl-3 pr-2 text-left disabled:cursor-default disabled:pointer-events-none"
                  disabled={!canOpen}
                  title={label}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    openRow();
                  }}
                >
                  <ProjectFileTypeIcon className="size-4 shrink-0" path={change.path} />
                  <span className="min-w-0 truncate text-xs font-medium text-foreground">{base}</span>
                  {directory ? <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground/75">{directory}</span> : null}
                </button>
                <div className="flex shrink-0 items-center gap-2 pr-3">
                  {capabilities.workspace && relativePath ? (
                    <button
                      aria-label={`${t("transcript.turnFilesPreview")} ${label}`}
                      className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/75 opacity-0 hover:bg-foreground/[0.08] hover:text-foreground group-hover/change-row:opacity-100 focus-visible:opacity-100"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        revealResource(sessionID, change, displayState);
                      }}
                    >
                      <Eye className="size-3.5" />
                    </button>
                  ) : null}
                  {change.additions > 0 ? <span className="shrink-0 text-right font-mono text-xs tabular-nums text-git-added opacity-80 group-hover/change-row:opacity-100">+{change.additions}</span> : null}
                  {maxDeletionChars > 0 ? (
                    change.deletions > 0 ? (
                      <span
                        className="shrink-0 text-right font-mono text-xs tabular-nums text-git-deleted opacity-80 group-hover/change-row:opacity-100"
                        style={{ minWidth: `${maxDeletionChars}ch` }}
                      >
                        −{change.deletions}
                      </span>
                    ) : (
                      <span aria-hidden="true" className="shrink-0 font-mono text-xs tabular-nums" style={{ minWidth: `${maxDeletionChars}ch` }} />
                    )
                  ) : null}
                </div>
              </div>
            );
          })}
          {hiddenFileCount > 0 ? (
            <button
              aria-expanded={showAllFiles}
              className="flex min-h-8 w-full cursor-pointer items-center gap-1.5 border-t border-border/50 px-3 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground dark:hover:bg-muted/60"
              type="button"
              onClick={() => setShowAllFiles((current) => !current)}
            >
              {showAllFiles ? t("transcript.turnFilesCollapse") : t("transcript.turnFilesMore").replace("{count}", String(hiddenFileCount))}
              <ChevronDown aria-hidden="true" className={cn("size-3.5 shrink-0", showAllFiles && "rotate-180")} />
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function resourcePath(change: TurnFileChange, state: "applied" | "undone") {
  if (state === "applied") {
    return change.kind === "deleted" ? undefined : change.path;
  }
  if (change.kind === "added") {
    return undefined;
  }
  return change.kind === "renamed" ? change.originalPath : change.path;
}

function revealResource(sessionID: string, change: TurnFileChange, state: "applied" | "undone") {
  const relativePath = resourcePath(change, state);
  if (!relativePath) {
    return;
  }
  requestProjectFileReveal({
    absolutePath: `${change.rootPath.replace(/[\\/]+$/, "")}/${relativePath}`,
    relativePath,
    rootPath: change.rootPath,
    sessionID,
  });
}
