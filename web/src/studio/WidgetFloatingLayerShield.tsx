import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { floatingLayers } from "@/lib/floatingLayers";

export function WidgetFloatingLayerShield() {
  const open = useSyncExternalStore(floatingLayers.subscribe, floatingLayers.getSnapshot, () => false);
  const [holding, setHolding] = useState(false);
  const [retained, setRetained] = useState(open);
  const pointers = useRef(new Set<number>());
  const releaseFrame = useRef(0);
  useLayoutEffect(() => {
    if (open) { setRetained(true); return; }
    if (holding) return;
    // Electron can deliver an input blur before the outside pointerdown. Keep
    // the shield for that dispatch rather than removing its next click target.
    const frame = requestAnimationFrame(() => setRetained(false));
    return () => cancelAnimationFrame(frame);
  }, [open, holding]);
  const release = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    cancelAnimationFrame(releaseFrame.current);
    // Outside dismissal can unmount a menu on pointerdown. Keep the shield
    // through pointerup AND the ensuing click so neither reaches the guest.
    releaseFrame.current = requestAnimationFrame(() => {
      if (!pointers.current.size) setHolding(false);
    });
  };
  useEffect(() => {
    const reset = () => { pointers.current.clear(); setHolding(false); };
    window.addEventListener("focus", reset);
    return () => { cancelAnimationFrame(releaseFrame.current); window.removeEventListener("focus", reset); };
  }, []);
  if (!open && !holding && !retained) return null;
  return <div data-widget-floating-shield aria-hidden="true"
    className="no-drag-region absolute inset-0 z-10 bg-transparent"
    // The host disables pointer events when clipped or hidden. Do not override
    // that with pointer-events:auto on a standby guest's otherwise large rect.
    style={{ pointerEvents: "inherit" }}
    onPointerDown={(event) => {
      pointers.current.add(event.pointerId);
      setHolding(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
    onContextMenu={(event) => event.preventDefault()} />;
}
