import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { APIError, getProjectGitDiff } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Check } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { DiffViewer, DiffViewToggle } from "@/components/diff/DiffViewer";
import { useI18n } from "@/i18n";

import { projectGitReadError } from "../projectErrors";
import { ProjectFileToolbar } from "../ProjectFileToolbar";
import type { ProjectGitDiffTab } from "../types";

type ProjectGitDiffResult =
  | { kind: "diff"; diff: Awaited<ReturnType<typeof getProjectGitDiff>> }
  | { kind: "unchanged" };

function isNoLongerChangedError(error: unknown): boolean {
  return error instanceof APIError
    && error.code === "path_not_authorized"
    && (
      error.detail === "Git change is no longer available"
      || error.detail === "File has no staged changes"
      || error.detail === "File has no unstaged changes"
    );
}

export function ProjectGitDiffViewer({ active, selection, sessionID, token }: {
  active: boolean;
  selection: ProjectGitDiffTab;
  sessionID: string;
  token: string;
}) {
  const { t } = useI18n();
  const [splitView, setSplitView] = useState(false);
  const diffQuery = useQuery<ProjectGitDiffResult>({
    enabled: active,
    queryKey: queryKeys.projectGitDiff(sessionID, selection.rootID, selection.path, selection.staged),
    queryFn: async () => {
      try {
        return {
          kind: "diff",
          diff: await getProjectGitDiff(token, sessionID, selection.rootID, selection.path, selection.staged),
        };
      } catch (error) {
        if (isNoLongerChangedError(error)) {
          return { kind: "unchanged" };
        }
        throw error;
      }
    },
    retry: false,
    staleTime: 0,
  });
  const diff = diffQuery.data?.kind === "diff" ? diffQuery.data.diff : undefined;
  const noLongerChanged = diffQuery.data?.kind === "unchanged";

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--workspace-file-editor-background)]">
      <ProjectFileToolbar path={selection.path} actions={<>
        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
          {selection.staged ? t("project.gitStaged") : t("project.gitWorkingTree")}
        </span>
        {diff && !diff.binary && !diff.tooLarge && Boolean(diff.oldContent && diff.newContent) ? (
          <DiffViewToggle splitView={splitView} onToggle={() => setSplitView(current => !current)} />
        ) : null}
      </>} />
      <div className="relative min-h-0 flex-1 bg-[var(--workspace-file-editor-background)]">
        {diffQuery.isLoading ? (
          <ProjectGitDiffStatus><Spinner className="size-6" />{t("common.loading")}</ProjectGitDiffStatus>
        ) : noLongerChanged ? (
          <ProjectGitDiffStatus>
            <div className="flex size-9 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Check className="size-4" />
            </div>
            <span>{t(selection.staged ? "project.gitDiffNoStagedChanges" : "project.gitDiffNoUnstagedChanges")}</span>
          </ProjectGitDiffStatus>
        ) : diffQuery.isError ? (
          <ProjectGitDiffStatus>{projectGitReadError(diffQuery.error, t)}</ProjectGitDiffStatus>
        ) : diff?.binary ? (
          <ProjectGitDiffStatus>{t("project.gitBinary")}</ProjectGitDiffStatus>
        ) : diff?.tooLarge ? (
          <ProjectGitDiffStatus>{t("project.gitDiffTooLarge")}</ProjectGitDiffStatus>
        ) : diff ? (
          <DiffViewer
            path={selection.path}
            oldValue={diff.oldContent}
            newValue={diff.newContent}
            splitView={splitView}
          />
        ) : null}
      </div>
    </div>
  );
}

function ProjectGitDiffStatus({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">{children}</div>;
}
