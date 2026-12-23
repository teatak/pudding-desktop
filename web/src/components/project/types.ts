export const DROPPED_ROOT = "dropped-file";

export type ProjectSelection = {
  externalHandle?: FileSystemFileHandle;
  rootID: string;
  path: string;
};

export type ProjectTreeReveal = ProjectSelection & { sessionID: string; scrollOnly?: boolean };

export type ProjectFileTab = ProjectSelection & {
  pinned: boolean;
};

export type ProjectGitDiffSelection = ProjectSelection & {
  originalPath?: string;
  staged: boolean;
  view: "git-diff";
};

export type ProjectGitDiffTab = ProjectGitDiffSelection & {
  pinned: boolean;
};

export type ProjectGitCommitSelection = {
  rootID: string;
  path: string;
  hash: string;
  shortHash: string;
  subject: string;
  view: "git-commit";
};

export type ProjectGitCommitTab = ProjectGitCommitSelection & {
  pinned: boolean;
};

export type ProjectTab = ProjectFileTab | ProjectGitDiffTab | ProjectGitCommitTab;

export type ProjectEntryTarget = ProjectSelection & {
  name: string;
  type: "dir" | "file";
};

export type ProjectCreateTarget = ProjectSelection & {
  type: "dir" | "file";
};

export function isProjectGitDiffTab(tab: ProjectTab): tab is ProjectGitDiffTab {
  return "view" in tab && tab.view === "git-diff";
}

export function isProjectGitCommitTab(tab: ProjectTab): tab is ProjectGitCommitTab {
  return "view" in tab && tab.view === "git-commit";
}

export function isProjectGitTab(tab: ProjectTab): tab is ProjectGitDiffTab | ProjectGitCommitTab {
  return isProjectGitDiffTab(tab) || isProjectGitCommitTab(tab);
}
