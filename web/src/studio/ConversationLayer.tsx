import { useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { createPortal } from "react-dom";

// Browser/widget native guests live outside the app stage. Keep the conversation
// above their runtime layer without moving/remounting its input when layouts change.
export function ConversationLayer({ active, children, floating = true, className = "", style, transition, inlineContainer }: { active: boolean; children: ReactNode; floating?: boolean; className?: string; style?: CSSProperties; transition?: string; inlineContainer?: HTMLElement | null }) {
  const viewport = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [container] = useState(() => document.createElement("div"));
  const [attached, setAttached] = useState(false);
  useLayoutEffect(() => {
    const parent = floating ? document.body : inlineContainer ?? viewport.current!;
    // Keep one React portal and its input DOM. Normal chat participates in the
    // app's stacking order; only floating chat needs to sit above native guests.
    const focused = container.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    if (container.isConnected && parent.moveBefore) parent.moveBefore(container, null);
    else {
      parent.appendChild(container);
      focused?.focus({ preventScroll: true });
    }
    // Children measure inherited layout, avatar size and transcript offsets in
    // layout effects. Mount them only after the portal is in the document.
    setAttached(true);
  }, [container, floating, inlineContainer]);
  useLayoutEffect(() => () => container.remove(), [container]);
  useLayoutEffect(() => {
    // Inline chat stays in CSS layout, inheriting the shell's animated sidebar
    // width. Measuring it into a fixed box lags the sidebar by a frame.
    if (!attached || !active || !floating) return;
    const update = () => {
      const rect = viewport.current!.getBoundingClientRect();
      Object.assign(layer.current!.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    };
    const observer = new ResizeObserver(update);
    for (let node: HTMLElement | null = viewport.current; node; node = node.parentElement) observer.observe(node);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [attached, active, floating]);
  return <>
    <div ref={viewport} className="pointer-events-none absolute inset-0" />
    {attached && createPortal(<div ref={layer} data-conversation-layer data-workspace-transition={transition}
      style={{ ...style, ...(!floating ? { left: 0, top: 0, width: "100%", height: "100%" } : {}) }} hidden={!active}
      className={`pointer-events-none z-30 ${floating ? "fixed" : "absolute inset-0"} ${className}`}>{children}</div>, container)}
  </>;
}
