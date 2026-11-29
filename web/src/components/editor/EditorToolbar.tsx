import "./editorToolbar.css";
import { StudioToolbar } from "@/studio/StudioToolbar";
import { useEffect, useRef, type ReactNode } from "react";
import { useHorizontalScrollMask } from "@/hooks/useHorizontalScrollMask";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";

export function EditorToolbar({ leading, children, actions, className, scrollClassName }: {
  leading: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  scrollClassName?: string;
}) {
  const { t } = useI18n();
  const scroll = useRef<HTMLDivElement>(null);
  const mask = useHorizontalScrollMask(scroll);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const delta = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? element.clientWidth : 1);
      const next = Math.max(0, Math.min(element.scrollWidth - element.clientWidth, element.scrollLeft + delta));
      if (next !== element.scrollLeft) { event.preventDefault(); element.scrollLeft = next; }
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  return <StudioToolbar><div className={cn("pudding-editor-toolbar", className)} role="toolbar" aria-label={t("editor.formatting")}>
    {leading && <div className="pudding-editor-toolbar-leading">{leading}</div>}
    <div ref={scroll} className={cn("pudding-editor-toolbar-scroll", scrollClassName)} style={mask}>{children}</div>
    {actions && <div className="pudding-editor-toolbar-actions">{actions}</div>}
  </div></StudioToolbar>;
}
