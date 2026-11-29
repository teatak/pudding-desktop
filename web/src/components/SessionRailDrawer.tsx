import { useId, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  cancelRailDrawerClose,
  scheduleRailDrawerClose,
  setRailDrawerOpen,
  useRailResponsiveCollapsed,
  useRailWidth,
} from "@/state/railStore";

export function SessionRailDrawer({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const width = useRailWidth();
  const responsiveCollapsed = useRailResponsiveCollapsed();
  const anchorName = `--sidebar-drawer-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return <>
    <div aria-hidden className="pointer-events-none absolute inset-0" style={{ anchorName } as CSSProperties} />
    {createPortal(
      // Escape the app layout's isolated stacking context, above browser and
      // floating conversation layers, but below portalled menus and dialogs.
      <div data-sidebar-drawer-layer className="pointer-events-none fixed z-[45]" style={{
        positionAnchor: anchorName,
        top: "anchor(top)", left: "anchor(left)",
        width: "anchor-size(width)", height: "anchor-size(height)",
        "--shell-sidebar-expanded-width": `${width}px`,
      } as CSSProperties}>
        <button aria-label={t("rail.collapse")} tabIndex={-1} type="button"
          className={cn(
            "pudding-sidebar-backdrop pointer-events-auto no-drag-region absolute inset-x-0 inset-y-0",
            responsiveCollapsed ? "bg-overlay" : "bg-transparent",
          )}
          onMouseEnter={scheduleRailDrawerClose}
          onClick={() => setRailDrawerOpen(false)} />
        <aside data-session-rail-drawer
          className="pudding-sidebar-drawer pointer-events-auto absolute inset-y-0 left-0 flex flex-col text-sidebar-foreground shadow-[8px_0_24px_-12px_rgb(0_0_0/0.22)]"
          style={{ width: "var(--shell-sidebar-expanded-width)" }}
          onMouseEnter={cancelRailDrawerClose}
          onMouseMove={cancelRailDrawerClose}
          onMouseLeave={scheduleRailDrawerClose}>
          {children}
        </aside>
      </div>, document.body,
    )}
  </>;
}
