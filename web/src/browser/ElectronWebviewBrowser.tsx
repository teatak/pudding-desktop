import { browserConnectionError } from "@/browser/browserConnectionError";
import { useQueryClient } from "@tanstack/react-query";
import { FileX, MousePointer2, RefreshCw } from "@/components/icons";
import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { openLocalBrowserFile } from "@/browser/openLocalFile";
import {
  allowElectronBrowserTab,
  cacheElectronBrowserSnapshot,
  electronBrowserBridge,
  type ElectronBrowserCursorEvent,
} from "@/browser/electronBridge";
import type { ElectronBrowserSurfaceTab } from "@/browser/useElectronRequiredBrowserTabs";
import {
  browserTabTitle,
  browserURLIsBlank,
  upsertBrowserTab,
} from "@/browser/helpers";
import type { BrowserTabsData } from "@/browser/types";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { BrowserViewSurface } from "./BrowserViewSurface";

type WebviewLoadError = {
  code: string;
  description: string;
  url: string;
};

type BrowserAutomationCursorState = {
  effectVisible: boolean;
  id: string;
  action: ElectronBrowserCursorEvent["action"];
  x: number;
  y: number;
};

export type ElectronWebviewRuntimeHandle = {
  openDevTools: () => void;
  prepareForPresentation: () => Promise<boolean>;
  readyForCapture: () => boolean;
};

export const ElectronWebviewBrowser = forwardRef<ElectronWebviewRuntimeHandle, {
  activeTab: ElectronBrowserSurfaceTab;
  onReadyChange?: (ready: boolean) => void;
  sessionID: string;
}>(function ElectronWebviewBrowser({
  activeTab: activeTabProp,
  onReadyChange,
  sessionID,
}, ref) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const cursorEffectTimerRef = useRef<number | undefined>(undefined);
  // The native host owns navigation failures, including restored history entries.
  const loadError = activeTabProp?.loadError
    ? { ...activeTabProp.loadError, url: activeTabProp.url }
    : null;
  const [isReloading, setIsReloading] = useState(false);
  const [hasPageContent, setHasPageContent] = useState(false);
  const [automationCursor, setAutomationCursor] = useState<BrowserAutomationCursorState | null>(null);
  const ownerSessionID = sessionID;
  const activeTab = activeTabProp;
  const title = browserTabTitle(activeTab, t("browser.newTab"), t("browser.newTab"));
  const tabID = activeTab.id;
  const targetURL = normalizeWebviewURL(activeTab.url);
  const webviewRequestID = activeTabProp?.webviewRequestID || "";

  useEffect(() => {
    if (activeTab.loading) return;
    setIsReloading(false);
    if (!activeTab.loadError && !browserURLIsBlank(targetURL)) setHasPageContent(true);
  }, [activeTab.loading, activeTab.loadError, targetURL]);

  useEffect(() => {
    const bridge = electronBrowserBridge();
    if (!bridge?.onCursor || !ownerSessionID || !tabID) {
      return;
    }
    return bridge.onCursor((event) => {
      if (event.sessionID !== ownerSessionID || event.tabID !== tabID) {
        return;
      }
      const x = Number(event.x);
      const y = Number(event.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return;
      }
      window.clearTimeout(cursorEffectTimerRef.current);
      setAutomationCursor({
        effectVisible: event.action !== "scroll",
        id: `${event.createdAt || Date.now()}:${event.version || 0}:${event.action}`,
        action: event.action,
        x: Math.max(0, x),
        y: Math.max(0, y),
      });
      if (event.action !== "scroll") {
        cursorEffectTimerRef.current = window.setTimeout(() => {
          setAutomationCursor((current) => (current ? { ...current, effectVisible: false } : current));
        }, 800);
      }
    });
  }, [ownerSessionID, tabID]);

  useEffect(() => {
    return () => {
      window.clearTimeout(cursorEffectTimerRef.current);
    };
  }, [ownerSessionID, tabID]);

  useEffect(() => {
    window.clearTimeout(cursorEffectTimerRef.current);
    setAutomationCursor(null);
  }, [ownerSessionID, tabID]);

  const reloadAfterError = useCallback(async () => {
    setIsReloading(true);
    const retryURL = loadError?.url || targetURL || "about:blank";
    if (/^file:/i.test(retryURL)) {
      try {
        const tab = await openLocalBrowserFile({ sessionID: ownerSessionID, tabID, url: retryURL }, t);
        setIsReloading(false);
        if (!tab) return;
        allowElectronBrowserTab(ownerSessionID, tab.id);
        queryClient.setQueryData<BrowserTabsData>(queryKeys.browserTabs(ownerSessionID), (current) => ({
          tabs: upsertBrowserTab(current?.tabs || [], tab),
          processMode: tab.mode || current?.processMode,
        }));
      } catch {
        setIsReloading(false);
      }
      return;
    }
    const bridge = electronBrowserBridge();
    if (bridge && ownerSessionID) {
      void bridge
        .reload({ sessionID: ownerSessionID, tabID, url: retryURL })
        .then((snapshot) => cacheElectronBrowserSnapshot(queryClient, snapshot, ownerSessionID))
        .catch((error) => {
          setIsReloading(false);
          if (!isWebviewNavigationAbortError(error)) {
            console.warn("[browser] webview reload failed", error);
          }
        });
    } else {
      setIsReloading(false);
    }
  }, [loadError?.url, ownerSessionID, queryClient, t, tabID, targetURL]);

  if (!ownerSessionID) {
    return <div className="p-3 text-sm text-muted-foreground">{t("browser.loadFailed")}</div>;
  }

  return (
    <div className="relative h-full min-h-0 overflow-hidden bg-[var(--workspace-chrome-background)]" aria-label={title} role="application">
      <BrowserViewSurface
        ref={ref}
        sessionID={ownerSessionID}
        tabID={tabID}
        requestID={webviewRequestID}
        covered={Boolean(loadError || (activeTab.loading && !hasPageContent))}
        onReadyChange={onReadyChange}
      />
      {!browserURLIsBlank(targetURL) && activeTab.loading && !hasPageContent && !loadError ? (
        <div role="status" data-browser-initial-loading className="absolute inset-0 flex items-center justify-center gap-2 bg-[var(--workspace-chrome-background)] text-sm text-muted-foreground">
          <Spinner />
          {t("common.loading")}
        </div>
      ) : null}
      {loadError ? <BrowserLoadErrorPage error={loadError} onReload={reloadAfterError} reloading={isReloading} /> : null}
      {automationCursor ? <BrowserAutomationCursor cursor={automationCursor} /> : null}
    </div>
  );
});

