import { browserConnectionError } from "@/browser/browserConnectionError";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileX, MousePointer2, RefreshCw } from "@/components/icons";
import { toast } from "@/lib/notifications";
import {
  createElement,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
} from "react";

import { BrowserStartPage } from "@/browser/BrowserStartPage";
import {
  captureHostFocusSnapshot,
  restoreHostFocusSnapshot,
  watchHostFocusInteraction,
  type HostFocusSnapshot,
} from "@/browser/browserAutomationFocus";
import { openLocalBrowserFile } from "@/browser/openLocalFile";
import { browserNavigationErrorHasPage, browserOpenErrorDescription } from "@/browser/browserErrors";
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

type WebviewElement = HTMLElement & {
  openDevTools: () => void;
  getWebContentsId?: () => number;
  getURL?: () => string;
};

type WebviewLoadError = {
  code: string;
  description: string;
  url: string;
};

type WebviewProps = HTMLAttributes<HTMLElement> & {
  ref: (node: WebviewElement | null) => void;
  src: string;
  partition: string;
  allowpopups: string;
  webpreferences: string;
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
  focusForAutomation: () => boolean;
  readyForCapture: () => boolean;
  releaseAutomationFocus: () => void;
};

export const ElectronWebviewBrowser = forwardRef<ElectronWebviewRuntimeHandle, {
  activeTab: ElectronBrowserSurfaceTab;
  onReadyChange?: (ready: boolean) => void;
  sessionID: string;
  token: string;
}>(function ElectronWebviewBrowser({
  activeTab: activeTabProp,
  onReadyChange,
  sessionID,
  token,
}, ref) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const webviewRef = useRef<WebviewElement | null>(null);
  const webviewReadyRef = useRef(false);
  const webviewReadyCleanupRef = useRef<(() => void) | null>(null);
  const targetURLRef = useRef("");
  const cursorEffectTimerRef = useRef<number | undefined>(undefined);
  const hostFocusSnapshotRef = useRef<HostFocusSnapshot | null>(null);
  const hostFocusInteractionCleanupRef = useRef<(() => void) | null>(null);
  const hostCompositionActiveRef = useRef(false);
  const webviewFocusLeaseRef = useRef<(() => void) | null>(null);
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
  targetURLRef.current = targetURL;

  const releaseAutomationFocus = useCallback(() => {
    hostFocusInteractionCleanupRef.current?.();
    hostFocusInteractionCleanupRef.current = null;
    const releaseLease = webviewFocusLeaseRef.current;
    webviewFocusLeaseRef.current = null;
    try {
      releaseLease?.();
    } catch {
      // Focus restoration below must still run if a stale DOM node rejects lease cleanup.
    }
    const snapshot = hostFocusSnapshotRef.current;
    hostFocusSnapshotRef.current = null;
    if (snapshot) {
      try {
        restoreHostFocusSnapshot(snapshot);
      } catch {
        // The focused control may have changed type or detached during automation.
      }
    }
  }, []);

  const focusForAutomation = useCallback(() => {
    releaseAutomationFocus();
    const node = webviewRef.current;
    if (hostCompositionActiveRef.current || !node?.isConnected || !webviewReadyRef.current) {
      return false;
    }
    try {
      hostFocusSnapshotRef.current = captureHostFocusSnapshot();
      webviewFocusLeaseRef.current = acquireWebviewFocusLease(node);
      if (hostFocusSnapshotRef.current) {
        hostFocusInteractionCleanupRef.current = watchHostFocusInteraction(node, () => {
          hostFocusSnapshotRef.current = null;
        });
      }
      node.focus({ preventScroll: true });
      const focused = document.activeElement === node;
      if (!focused) {
        releaseAutomationFocus();
      }
      return focused;
    } catch {
      releaseAutomationFocus();
      return false;
    }
  }, [releaseAutomationFocus]);

  useImperativeHandle(ref, () => ({
    openDevTools: () => {
      if (webviewReadyRef.current) webviewRef.current?.openDevTools();
    },
    prepareForPresentation: async () => {
      const node = webviewRef.current;
      if (!node?.isConnected) return false;
      // A new guest has no previous page frame to flash. Its loading/start UI
      // can be shown while the guest attaches and navigates.
      if (!webviewReadyRef.current) return true;
      const bridge = electronBrowserBridge();
      if (!bridge) throw new Error("browser bridge unavailable");
      const webContentsID = webviewContentsID(node);
      if (!webContentsID) return false;
      const style = getComputedStyle(node);
      return bridge.preparePresentation({
        webContentsID,
        width: Number.parseFloat(style.width),
        height: Number.parseFloat(style.height),
      });
    },
    focusForAutomation,
    readyForCapture: () => Boolean(webviewRef.current?.isConnected && webviewReadyRef.current),
    releaseAutomationFocus,
  }), [focusForAutomation, releaseAutomationFocus]);

  const openRecentMutation = useMutation({
    mutationFn: async (url: string) => {
      const bridge = electronBrowserBridge();
      if (!bridge) {
        throw new Error("browser bridge unavailable");
      }
      if (/^file:/i.test(url)) {
        return openLocalBrowserFile({ sessionID: ownerSessionID, tabID, url }, t);
      }
      return bridge.loadURL({ sessionID: ownerSessionID, tabID, url });
    },
    onSuccess: (result) => {
      if (!result) return;
      if ("tabID" in result) {
        cacheElectronBrowserSnapshot(queryClient, result, ownerSessionID);
      } else {
        allowElectronBrowserTab(ownerSessionID, result.id);
        queryClient.setQueryData<BrowserTabsData>(queryKeys.browserTabs(ownerSessionID), (current) => ({
          tabs: upsertBrowserTab(current?.tabs || [], result),
          processMode: result.mode || current?.processMode,
        }));
      }
    },
    onError: async (error, url) => {
      if (!isWebviewNavigationAbortError(error)
        && !await browserNavigationErrorHasPage(error, { sessionID: ownerSessionID, tabID })) {
        toast.error(t("browser.openFailed"), { description: browserOpenErrorDescription({ url }, error) });
      }
    },
  });

  const setWebviewRef = useCallback((node: WebviewElement | null) => {
    webviewReadyCleanupRef.current?.();
    webviewReadyCleanupRef.current = null;
    webviewRef.current = node;
    webviewReadyRef.current = false;
    onReadyChange?.(false);
    if (!node) {
      return;
    }
    const handleReady = () => {
      webviewReadyRef.current = true;
      if (!browserURLIsBlank(webviewCurrentURL(node))) {
        setHasPageContent(true);
      }
      if (browserURLIsBlank(targetURLRef.current)) {
        onReadyChange?.(true);
      }
    };
    const handleFinishLoad = () => {
      setIsReloading(false);
      const currentURL = webviewCurrentURL(node);
      if (!browserURLIsBlank(currentURL)) {
        setHasPageContent(true);
        onReadyChange?.(true);
      }
    };
    node.addEventListener("dom-ready", handleReady);
    node.addEventListener("did-finish-load", handleFinishLoad);
    webviewReadyCleanupRef.current = () => {
      node.removeEventListener("dom-ready", handleReady);
      node.removeEventListener("did-finish-load", handleFinishLoad);
      if (webviewRef.current === node) {
        webviewReadyRef.current = false;
        onReadyChange?.(false);
      }
    };
  }, [onReadyChange]);

  useEffect(() => {
    const handleCompositionStart = () => {
      hostCompositionActiveRef.current = true;
    };
    const handleCompositionEnd = () => {
      hostCompositionActiveRef.current = false;
    };
    document.addEventListener("compositionstart", handleCompositionStart, true);
    document.addEventListener("compositionend", handleCompositionEnd, true);
    return () => {
      document.removeEventListener("compositionstart", handleCompositionStart, true);
      document.removeEventListener("compositionend", handleCompositionEnd, true);
    };
  }, []);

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
      releaseAutomationFocus();
    };
  }, [ownerSessionID, releaseAutomationFocus, tabID]);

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

  useEffect(() => {
    const node = webviewRef.current;
    const bridge = electronBrowserBridge();
    if (!node || !bridge || !ownerSessionID) {
      return;
    }
    let disposed = false;
    let registeredWebContentsID = 0;
    let registrationInFlight = false;
    let retryDelayMS = 100;
    let retryTimer: number | undefined;
    const scheduleRetry = () => {
      if (disposed || retryTimer !== undefined) {
        return;
      }
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        register();
      }, retryDelayMS);
      retryDelayMS = Math.min(retryDelayMS * 2, 1_500);
    };
    const register = () => {
      if (disposed) {
        return;
      }
      if (!webviewReadyRef.current || !node.isConnected) {
        scheduleRetry();
        return;
      }
      const webContentsID = webviewContentsID(node);
      if (!webContentsID) {
        scheduleRetry();
        return;
      }
      if (registeredWebContentsID === webContentsID) {
        return;
      }
      if (registrationInFlight) {
        scheduleRetry();
        return;
      }
      const currentURL = normalizeWebviewURL(webviewCurrentURL(node));
      const desiredURL = targetURLRef.current;
      const registrationURL = browserURLIsBlank(currentURL) && !browserURLIsBlank(desiredURL) ? desiredURL : currentURL;
      registrationInFlight = true;
      void bridge
        .registerWebview({
          sessionID: ownerSessionID,
          tabID,
          url: registrationURL,
          webContentsID,
          requestID: webviewRequestID || undefined,
          createdAt: activeTab?.createdAt,
        })
        .then((snapshot) => {
          if (!disposed && webviewContentsID(node) === webContentsID) {
            registeredWebContentsID = webContentsID;
            window.clearTimeout(retryTimer);
            retryTimer = undefined;
            cacheElectronBrowserSnapshot(queryClient, snapshot, ownerSessionID);
          }
        })
        .catch(() => {
          scheduleRetry();
        })
        .finally(() => {
          registrationInFlight = false;
          if (!disposed && webviewContentsID(node) !== registeredWebContentsID) {
            scheduleRetry();
          }
        });
    };
    const listener = () => register();
    node.addEventListener("dom-ready", listener);
    node.addEventListener("did-finish-load", listener);
    node.addEventListener("did-navigate", listener);
    node.addEventListener("did-navigate-in-page", listener);
    node.addEventListener("page-title-updated", listener);
    node.addEventListener("page-favicon-updated", listener);
    if (webviewReadyRef.current) {
      register();
    }
    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      node.removeEventListener("dom-ready", listener);
      node.removeEventListener("did-finish-load", listener);
      node.removeEventListener("did-navigate", listener);
      node.removeEventListener("did-navigate-in-page", listener);
      node.removeEventListener("page-title-updated", listener);
      node.removeEventListener("page-favicon-updated", listener);
    };
  }, [activeTab?.createdAt, ownerSessionID, queryClient, tabID, webviewRequestID]);

  if (!ownerSessionID) {
    return <div className="p-3 text-sm text-muted-foreground">{t("browser.loadFailed")}</div>;
  }

  return (
    <div className="relative h-full min-h-0 overflow-hidden bg-[var(--workspace-chrome-background)]" aria-label={title} role="application">
      {createElement("webview", {
        ref: setWebviewRef,
        className: "h-full w-full bg-[var(--workspace-chrome-background)]",
        src: "about:blank",
        partition: "persist:pudding-default",
        allowpopups: "true",
        webpreferences: "contextIsolation=yes,sandbox=yes",
      } satisfies WebviewProps)}
      {!browserURLIsBlank(targetURL) && activeTab.loading && !hasPageContent && !loadError ? (
        <div role="status" data-browser-initial-loading className="absolute inset-0 flex items-center justify-center gap-2 bg-[var(--workspace-chrome-background)] text-sm text-muted-foreground">
          <Spinner />
          {t("common.loading")}
        </div>
      ) : null}
      {browserURLIsBlank(targetURL) && !activeTab.loading && !loadError && !isReloading ? (
        <BrowserStartPage
          token={token}
          sessionID={ownerSessionID}
          pending={openRecentMutation.isPending}
          onOpen={(url) => openRecentMutation.mutate(url)}
        />
      ) : null}
      {loadError ? <BrowserLoadErrorPage error={loadError} onReload={reloadAfterError} reloading={isReloading} /> : null}
      {automationCursor ? <BrowserAutomationCursor cursor={automationCursor} /> : null}
    </div>
  );
});

