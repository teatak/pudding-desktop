import { useAppSearch } from "@/hooks/useAppSearch";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import { useStudioSessionID } from "@/state/studioConversationStore";
import { openWorkspaceTab, useWorkspaceOpen, type WorkspaceStartTarget } from "@/state/workspaceStore";

// The same rows also appear in the conversation. Only the new tab supplies
// a destination that should be replaced by the selected resource.
export type WorkspaceStartNavigation = {
  openTab: (target: WorkspaceStartTarget, onSelected?: () => void) => void;
  openURL: (url: string) => void;
};
export const WorkspaceStartContext = createContext<WorkspaceStartNavigation | null>(null);

export function useOpenSessionWorkspaceTab(sessionID: string) {
  const start = useContext(WorkspaceStartContext);
  const reveal = useRevealSessionWorkspace(sessionID);
  return start?.openTab ?? ((target: WorkspaceStartTarget) => reveal(() => openWorkspaceTab(sessionID, target)));
}

export function useRevealProjectResource(sessionID: string) {
  const start = useContext(WorkspaceStartContext);
  const reveal = useRevealSessionWorkspace(sessionID);
  return (show: () => void) => start ? start.openTab("project", show) : reveal(show);
}

// Studio shows its selected content, even when the same chat's normal
// workspace was left open. Its previews still belong in the chat column.
export function useSessionWorkspaceVisible(sessionID: string) {
  const { view } = useAppSearch();
  const open = useWorkspaceOpen(sessionID);
  return (!view || view === "assistant") && open;
}

export function useRevealSessionWorkspace(sessionID: string) {
  const { view, item } = useAppSearch();
  const studioSessionID = useStudioSessionID();
  const navigate = useNavigate({ from: "/" });
  return (reveal: () => void) => {
    reveal();
    if (view && view !== "assistant" && !(view === "studio" && item && studioSessionID === sessionID)) void navigate({ to: "/", search: { session: sessionID } });
  };
}
