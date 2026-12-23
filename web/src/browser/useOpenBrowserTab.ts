import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";

import { adoptBrowserTab, createBrowserTab, listBrowserTabs, openBrowserTab } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { browserWorkspaceTabKey, getWorkspaceSessionUI, openWorkspaceTab, replaceWorkspaceStartTab } from "@/state/workspaceStore";
import { browserNavigationErrorHasPage, browserOpenErrorDescription } from "./browserErrors";
import { allowElectronBrowserTab, cacheElectronBrowserSnapshot, clearElectronBrowserSessionGate, electronBrowserBridge, electronBrowserSnapshotToTab } from "./electronBridge";
import { upsertBrowserTab } from "./helpers";
import { openLocalBrowserFile } from "./openLocalFile";
import type { BrowserTabsData } from "./types";

// User navigation shares the same session-scoped browser tabs in every surface.
type OpenTabRequest = {
  targetSessionID: string;
  url?: string;
  newTab?: boolean;
  startTab?: "library" | `browser:${string}`;
};

export function useOpenBrowserTab(token: string) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  return useMutation({
    mutationFn: async ({ targetSessionID, url, newTab, startTab }: OpenTabRequest) => {
      if (!targetSessionID) throw new Error("browser session id missing");
      const bridge = electronBrowserBridge();
      const tabID = startTab?.startsWith("browser:") ? startTab.slice("browser:".length) : undefined;
      // A resolved file may reuse a tab, while a newly created guest can be
      // announced before its open request returns. Compare with the original tabs.
      const previousTabs = startTab === "library" ? getWorkspaceSessionUI(targetSessionID).tabOrder : undefined;
      const localFile = url && /^file:/i.test(url) ? url : undefined;
      const localTab = localFile ? await openLocalBrowserFile({
        sessionID: targetSessionID, tabID, url: localFile, fromStartPage: Boolean(startTab),
      }, t) : undefined;
      if (localFile && !localTab) return;
      if (tabID && url && !localFile && bridge) {
        const snapshot = await bridge.loadURL({ sessionID: targetSessionID, tabID, url });
        cacheElectronBrowserSnapshot(queryClient, snapshot, targetSessionID);
        return tabID;
      }
      let existing = localTab;
      if (!existing && url && tabID) {
        existing = await openBrowserTab(token, targetSessionID, tabID, { url });
      } else if (!existing && url && !newTab && !startTab) {
        // Two drafts can have the same URL. Keep the one the user is viewing.
        const { tabs } = await listBrowserTabs(token, targetSessionID);
        const active = getWorkspaceSessionUI(targetSessionID).activeTab;
        const matches = tabs.filter(tab => tab.url === url);
        existing = matches.find(tab => browserWorkspaceTabKey(tab.id) === active) ?? matches[0];
      }
      // A native tab carries its initial destination before it is ever visible.
      // Webview registration starts navigation; no blank-tab REST round trip.
      const nativeTab = !existing && url && bridge?.createTab
        ? await bridge.createTab({ sessionID: targetSessionID, url })
        : undefined;
      let tab = existing || (nativeTab ? electronBrowserSnapshotToTab(nativeTab) : await createBrowserTab(token, targetSessionID));
      const reveal = () => {
        allowElectronBrowserTab(targetSessionID, tab.id);
        clearElectronBrowserSessionGate(targetSessionID);
        queryClient.setQueryData<BrowserTabsData>(queryKeys.browserTabs(targetSessionID), current => ({
          tabs: upsertBrowserTab(current?.tabs || [], tab),
          processMode: tab.mode || current?.processMode || (electronBrowserBridge() ? "webview" : "headless"),
        }));
        const key = browserWorkspaceTabKey(tab.id);
        if (previousTabs) replaceWorkspaceStartTab(targetSessionID, "library", key, previousTabs.includes(key));
        else openWorkspaceTab(targetSessionID, key);
      };
      reveal();
      if (nativeTab) {
        await adoptBrowserTab(token, targetSessionID, tab.id);
      } else if (url && !existing) {
        tab = await openBrowserTab(token, targetSessionID, tab.id, { url });
        reveal();
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.browserTabs(targetSessionID) });
      return tab.id;
    },
    onError: async (error, { targetSessionID, url, startTab }) => {
      if (url && startTab && startTab !== "library") {
        const tabID = startTab.slice("browser:".length);
        if (!/ERR_ABORTED|\(-3\)/.test(String(error)) && !await browserNavigationErrorHasPage(error, { sessionID: targetSessionID, tabID })) {
          toast.error(t("browser.openFailed"), { description: browserOpenErrorDescription({ url }, error) });
        }
      } else toast.error(t("browser.createFailed"));
    },
  });
}
