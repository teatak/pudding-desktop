import type { StudioIcon as StudioIconValue } from "@/contracts/studio";
export type BrowserWorkspaceArtifact = {
  createdAt: string;
  faviconURL?: string;
  kind: "browser";
  resourceID: string;
  sessionID: string;
  title?: string;
  url?: string;
};

export type StudioWorkspaceArtifact = {
  itemID?: string;
  createdAt: string;
  sourceSessionID?: string;
  updatedAt: string;
  kind: "studio";
  resourceID: string;
  resourceKind: string;
  icon?: StudioIconValue;
  iconColor?: string;
  sessionID: string;
  title?: string;
};

export type WorkspaceArtifact = BrowserWorkspaceArtifact | StudioWorkspaceArtifact;
