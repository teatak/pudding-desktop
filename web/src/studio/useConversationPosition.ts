import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { clamp, clampConversationPosition, resizeConversation, type ResizeEdge, type ConversationSize, type ConversationLayout, type ConversationPosition, MIN_CONVERSATION_WIDTH, MIN_CONVERSATION_HEIGHT } from "./conversationLayout";

export function useConversationPosition(layout: ConversationLayout, visible: boolean, save: (patch: Partial<ConversationLayout>) => void) {
  const host = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [size, setSize] = useState({ width: MIN_CONVERSATION_WIDTH, height: 180 });
  const [drag, setDrag] = useState<{ position: ConversationPosition; dockY: number }>();
  const [dragging, setDragging] = useState(false);
  const [resize, setResize] = useState<{ position: ConversationPosition; size: ConversationSize }>();
  const moved = useRef(false);
  const cleanup = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    if (!visible) return;
    const measure = () => {
      if (host.current) setViewport((previous) => {
        const next = { width: host.current!.clientWidth, height: host.current!.clientHeight };
        return previous.width === next.width && previous.height === next.height ? previous : next;
      });
      if (panel.current) setSize((previous) => {
        const next = { width: panel.current!.offsetWidth, height: panel.current!.offsetHeight };
        return previous.width === next.width && previous.height === next.height ? previous : next;
      });
    };
    const observer = new ResizeObserver(measure);
    if (host.current) observer.observe(host.current);
    if (panel.current) observer.observe(panel.current);
    measure();
    return () => observer.disconnect();
  }, [visible]);
  useEffect(() => () => cleanup.current(), []);
  useEffect(() => { cleanup.current(); setDrag(undefined); setResize(undefined); setDragging(false); }, [visible, layout.mode]);
  const docked = layout.mode === "docked";
  const position = clampConversationPosition(resize?.position || drag?.position || layout.position, viewport, resize?.size || size);
  const dockY = drag?.dockY ?? layout.dockY;
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    moved.current = false;
    const target = event.target as HTMLElement;
    // React portal events bubble through the header even though menus live
    // outside it. Capturing their pointer would swallow option selection.
    if (!event.currentTarget.contains(target)) return;
    if (!docked && target.closest("button,a,input,[role=combobox]") && !target.closest("[data-studio-drag-handle],[data-studio-title-toggle]")) return;
    event.preventDefault();
    cleanup.current();
    // Capture on the title button itself so an unmoved press still clicks it.
    const element = target.closest<HTMLElement>("[data-studio-title-toggle],[data-studio-drag-handle]") || event.currentTarget;
    const pointerID = event.pointerId;
    const priorFocus = panel.current?.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const startX = event.clientX, startY = event.clientY;
    let next = { position, dockY };
    element.setPointerCapture(pointerID);
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerID) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (!moved.current && Math.hypot(dx, dy) < 4) return;
      moved.current = true;
      next = docked ? { position, dockY: clamp(dockY + dy / Math.max(1, viewport.height - 56), 0, 1) }
        : { dockY, position: clampConversationPosition({ right: position.right - dx, bottom: position.bottom - dy }, viewport, size) };
      setDrag(next);
      setDragging(true);
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointerID) return;
      if (moved.current && e.type !== "pointercancel") save(docked ? { dockY: next.dockY } : { position: next.position });
      cleanup.current();
      if (!docked && moved.current && e.type !== "pointercancel")
        (priorFocus?.isConnected ? priorFocus : panel.current?.querySelector<HTMLElement>("[data-studio-drag-handle]"))?.focus({ preventScroll: true });
      setDrag(undefined);
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    cleanup.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (element.hasPointerCapture(pointerID)) element.releasePointerCapture(pointerID);
    };
  };
  const onResizePointerDown = (edge: ResizeEdge, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault(); event.stopPropagation();
    cleanup.current(); moved.current = false;
    const element = event.currentTarget, pointerID = event.pointerId;
    const priorFocus = panel.current?.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const startX = event.clientX, startY = event.clientY;
    let next = { position, size };
    element.setPointerCapture(pointerID);
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerID) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (!moved.current && Math.hypot(dx, dy) < 4) return;
      moved.current = true;
      next = resizeConversation(position, size, viewport, edge, dx, dy);
      setResize(next); setDragging(true);
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointerID) return;
      if (moved.current && e.type !== "pointercancel") save({ position: next.position,
        size: { width: next.size.width, height: layout.mode === "full" ? next.size.height : layout.size?.height || MIN_CONVERSATION_HEIGHT } });
      cleanup.current();
      if (moved.current && e.type !== "pointercancel")
        (priorFocus?.isConnected ? priorFocus : panel.current?.querySelector<HTMLElement>("[data-studio-drag-handle]"))?.focus({ preventScroll: true });
      setResize(undefined); setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    cleanup.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (element.hasPointerCapture(pointerID)) element.releasePointerCapture(pointerID);
    };
  };
  const preferredSize = resize?.size || layout.size || { width: MIN_CONVERSATION_WIDTH, height: MIN_CONVERSATION_HEIGHT };
  return { host, panel, viewport, dragging, onPointerDown, onResizePointerDown,
    onClickCapture: (event: React.MouseEvent) => { if (moved.current) { event.preventDefault(); event.stopPropagation(); moved.current = false; } },
    style: docked ? { right: 0, top: 8 + dockY * Math.max(0, viewport.height - 56) }
      : { right: position.right, bottom: position.bottom,
        width: Math.min(preferredSize.width, Math.max(0, viewport.width - 16)),
        maxHeight: Math.max(0, viewport.height - 16),
        height: layout.mode === "full" ? Math.min(preferredSize.height, Math.max(0, viewport.height - 16)) : undefined },
  };
}
