import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { getProjectGitCommitDiff, getProjectGitCommitFileDiff } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import {
  AppDropdownMenuContent as DropdownMenuContent,
  AppDropdownMenuItem as DropdownMenuItem,
} from "@/components/AppMenu";
import { DiffViewer, DiffViewToggle } from "@/components/diff/DiffViewer";
import { ChevronDown, FileCode2, FileDiff } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

import { projectGitReadError } from "../projectErrors";
import type { ProjectGitCommitTab } from "../types";

export function ProjectGitCommitDiffViewer({
  active,
  selection,
  sessionID,
  token,
}: {
  active: boolean;
  selection: ProjectGitCommitTab;
  sessionID: string;
  token: string;
}) {
  const { locale, t } = useI18n();
  const [splitView, setSplitView] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);

  const commitQuery = useQuery({
    enabled: active,
    queryKey: queryKeys.projectGitCommitDiff(sessionID, selection.rootID, selection.hash),
    queryFn: () => getProjectGitCommitDiff(token, sessionID, selection.rootID, selection.hash),
    retry: false,
    staleTime: 60_000,
  });
  const diff = commitQuery.data;
  const files = diff?.files ?? [];

  useEffect(() => {
    setSelectedFileIndex(0);
    setShowSource(false);
  }, [selection.hash, selection.rootID]);

  const safeFileIndex = files.length > 0 ? Math.min(selectedFileIndex, files.length - 1) : -1;
  const selectedFile = safeFileIndex >= 0 ? files[safeFileIndex] : undefined;

  const fileDiffQuery = useQuery({
    enabled: active && !showSource && Boolean(selectedFile && !selectedFile.binary),
    queryKey: queryKeys.projectGitCommitFileDiff(sessionID, selection.rootID, selection.hash, selectedFile?.path ?? ""),
    queryFn: () => getProjectGitCommitFileDiff(
      token,
      sessionID,
      selection.rootID,
      selection.hash,
      selectedFile!.path,
      selectedFile!.originalPath,
    ),
    retry: false,
    staleTime: 60_000,
  });
  const fileDiff = fileDiffQuery.data;

  const formattedTime = diff?.authoredAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(Date.parse(diff.authoredAt))
    : "";

  const canSplit = Boolean(
    !showSource &&
      fileDiff &&
      !fileDiff.binary &&
      !fileDiff.tooLarge &&
      fileDiff.oldContent &&
      fileDiff.newContent,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--workspace-background)] text-card-foreground">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-[var(--workspace-border)] bg-[var(--workspace-content-toolbar-background)] px-2.5">
        <FileDiff className="size-4 shrink-0 text-muted-foreground" />
        {selectedFile ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="flex min-w-0 max-w-full flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left hover:bg-(--interactive-hover)"
                type="button"
              >
                <CommitFileBadge file={selectedFile} />
                <code className="min-w-0 flex-1 truncate font-mono text-xs">
                  {selectedFile.originalPath ? `${selectedFile.originalPath} → ${selectedFile.path}` : selectedFile.path}
                </code>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-[min(32rem,calc(100vw-2rem))] overflow-y-auto">
              {files.map((file, index) => (
                <DropdownMenuItem
                  key={file.path}
                  onSelect={() => {
                    setSelectedFileIndex(index);
                  }}
                >
                  <CommitFileBadge file={file} />
                  <code className="min-w-0 flex-1 truncate font-mono text-xs">
                    {file.originalPath ? `${file.originalPath} → ${file.path}` : file.path}
                  </code>
                  <CommitFileStats file={file} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className="min-w-0 flex-1 truncate px-1.5 text-xs text-muted-foreground">
            {selection.shortHash} · {selection.subject}
          </span>
        )}
        {safeFileIndex >= 0 ? (
          <span className="shrink-0 px-1 text-[11px] text-muted-foreground tabular-nums">
            {safeFileIndex + 1} / {files.length}
          </span>
        ) : null}
        {diff?.patch ? (
          <Button
            aria-label={t("diff.patchSource")}
            title={t("diff.patchSource")}
            aria-pressed={showSource}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={() => setShowSource((value) => !value)}
          >
            <FileCode2 />
          </Button>
        ) : null}
        {canSplit ? (
          <DiffViewToggle splitView={splitView} onToggle={() => setSplitView((current) => !current)} />
        ) : null}
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-background">
        {commitQuery.isLoading ? (
          <CommitDiffStatus><Spinner className="size-6" />{t("common.loading")}</CommitDiffStatus>
        ) : commitQuery.isError ? (
          <CommitDiffStatus>{projectGitReadError(commitQuery.error, t)}</CommitDiffStatus>
        ) : showSource && diff ? (
          <DiffViewer path="changes.diff" oldValue={diff.patch} newValue={diff.patch} hideUnchangedRegions={false} />
        ) : selectedFile?.binary || fileDiff?.binary ? (
          <CommitDiffStatus>{t("project.gitBinary")}</CommitDiffStatus>
        ) : fileDiffQuery.isLoading ? (
          <CommitDiffStatus><Spinner className="size-6" />{t("common.loading")}</CommitDiffStatus>
        ) : fileDiffQuery.isError ? (
          <CommitDiffStatus>{projectGitReadError(fileDiffQuery.error, t)}</CommitDiffStatus>
        ) : fileDiff?.tooLarge ? (
          <CommitDiffStatus>{t("project.gitDiffTooLarge")}</CommitDiffStatus>
        ) : fileDiff && selectedFile ? (
          <DiffViewer
            path={selectedFile.path}
            oldValue={fileDiff.oldContent}
            newValue={fileDiff.newContent}
            splitView={splitView}
          />
        ) : diff ? (
          <CommitDiffStatus>{t("project.gitClean")}</CommitDiffStatus>
        ) : null}
      </div>

      <div className="flex h-7 shrink-0 items-center gap-2 border-t border-[var(--workspace-border)] bg-[var(--workspace-chrome-background)] px-3 text-[11px] text-muted-foreground">
        <code className="shrink-0 font-mono text-foreground/85">{diff?.shortHash || selection.shortHash}</code>
        <span className="min-w-0 truncate text-foreground/90">{diff?.subject || selection.subject}</span>
        {diff?.author ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">{diff.author}</span>
          </>
        ) : null}
        {formattedTime ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 tabular-nums">{formattedTime}</span>
          </>
        ) : null}
        <span className="flex-1" />
        {diff?.truncated ? <span className="shrink-0 text-warning">{t("transcript.codeTruncated")}</span> : null}
        {diff ? (
          <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
            <span className="text-git-added">+{diff.additions}</span>
            <span className="text-git-deleted">−{diff.deletions}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function CommitFileBadge({ file }: { file: { kind?: "added" | "modified" | "deleted" | "renamed"; originalPath?: string } }) {
  const kind = file.kind ?? (file.originalPath ? "renamed" : "modified");
  const letter = kind === "added" ? "A" : kind === "deleted" ? "D" : kind === "renamed" ? "R" : "M";
  const color = kind === "added" ? "text-git-added" : kind === "deleted" ? "text-git-deleted" : kind === "renamed" ? "text-git-renamed" : "text-git-modified";
  return <span className={cn("w-3 shrink-0 text-center font-mono text-[10px] font-semibold", color)}>{letter}</span>;
}

function CommitFileStats({ file }: { file: { additions: number; deletions: number; binary?: boolean } }) {
  if (file.binary) {
    return <span className="shrink-0 font-mono text-[10px] text-muted-foreground">BIN</span>;
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
      {file.additions > 0 ? <span className="text-git-added">+{file.additions}</span> : null}
      {file.deletions > 0 ? <span className="text-git-deleted">−{file.deletions}</span> : null}
    </span>
  );
}

function CommitDiffStatus({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">{children}</div>;
}
