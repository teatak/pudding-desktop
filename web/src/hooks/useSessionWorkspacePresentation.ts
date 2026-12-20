import { useAppSearch } from "@/hooks/useAppSearch";
import { useNavigate } from "@tanstack/react-router";
import { useStudioSessionID } from "@/state/studioConversationStore";
import { useWorkspaceOpen } from "@/state/workspaceStore";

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