function BrowserAutomationCursor({ cursor }: { cursor: BrowserAutomationCursorState }) {
  const style = {
    transform: `translate3d(${cursor.x}px, ${cursor.y}px, 0)`,
  } satisfies CSSProperties;
  const iconStyle = {
    filter: "drop-shadow(0 2px 2px rgba(0,0,0,0.5))",
  } satisfies CSSProperties;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 z-20 transition-transform duration-200 ease-out will-change-transform"
      style={style}
    >
      {cursor.effectVisible && cursor.action === "click" ? (
        <span
          key={cursor.id}
          className="absolute top-0 left-0 h-8 w-8 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border border-info/70"
        />
      ) : null}
      {cursor.effectVisible && cursor.action === "type" ? (
        <span key={cursor.id} className="absolute top-0 left-1 h-5 w-0.5 animate-pulse rounded-full bg-info/80" />
      ) : null}
      <MousePointer2
        className="relative h-5 w-5 -translate-x-[16.666667%] -translate-y-[16.666667%] text-neutral-950"
        fill="currentColor"
        stroke="white"
        strokeLinejoin="round"
        data-icon-weight="subtle"
        style={iconStyle}
      />
    </div>
  );
}

export function BrowserLoadErrorPage({ error, onReload, reloading=false }: { error: WebviewLoadError; onReload: () => void; reloading?:boolean }) {
  const { t } = useI18n();
  const connectionError = browserConnectionError(error.code);
  const runtimeFailure=['browser_renderer_crashed','browser_renderer_unresponsive'].includes(error.code);
  const title=runtimeFailure ? t(error.code==='browser_renderer_crashed'?'browser.errorCrashedTitle':'browser.errorUnresponsiveTitle') : t(connectionError.titleKey);
  const message=runtimeFailure ? t(error.code==='browser_renderer_crashed'?'browser.errorCrashed':'browser.errorUnresponsive')
    : t(connectionError.descriptionKey);

  return (
    <div data-browser-error={error.code} role="alert" className="absolute inset-0 z-10 overflow-auto bg-[var(--workspace-background)] text-foreground">
      <div className="mx-auto w-full max-w-[520px] px-8 pt-[18vh] pb-12">
        <FileX className="mb-8 h-12 w-12 text-muted-foreground" data-icon-weight="subtle" />
        <h2 className="text-2xl leading-8 font-semibold text-foreground">{title}</h2>
        <p className="mt-4 text-[15px] leading-6 text-muted-foreground">{message}</p>
        {runtimeFailure ? <p className="mt-6 text-[15px] leading-6 text-muted-foreground">{t("browser.errorRecoveryWarning")}</p> : connectionError.kind === "generic" ? <div className="mt-6 text-[15px] leading-6 text-muted-foreground">
            <p>{t("browser.errorTry")}</p>
          <ul className="mt-1 list-disc space-y-1 pl-7">
            <li>{t("browser.errorCheckNetwork")}</li>
            <li>{t("browser.errorCheckProxy")}</li>
          </ul>
        </div> : null}
        {error.code ? <p className="mt-7 text-[13px] font-medium tracking-wide text-muted-foreground uppercase">{error.code}</p> : null}
        <Button className="mt-12 gap-2 rounded-full px-5" type="button" onClick={onReload} disabled={reloading}>
          <RefreshCw className="h-4 w-4" />
          {t("browser.errorReload")}
        </Button>
      </div>
    </div>
  );
}

function normalizeWebviewURL(rawURL: string) {
  const value = rawURL.trim();
  return !value || browserURLIsBlank(value) ? "about:blank" : value;
}

function isWebviewNavigationAbortError(error: unknown) {
  const message = String(error instanceof Error ? error.message : error || "");
  return message.includes("ERR_ABORTED") || message.includes("(-3)");
}
