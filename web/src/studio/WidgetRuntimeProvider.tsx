import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { WidgetGuest } from "./WidgetGuest";
import { WidgetDetail } from "./StudioPane";
import { useWidgetPreviews } from "./previewRuntime";
import { WidgetRuntimeContext, type WidgetRegistration, type WidgetViewport } from "./runtimeContext";
import { WidgetFloatingLayerShield } from "./WidgetFloatingLayerShield";
import { useAppSearch } from "@/hooks/useAppSearch";
import { visibleWidgetSessionIDs } from "./widgetSessions";
import { registerWidgetPageSessions } from "./widgetConnections";

export function WidgetRuntimeProvider({ children, token }: { children: ReactNode; token: string }) {
  const [registrations, setRegistrations] = useState<Record<string, WidgetRegistration>>({});
  const [viewports, setViewports] = useState<Record<string, WidgetViewport>>({});
  const previews = useWidgetPreviews();
  const register = useCallback((id: string, registration: WidgetRegistration) => {
    setRegistrations((current) => ({ ...current, [id]: registration }));
    return () => setRegistrations((current) => {
      const next = { ...current }; delete next[id]; return next;
    });
  }, []);
  const registerViewport = useCallback((id: string, viewport: WidgetViewport) => {
    setViewports((current) => ({ ...current, [id]: viewport }));
    return () => setViewports((current) => {
      const next = { ...current }; delete next[id]; return next;
    });
  }, []);
  const mainTargets = useMemo(() => new Set(Object.values(registrations)
    .filter(entry => !entry.preview && entry.active).map(entry => entry.key)), [registrations]);
  const context = useMemo(() => ({ register, registerViewport, mainTargets }), [register, registerViewport, mainTargets]);
  const runtimes = new Map<string, WidgetRegistration[]>();
  for (const entry of Object.values(registrations)) {
    runtimes.set(entry.key, [...(runtimes.get(entry.key) || []), entry]);
  }
  return <WidgetRuntimeContext.Provider value={context}>
    {children}
    {Object.values(previews).filter(preview => preview.kind === "source").map((preview) => <WidgetDetail key={`${preview.sessionID}:${preview.id}:${preview.revisionHash}`}
      token={token} id={preview.id} initialRevision={preview.revisionHash} sessionID={preview.sessionID} previewOnly />)}
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden" data-widget-runtime-layer>
      {/* Reordering an existing <webview> detaches its native guest, even when React keeps the DOM node. */}
      {[...runtimes].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([key, entries]) => {
        const main = entries.find((entry) => !entry.preview && entry.active);
        const preview = entries.find((entry) => entry.preview && entry.active);
        const entry = main || preview || entries[0];
        const pip = Object.values(viewports).find((viewport) => key === viewport.target || key.startsWith(`${viewport.target}:`));
        return <WidgetRuntimeHost token={token} key={key} entry={entry} active={Boolean(main || preview || pip)}
          viewport={main?.element || pip?.element} interactive={Boolean(main)} />;
      })}
    </div>
  </WidgetRuntimeContext.Provider>;
}

// Like browser guests, the runtime lives outside the workspace and activity rail.
// Moving between their viewports only changes geometry, never the guest identity.
function WidgetRuntimeHost({ token, entry, active, viewport, interactive }: {
  token: string; entry: WidgetRegistration; active: boolean; viewport?: HTMLDivElement | null; interactive: boolean;
}) {
  const route = useAppSearch();
  const sharedSessions = JSON.stringify(interactive ? visibleWidgetSessionIDs(entry.sessionID, route) : []);
  const itemID = entry.identity.split(":")[0];
  useLayoutEffect(() => {
    const sessions: string[] = JSON.parse(sharedSessions);
    if (sessions.length) return registerWidgetPageSessions(itemID, entry.sessionID, sessions);
  }, [itemID, entry.sessionID, sharedSessions]);
  const host = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const sync = () => {
      const node = host.current;
      const content = surface.current;
      if (!node || !content) return;
      const rect = viewport?.getBoundingClientRect();
      const clipElement = viewport?.closest('[data-conversation-activity-card], .pudding-workspace-stage');
      const clip = clipElement?.getBoundingClientRect();
      const left = Math.max(rect?.left || 0, clip?.left ?? 0);
      const top = Math.max(rect?.top || 0, clip?.top ?? 0);
      const right = Math.min(rect?.right || 0, clip?.right ?? window.innerWidth);
      const bottom = Math.min(rect?.bottom || 0, clip?.bottom ?? window.innerHeight);
      const shown = active && right > left && bottom > top;
      node.dataset.presentation = shown ? (interactive ? "workspace" : "pip") : "standby";
      // Opacity, not display:none: background guests need a rendered surface for capture.
      node.style.opacity = shown ? "1" : "0";
      node.style.pointerEvents = shown && interactive ? "auto" : "none";
      node.style.left = `${shown ? left : 0}px`;
      node.style.top = `${shown ? top : 0}px`;
      node.style.width = `${shown ? right - left : 1280}px`;
      node.style.height = `${shown ? bottom - top : 720}px`;
      content.style.left = `${shown ? rect!.left - left : 0}px`;
      content.style.top = `${shown ? rect!.top - top : 0}px`;
      content.style.width = `${shown && interactive ? Math.ceil(rect!.width) : 1280}px`;
      content.style.height = `${shown && interactive ? Math.ceil(rect!.height) : 720}px`;
      content.style.transform = !interactive && shown ? `scale(${rect!.width / 1280})` : "none";
    };
    const update = () => {
      sync();
      if (active && viewport) frame = requestAnimationFrame(update);
    };
    const resizeObserver = active && viewport ? new ResizeObserver(sync) : null;
    if (resizeObserver && viewport) {
      resizeObserver.observe(viewport);
      const clipElement = viewport.closest('[data-conversation-activity-card], .pudding-workspace-stage, [data-studio-content]');
      if (clipElement) resizeObserver.observe(clipElement);
    }
    update();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
    };
  }, [active, viewport, interactive]);
  return <div ref={host} data-widget-runtime={entry.key} aria-hidden={!interactive}
    className="pointer-events-none fixed top-0 left-0 overflow-hidden opacity-0">
    <div ref={surface} className="relative origin-top-left bg-background">
      <WidgetGuest token={token} html={entry.html} identity={entry.identity} title={entry.title}
        sessionID={entry.sessionID} allowInteraction={!entry.preview} visible={active} onRequest={entry.onRequest} onError={entry.onError} />
    </div>
    {active && interactive && <WidgetFloatingLayerShield />}
  </div>;
}
