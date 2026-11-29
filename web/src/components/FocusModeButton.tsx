import { Minimize2, Maximize2 } from "@/components/icons";
import { AppTooltip } from "@/components/AppTooltip";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";

export function FocusModeButton({ focused, onClick, disabled, hint }: { focused: boolean; onClick: () => void; disabled?: boolean; hint?: string }) {
  const { t } = useI18n();
  const label = t(focused ? "workspace.exitFocus" : "workspace.focus");
  const Icon = focused ? Minimize2 : Maximize2;
  return <AppTooltip content={hint || label}>
    <ShellActionButton data-focus-toggle aria-label={hint || label} aria-pressed={focused} aria-disabled={disabled}
      className="pudding-toolbar-icon-button no-drag-region p-0 transition-colors aria-disabled:opacity-50 active:not-aria-[haspopup]:translate-y-0" onClick={disabled ? undefined : onClick}>
      <Icon className="size-4" />
    </ShellActionButton>
  </AppTooltip>;
}
