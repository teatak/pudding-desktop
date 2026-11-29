import { useQuery } from "@tanstack/react-query";
import { useContext, useMemo } from "react";

import { listBrowserTabs, type BrowserTab } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { BrowserRuntimeContext } from "@/browser/browserRuntimeContext";
import { browserQueryStaleTimeMS, mergeBrowserTabs } from "@/browser/helpers";
import type { ElectronBrowserSurfaceTab } from "@/browser/useElectronRequiredBrowserTabs";

const emptyBrowserTabs: BrowserTab[] = [];

export function useSessionBrowserTabs(
  sessionID: string,
  token: string,
  enabled = Boolean(sessionID && token),
) {
  const runtime = useContext(BrowserRuntimeContext);
  if (enabled && !runtime) throw new Error("BrowserRuntimeProvider is missing");
  const query = useQuery({
    enabled,
    queryKey: queryKeys.browserTabs(sessionID),
    queryFn: () => listBrowserTabs(token, sessionID),
    staleTime: browserQueryStaleTimeMS,
  });
  const requiredTabs = runtime?.requiredTabsBySession[sessionID] || emptyBrowserTabs;
  const tabs = useMemo(() => mergeBrowserTabs<ElectronBrowserSurfaceTab>(
    (query.data?.tabs || []).filter((tab) => tab.sessionID === sessionID),
    requiredTabs,
  ).sort((left, right) => (
    Date.parse(left.createdAt) - Date.parse(right.createdAt)
    || left.id.localeCompare(right.id)
  )), [query.data?.tabs, requiredTabs, sessionID]);

  return { query, tabs };
}
