import { Minimize, Maximize } from "@/components/icons";
import { AppTooltip } from "@/components/AppTooltip";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export function FocusModeButton({ focused, onClick, disabled, hint, showLabel }: {
  focused: boolean; onClick: () => void; disabled?: boolean; hint?: string; showLabel?: boolean;
}) {
  const { t } = useI18n();
  const label = t(focused ? "workspace.exitFocus" : "workspace.focus");
  const Icon = focused ? Minimize : Maximize;
  const button = (
    <ShellActionButton data-focus-toggle aria-label={hint || label} aria-pressed={focused} aria-disabled={disabled}
      className={cn(
        "no-drag-region transition-colors aria-disabled:opacity-50 active:not-aria-[haspopup]:translate-y-0",
        showLabel ? "h-(--toolbar-icon-button-size) gap-1.5 px-2.5 text-xs" : "pudding-toolbar-icon-button p-0",
      )} onClick={disabled ? undefined : onClick}>
      <Icon className="size-4" />
      {showLabel && label}
    </ShellActionButton>
  );
  return showLabel && !hint ? button : <AppTooltip content={hint || label}>{button}</AppTooltip>;
}
