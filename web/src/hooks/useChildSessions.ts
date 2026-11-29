import { hasAPIAuthentication } from "@/state/apiTransport";
import { isTurnPhaseActive, useOverlayStore } from "@/state/overlayStore";
import { useQuery } from "@tanstack/react-query";
import { listChildSessions } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import type { ChildSession } from "@/contracts/api";

export function hasActiveChildSessions(children: readonly ChildSession[] | undefined): boolean {
  return Boolean(
    children?.some(
      (child) =>
        child.status === "queued" ||
        child.status === "running" ||
        child.session.running ||
        child.pendingApprovals > 0 ||
        child.pendingUserInputs > 0,
    ),
  );
}

export function useChildSessions(token: string, parentSessionID: string, enabled = true, active = false) {
  const overlayRunning = useOverlayStore((state) =>
    Boolean(parentSessionID && (state.runningTurns[parentSessionID] || isTurnPhaseActive(state.turnPhases[parentSessionID]))),
  );
  return useQuery({
    queryKey: queryKeys.children(parentSessionID),
    queryFn: () => listChildSessions(token, parentSessionID),
    enabled: enabled && Boolean(hasAPIAuthentication(token) && parentSessionID),
    refetchInterval: (query) => {
      if (active || overlayRunning) return 3000;
      return hasActiveChildSessions(query.state.data?.children) ? 3000 : false;
    },
  });
}
