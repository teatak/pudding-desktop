import { useContext, useId, useLayoutEffect, useRef } from "react";
import { WidgetRuntimeContext, widgetRuntimeKey } from "./runtimeContext";
import { useWidgetPreviews } from "./previewRuntime";
import { useSessionWorkspaceVisible } from "@/hooks/useSessionWorkspacePresentation";

export function useWidgetSourcePreview(sessionID: string) {
  const activity = useWidgetPreviews()[sessionID];
  const context = useContext(WidgetRuntimeContext);
  const workspaceOpen = useSessionWorkspaceVisible(sessionID);
  if (!activity || activity.kind !== "source" || workspaceOpen) return undefined;
  const target = widgetRuntimeKey(sessionID, `${activity.id}:${activity.revisionHash}`);
  return [...(context?.mainTargets ?? [])].some(key => key === target || key.startsWith(`${target}:`)) ? undefined : activity;
}

// Source previews stay inside the corresponding widget's resource card.
export function WidgetPreviewPip({ sessionID }: { sessionID: string }) {
  const activity = useWidgetSourcePreview(sessionID);
  if (!activity) return null;
  return <div data-widget-preview-pip data-phase={activity.phase}
    className="pointer-events-none overflow-hidden border-t border-border/70 bg-popover">
    <WidgetPreviewViewport target={widgetRuntimeKey(sessionID, `${activity.id}:${activity.revisionHash}`)} />
  </div>;
}

export function WidgetPreviewViewport({ target }: { target: string }) {
  const context = useContext(WidgetRuntimeContext)!;
  const element = useRef<HTMLDivElement>(null);
  const viewportID = useId();
  const { registerViewport } = context;
  useLayoutEffect(() => {
    if (element.current) return registerViewport(viewportID, {
      target, element: element.current,
    });
  }, [registerViewport, viewportID, target]);
  return <div ref={element} className="relative aspect-video overflow-hidden bg-muted/50" />;
}
