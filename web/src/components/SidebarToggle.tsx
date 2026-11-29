import { PanelLeft } from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import {
  handleRailToggleMouseLeave,
  openRailDrawerOnHover,
  toggleRail,
  useRailCollapsed,
  useRailDrawerOpen,
} from "@/state/railStore";

export function SidebarToggle({ tabIndex }: { tabIndex?: number }) {
  const { t } = useI18n();
  const collapsed = useRailCollapsed();
  const drawerOpen = useRailDrawerOpen();
  const shown = !collapsed || drawerOpen;
  return (
    <ShellActionButton
      aria-label={shown ? t("rail.collapse") : t("rail.expand")}
      data-sidebar-toggle
      className="size-7 opacity-100"
      size="icon-sm"
      tabIndex={tabIndex}
      onClick={toggleRail}
      onMouseEnter={() => {
        if (collapsed) {
          openRailDrawerOnHover();
        }
      }}
      onMouseLeave={(event) => {
        if (collapsed) {
          handleRailToggleMouseLeave(!event.currentTarget.closest("[data-session-rail-drawer]"));
        }
      }}
    >
      <PanelLeft />
    </ShellActionButton>
  );
}
