import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { listBrowserTabs, listStudioMounts } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { browserQueryStaleTimeMS } from "@/browser/helpers";
import type { WorkspaceArtifact } from "@/components/workspace/types";
import { studioWorkspaceTabKey, resolveStudioTabs, useWorkspaceSessionUI } from "@/state/workspaceStore";

export function useSessionWorkspaceArtifacts(
  sessionID: string,
  token: string,
  subscribed = true,
) {
  const enabled = useClientCapabilities().workspace && Boolean(sessionID && token);
  const workspaceUI = useWorkspaceSessionUI(sessionID);
  const browserTabsQuery = useQuery({
    enabled,
    queryKey: queryKeys.browserTabs(sessionID),
    queryFn: () => listBrowserTabs(token, sessionID),
    staleTime: browserQueryStaleTimeMS,
    subscribed,
  });
  const studioMountsQuery = useQuery({
    enabled,
    queryKey: queryKeys.studioMounts(sessionID),
    queryFn: () => listStudioMounts(token, sessionID),
    staleTime: Infinity,
    subscribed,
  });

  return useMemo(() => {
    const studioMounts = studioMountsQuery.data?.items || [];
    const { closedStudioTabs } = resolveStudioTabs(workspaceUI, studioMounts);
    const artifacts: WorkspaceArtifact[] = [
      ...(browserTabsQuery.data?.tabs || []).filter((tab) => tab.sessionID === sessionID).map((tab) => ({
        createdAt: tab.createdAt,
        faviconURL: tab.faviconURL,
        kind: "browser" as const,
        resourceID: tab.id,
        sessionID,
        title: tab.title,
        url: tab.url,
      })),
      ...studioMounts.filter((item) => !closedStudioTabs[studioWorkspaceTabKey(item.id)]).map((item) => ({
        createdAt: item.createdAt,
        sourceSessionID: item.sourceSessionID,
        updatedAt: item.updatedAt,
        kind: "studio" as const,
        itemID: item.itemID,
        resourceID: item.id,
        resourceKind: item.kind,
        icon: item.icon,
        iconColor: item.iconColor,
        sessionID,
        title: item.title,
      })),
    ];
    return artifacts.sort((left, right) => (
      Date.parse(left.createdAt) - Date.parse(right.createdAt)
      || left.resourceID.localeCompare(right.resourceID)
    ));
  }, [browserTabsQuery.data?.tabs, studioMountsQuery.data?.items, sessionID, workspaceUI]);
}
