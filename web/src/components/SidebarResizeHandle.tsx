import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { syncNativeResizeTargets, useNativeResizeTarget } from "@/components/WorkspaceResizableHandle";
import { useI18n } from "@/i18n";
import { sessionRailLayout, workspaceLayout } from "@/lib/layoutConstants";
import { clampSidebarWidth, sidebarMaximumWidth } from "@/lib/sidebarLayout";
import { finishRailAnimation, saveRailWidth, setRailWidth } from "@/state/railStore";
import { cn } from "@/lib/utils";

export function SidebarResizeHandle({ width, layoutNode, dockedLeftGroupRatio }: {
  width: number;
  layoutNode: HTMLElement | null;
  dockedLeftGroupRatio?: number;
}) {
  const { t } = useI18n();
  const [handleElement, setHandleElement] = useState<HTMLDivElement | null>(null);
  const [maximum, setMaximum] = useState<number>(sessionRailLayout.maxWidthPx);
  // Only this handle needs the pixel-specific limit. Keep resize updates out of
  // App so changing the window size doesn't render the whole conversation tree.
  useLayoutEffect(() => {
    if (!layoutNode) return;
    const update = (layoutWidth: number) => setMaximum(sidebarMaximumWidth(layoutWidth,
      layoutWidth >= workspaceLayout.drawerBreakpointPx ? dockedLeftGroupRatio : undefined));
    update(layoutNode.clientWidth);
    const observer = new ResizeObserver(([entry]) => update(entry.contentRect.width));
    observer.observe(layoutNode);
    return () => observer.disconnect();
  }, [layoutNode, dockedLeftGroupRatio]);
  const [dragging, setDragging] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupRef.current?.(), []);
  useNativeResizeTarget(handleElement, true, true, "pudding-sidebar-resize-target");

  const commit = (next: number) => {
    finishRailAnimation();
    setRailWidth(clampSidebarWidth(next, maximum));
    syncNativeResizeTargets();
    saveRailWidth();
  };
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    cleanupRef.current?.();
    const handle = event.currentTarget;
    const pointerID = event.pointerId;
    const startX = event.clientX;
    const startWidth = width;
    let frame = 0;
    let pendingX: number | undefined;
    let finished = false;
    const shield = document.createElement("div");
    shield.className = "pudding-agent-console-resize-shield no-drag-region";
    shield.setAttribute("aria-hidden", "true");
    shield.style.cursor = "ew-resize";
    handle.focus();
    try {
      handle.setPointerCapture(pointerID);
    } catch {
      // Forwarded pointer events rely on the full-screen shield below.
    }
    document.body.appendChild(shield);
    finishRailAnimation();
    document.documentElement.dataset.sidebarResizing = "true";
    setDragging(true);
    const update = (clientX: number) => {
      setRailWidth(clampSidebarWidth(startWidth + clientX - startX, maximum));
      syncNativeResizeTargets();
    };
    const flush = () => {
      window.cancelAnimationFrame(frame);
      frame = 0;
      if (pendingX !== undefined) update(pendingX);
      pendingX = undefined;
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      flush();
      shield.remove();
      saveRailWidth();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", finish);
      handle.removeEventListener("lostpointercapture", finish);
      if (handle.hasPointerCapture(pointerID)) handle.releasePointerCapture(pointerID);
      delete document.documentElement.dataset.sidebarResizing;
      setDragging(false);
      cleanupRef.current = null;
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerID) return;
      next.preventDefault();
      pendingX = next.clientX;
      if (!frame) frame = window.requestAnimationFrame(flush);
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerID) return;
      pendingX = next.clientX;
      finish();
    };
    const cancel = (next: PointerEvent) => {
      if (next.pointerId === pointerID) finish();
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", finish);
    handle.addEventListener("lostpointercapture", finish);
    cleanupRef.current = finish;
  };

  return (
    <div
      ref={setHandleElement}
      aria-label={t("rail.resize")}
      aria-orientation="vertical"
      aria-valuemin={sessionRailLayout.minWidthPx}
      aria-valuemax={maximum}
      aria-valuenow={width}
      data-separator={dragging ? "active" : undefined}
      className="pudding-sidebar-resize-handle group no-drag-region absolute top-(--toolbar-h) bottom-0 z-50 flex w-3 -translate-x-1/2 touch-none items-center justify-center outline-none"
      style={{ left: "calc(var(--shell-sidebar-width) - 0.5px)" }}
      role="separator"
      tabIndex={0}
      onPointerDown={startResize}
      onDoubleClick={() => commit(sessionRailLayout.defaultWidthPx)}
      onKeyDown={(event) => {
        const delta = event.shiftKey ? 20 : 10;
        const next = event.key === "ArrowLeft" ? width - delta
          : event.key === "ArrowRight" ? width + delta
          : event.key === "Home" ? sessionRailLayout.minWidthPx
          : event.key === "End" ? maximum
          : event.key === "Enter" ? sessionRailLayout.defaultWidthPx : undefined;
        if (next === undefined) return;
        event.preventDefault();
        commit(next);
      }}
    >
      <div aria-hidden className={cn("pointer-events-none h-8 w-[3px] rounded-full bg-muted-foreground/70 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100", dragging && "opacity-100")} />
    </div>
  );
}
