import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/lib/notifications";

import { APIError, adoptBrowserTab, releaseBrowserTab } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import {
  cacheElectronBrowserSnapshot,
  clearElectronBrowserSessionGate,
  electronBrowserBridge,
} from "@/browser/electronBridge";
import { useSessionBrowserTabs } from "@/browser/useSessionBrowserTabs";
import { browserURLIsBlank } from "@/browser/helpers";
import { useOpenBrowserTab } from "@/browser/useOpenBrowserTab";
import type { BrowserTabsData } from "@/browser/types";
import { useI18n } from "@/i18n";
import type { WorkspaceStartNavigation } from "@/hooks/useSessionWorkspacePresentation";
import { consumeBrowserReveal, useBrowserReveal } from "@/state/browserRevealStore";
import {
  browserWorkspaceTabKey,
  mergeWorkspaceTabOrder,
  closeWorkspaceTab,
  finishBrowserTabRestore,
  lastClosedBrowserTab,
  rememberClosedBrowserTab,
  replaceWorkspaceStartTab,
  setWorkspaceActiveTab,
  useWorkspaceActiveTab,
  useWorkspaceTabOrder,
  workspaceTabResourceID,
} from "@/state/workspaceStore";

type UseWorkspaceBrowserSurfaceArgs = {
  enabled: boolean;
  sessionID: string;
  token: string;
};