function acquireWebviewFocusLease(node: HTMLElement) {
  const inertAncestors: Array<{ ariaHidden: string | null; element: HTMLElement }> = [];
  for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.inert) {
      inertAncestors.push({ ariaHidden: ancestor.getAttribute("aria-hidden"), element: ancestor });
      ancestor.inert = false;
    }
  }
  const hidden = window.getComputedStyle(node).visibility === "hidden";
  const previousStyle = hidden
    ? {
        opacity: node.style.opacity,
        pointerEvents: node.style.pointerEvents,
        visibility: node.style.visibility,
      }
    : null;
  if (previousStyle) {
    node.style.opacity = "0";
    node.style.pointerEvents = "none";
    node.style.visibility = "visible";
  }
  return () => {
    if (node.isConnected && previousStyle) {
      if (node.style.opacity === "0") node.style.opacity = previousStyle.opacity;
      if (node.style.pointerEvents === "none") node.style.pointerEvents = previousStyle.pointerEvents;
      if (node.style.visibility === "visible") node.style.visibility = previousStyle.visibility;
    }
    for (const { ariaHidden, element } of inertAncestors) {
      if (element.isConnected && !element.inert && element.getAttribute("aria-hidden") === ariaHidden) {
        element.inert = true;
      }
    }
  };
}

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

function webviewCurrentURL(node: WebviewElement | null | undefined) {
  if (!node) {
    return "";
  }
  try {
    return node.getURL?.() || "";
  } catch (error) {
    if (!isWebviewNotReadyError(error)) {
      console.warn("[browser] webview URL read failed", error);
    }
    return "";
  }
}

function webviewContentsID(node: WebviewElement | null | undefined) {
  if (!node || !node.isConnected) {
    return undefined;
  }
  try {
    return node.getWebContentsId?.();
  } catch (error) {
    if (!isWebviewNotReadyError(error)) {
      console.warn("[browser] webview contents id read failed", error);
    }
    return undefined;
  }
}

function isWebviewNavigationAbortError(error: unknown) {
  const message = String(error instanceof Error ? error.message : error || "");
  return message.includes("ERR_ABORTED") || message.includes("(-3)");
}

function isWebviewNotReadyError(error: unknown) {
  const message = String(error instanceof Error ? error.message : error || "");
  return message.includes("dom-ready") || message.includes("attached to the DOM");
}
