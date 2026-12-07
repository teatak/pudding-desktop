import type { ProjectBrowserRoot, ProjectGitStatus } from "@/api/client";

export type ProjectGitRepositoryState = {
  error?: unknown;
  loading: boolean;
  root: ProjectBrowserRoot;
  status?: ProjectGitStatus;
};

export type ProjectGitUIState = {
  selectedRootID?: string;
  commitMessages: Record<string, string>;
  remoteChecks: Record<string, { upstream?: string; checkedAt?: number; error?: unknown }>;
};

export const emptyProjectGitUIState: ProjectGitUIState = { commitMessages: {}, remoteChecks: {} };