export function useWorkspaceBrowserSurface({
  enabled,
  sessionID,
  token,
}: UseWorkspaceBrowserSurfaceArgs) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const storedActiveTab = useWorkspaceActiveTab(sessionID);
  const workspaceTabOrder = useWorkspaceTabOrder(sessionID);
  const readyTokenRef = useRef(token);
  const [browserSelections, setBrowserSelections] = useState<Record<string, string>>({});
  const [releasingBrowserTabID, setReleasingBrowserTabID] = useState("");
  const [readyBrowserSessionIDs, setReadyBrowserSessionIDs] = useState<ReadonlySet<string>>(() => new Set());
  const processModeFallback = electronBrowserBridge() ? "webview" : "headless";

  const browserReveal = useBrowserReveal(sessionID);
  const { query: browserTabsQuery, tabs: resolvedBrowserTabs } = useSessionBrowserTabs(sessionID, token, enabled);
  const browserTabs = resolvedBrowserTabs;
  const visualBrowserTabs = useMemo(() => {
    const tabsByID = new Map(browserTabs.map((tab) => [browserWorkspaceTabKey(tab.id), tab]));
    return mergeWorkspaceTabOrder(workspaceTabOrder, [...tabsByID.keys()]).flatMap((id) => {
      const tab = tabsByID.get(id);
      return tab ? [tab] : [];
    });
  }, [browserTabs, workspaceTabOrder]);
  const browserTabsReady = Boolean(
    readyTokenRef.current === token
    && sessionID
    && readyBrowserSessionIDs.has(sessionID),
  );
  const browserTabsResolved = Boolean(
    enabled
    && sessionID
    && browserTabsQuery.isSuccess
    && !browserTabsQuery.isFetching,
  );

  useEffect(() => {
    if (readyTokenRef.current === token) return;
    readyTokenRef.current = token;
    setReadyBrowserSessionIDs(new Set());
  }, [token]);

  useEffect(() => {
    setReleasingBrowserTabID("");
  }, [sessionID, token]);

  useEffect(() => {
    if (!enabled || !sessionID || !browserTabsQuery.isSuccess || browserTabsQuery.isFetching) return;
    setReadyBrowserSessionIDs((current) => {
      if (current.has(sessionID)) return current;
      const next = new Set(current);
      next.add(sessionID);
      return next;
    });
  }, [browserTabsQuery.isFetching, browserTabsQuery.isSuccess, enabled, sessionID]);

  const storedBrowserTabID = workspaceTabResourceID(storedActiveTab, "browser");
  const requestedBrowserTabID = storedBrowserTabID;
  const activeBrowserTab = browserTabs.find((tab) => tab.id === requestedBrowserTabID)
    || visualBrowserTabs[0];
  const activeBrowserTabID = activeBrowserTab?.id;
  const browserActive = storedActiveTab.startsWith("browser:");
  const activeBrowserSelection = activeBrowserTab
    ? browserSelections[`${sessionID}:${activeBrowserTab.id}`] || ""
    : "";

  useEffect(() => {
    const bridge = electronBrowserBridge();
    if (!bridge || !enabled || !sessionID) return;
    return bridge.onUpdated((snapshot) => {
      if (snapshot.sessionID !== sessionID) return;
      if (snapshot.tabID === releasingBrowserTabID) return;
      const queryKey = queryKeys.browserTabs(sessionID);
      if (!browserTabsReady && queryClient.getQueryState(queryKey)?.fetchStatus === "fetching") return;
      const current = queryClient.getQueryData<BrowserTabsData>(queryKey);
      const previousTab = current?.tabs.find((tab) => tab.id === snapshot.tabID);
      const isNewTab = !current?.tabs.some((tab) => tab.id === snapshot.tabID);
      if (snapshot.status === "pending" || (previousTab && previousTab.url !== snapshot.url)) {
        const key = `${snapshot.sessionID}:${snapshot.tabID}`;
        setBrowserSelections((selections) => {
          if (!(key in selections)) return selections;
          const next = { ...selections };
          delete next[key];
          return next;
        });
      }
      const tab = cacheElectronBrowserSnapshot(queryClient, snapshot, sessionID);
      if (!tab) return;
      if (isNewTab) {
        if (snapshot.activate !== false) {
          setWorkspaceActiveTab(sessionID, browserWorkspaceTabKey(tab.id));
        }
        void adoptBrowserTab(token, tab.sessionID, tab.id).catch(() => undefined);
      }
    });
  }, [browserTabsReady, enabled, queryClient, releasingBrowserTabID, sessionID, token]);

  useEffect(() => {
    const bridge = electronBrowserBridge();
    if (!bridge?.onSelectionChanged || !enabled || !sessionID) return;
    return bridge.onSelectionChanged((event) => {
      if (event.sessionID !== sessionID || !event.tabID) return;
      const key = `${event.sessionID}:${event.tabID}`;
      setBrowserSelections((current) => {
        if (event.selectionText) {
          return current[key] === event.selectionText ? current : { ...current, [key]: event.selectionText };
        }
        if (!(key in current)) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    });
  }, [enabled, sessionID]);

  useEffect(() => {
    const bridge = electronBrowserBridge();
    if (!bridge?.onAutomationStart || !enabled || !sessionID) return;
    return bridge.onAutomationStart((event) => {
      if (event.sessionID !== sessionID || event.action === "screenshot") return;
      // Automation selects its tab; workspace presentation belongs to the user.
      setWorkspaceActiveTab(sessionID, browserWorkspaceTabKey(event.tabID));
    });
  }, [enabled, sessionID]);

  const createBrowserTabMutation = useOpenBrowserTab(token);

  const createNewBrowserTab = useCallback(() => {
    if (!sessionID || createBrowserTabMutation.isPending) return;
    createBrowserTabMutation.mutate({ targetSessionID: sessionID });
  }, [createBrowserTabMutation.isPending, createBrowserTabMutation.mutate, sessionID]);

  const openBrowserLink = useCallback((url: string, tabID?: string) => {
    if (!sessionID || createBrowserTabMutation.isPending) return;
    const target = URL.parse(url);
    const existingFile = target?.protocol === "file:" && visualBrowserTabs.find(tab => tab.url === target.href);
    if (existingFile) {
      setWorkspaceActiveTab(sessionID, browserWorkspaceTabKey(existingFile.id));
      return;
    }
    createBrowserTabMutation.mutate({
      targetSessionID: sessionID, url, startTab: tabID ? browserWorkspaceTabKey(tabID) : "library",
    });
  }, [createBrowserTabMutation.isPending, createBrowserTabMutation.mutate, sessionID, visualBrowserTabs]);

  useEffect(() => {
    if (!enabled || !sessionID || !browserReveal) return;
    const tab = browserReveal.tabID
      ? browserTabs.find((entry) => entry.id === browserReveal.tabID)
      : activeBrowserTab;
    if (!tab) {
      if (!browserTabsResolved) return;
      consumeBrowserReveal(sessionID, browserReveal.epoch);
      return;
    }
    setWorkspaceActiveTab(sessionID, browserWorkspaceTabKey(tab.id));
    consumeBrowserReveal(sessionID, browserReveal.epoch);
  }, [activeBrowserTab, browserReveal, browserTabs, browserTabsResolved, enabled, sessionID]);

  const closeBrowserTabsMutation = useMutation({
    mutationFn: async ({ targetSessionID, tabIDs, replaceStart }: {
      targetSessionID: string; tabIDs: string[]; replaceStart?: () => void;
    }) => {
      const queryKey = queryKeys.browserTabs(targetSessionID);
      await queryClient.cancelQueries({ queryKey });
      for (const tabID of tabIDs) {
        const tab = queryClient.getQueryData<BrowserTabsData>(queryKey)?.tabs.find(tab => tab.id === tabID);
        setReleasingBrowserTabID(tabID);
        try {
          await releaseBrowserTab(token, targetSessionID, tabID);
        } catch (error) {
          if (error instanceof APIError && error.code === "browser_close_cancelled") return false;
          throw error;
        }
        if (tab && !browserURLIsBlank(tab.url)) rememberClosedBrowserTab(targetSessionID, tabID, tab.url);
        if (replaceStart) replaceStart();
        else closeWorkspaceTab(targetSessionID, browserWorkspaceTabKey(tabID));
        queryClient.setQueryData<BrowserTabsData>(queryKey, (current) => ({
          tabs: (current?.tabs || []).filter((tab) => tab.id !== tabID),
          processMode: current?.processMode || processModeFallback,
        }));
      }
      return true;
    },
    onSettled: async (_result, _error, { targetSessionID }) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.browserTabs(targetSessionID) });
      setReleasingBrowserTabID("");
    },
    onError: () => toast.error(t("browser.releaseFailed")),
  });

  useEffect(() => {
    if (!enabled || !sessionID || !activeBrowserTab) return;
    clearElectronBrowserSessionGate(sessionID);
  }, [activeBrowserTab, enabled, sessionID]);

  const closeBrowserTabs = useCallback(async (targetSessionID: string, tabIDs: string[]) => {
    if (!targetSessionID || closeBrowserTabsMutation.isPending || tabIDs.length === 0) return false;
    return closeBrowserTabsMutation.mutateAsync({ targetSessionID, tabIDs: [...new Set(tabIDs)] });
  }, [closeBrowserTabsMutation.isPending, closeBrowserTabsMutation.mutateAsync]);

  const openTabFromStart: WorkspaceStartNavigation["openTab"] = (target, onSelected) => {
    const source = storedBrowserTabID ? browserWorkspaceTabKey(storedBrowserTabID) : "library";
    const alreadyOpen = workspaceTabOrder.includes(target);
    const replaceStart = () => {
      replaceWorkspaceStartTab(sessionID, source, target, alreadyOpen);
      onSelected?.();
    };
    if (alreadyOpen || storedActiveTab === "library") replaceStart();
    else if (storedBrowserTabID && !closeBrowserTabsMutation.isPending) {
      closeBrowserTabsMutation.mutate({ targetSessionID: sessionID, tabIDs: [storedBrowserTabID], replaceStart });
    }
  };

  const reopenBrowserTab = useCallback(() => {
    const entry = lastClosedBrowserTab(sessionID);
    if (!entry || createBrowserTabMutation.isPending || closeBrowserTabsMutation.isPending) return;
    createBrowserTabMutation.mutate({ targetSessionID: sessionID, url: entry.url, newTab: true }, {
      onSuccess: tabID => { if (tabID) finishBrowserTabRestore(sessionID, entry, tabID); },
    });
  }, [sessionID, createBrowserTabMutation.mutate, createBrowserTabMutation.isPending, closeBrowserTabsMutation.isPending]);

  return {
    browserTabsQuery,
    activeBrowserSelection,
    activeBrowserTab,
    activeBrowserTabID,
    browserActive,
    browserSurfacePending: createBrowserTabMutation.isPending || (browserActive && !browserTabsReady && browserTabsQuery.isFetching),
    browserSurfaceError: !browserTabsReady && browserTabsQuery.isError,
    retryBrowserTabs: browserTabsQuery.refetch,
    browserTabs,
    browserTabsReady,
    // The host release and query cache removal finish after the UI tab closes.
    // Reconcile only with the refreshed list, never the pre-release snapshot.
    browserTabsResolved: browserTabsResolved && !(closeBrowserTabsMutation.isPending && closeBrowserTabsMutation.variables.targetSessionID === sessionID),
    closeBrowserTabs,
    openTabFromStart,
    reopenBrowserTab,
    closingBrowserTabIDs: closeBrowserTabsMutation.isPending && closeBrowserTabsMutation.variables?.targetSessionID === sessionID
      ? closeBrowserTabsMutation.variables.tabIDs
      : [],
    createNewBrowserTab,
    openBrowserLink,
    creatingBrowserTab: createBrowserTabMutation.isPending,
  };
}
