import { useRouter } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

import { ChevronLeft, ChevronRight } from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";

function subscribe(onChange: () => void) {
  window.navigation.addEventListener("currententrychange", onChange);
  return () => window.navigation.removeEventListener("currententrychange", onChange);
}

// Electron's Navigation API exposes both ends of the same native history used
// by TanStack Router, including after a reload or a new branch. No second stack.
function navigationSnapshot() {
  return Number(window.navigation.canGoBack) | (Number(window.navigation.canGoForward) << 1);
}

export function AppHistoryControls() {
  const { history } = useRouter();
  const { t } = useI18n();
  const available = useSyncExternalStore(subscribe, navigationSnapshot, () => 0);

  return (
    <>
      {([
        { direction: "back", label: t("navigation.back"), enabled: available & 1, Icon: ChevronLeft },
        { direction: "forward", label: t("navigation.forward"), enabled: available & 2, Icon: ChevronRight },
      ] as const).map(({ direction, label, enabled, Icon }) => (
        <Tooltip key={direction}>
          <TooltipTrigger asChild>
            <ShellActionButton
              aria-label={label}
              data-app-history={direction}
              disabled={!enabled}
              size="icon-sm"
              onClick={() => history[direction]()}
            >
              <Icon />
            </ShellActionButton>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}
    </>
  );
}
