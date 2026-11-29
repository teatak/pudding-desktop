import { useAppSearch } from "@/hooks/useAppSearch";
import { useNavigate } from "@tanstack/react-router";
import { useStudioSessionID } from "@/state/studioConversationStore";
import { useWorkspaceOpen } from "@/state/workspaceStore";

// A remembered workspace preference does not mean its overview is on screen.
export function useSessionWorkspaceVisible(sessionID: string) {
  const { view, item } = useAppSearch();
  const studioSessionID = useStudioSessionID();
  const open = useWorkspaceOpen(sessionID);
  return (!view || view === "assistant" || view === "studio" && !!item && studioSessionID === sessionID) && open;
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
