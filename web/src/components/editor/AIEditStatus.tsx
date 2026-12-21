import { Check, X } from "lucide-react";
import { useI18n } from "@/i18n";
import { AppTooltip } from "@/components/AppTooltip";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function AIEditStatus({ active, completed, busy, undoDisabled, onCancel, onUndo, onDismiss }: {
  active: boolean;
  completed: boolean;
  busy: boolean;
  undoDisabled?: boolean;
  onCancel?: () => void;
  onUndo?: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  if (!active && !completed) return null;
  const label = t(active ? "editor.aiEditing" : "editor.editCompleted");
  const actions = <>
    {active ? onCancel && <Button data-ai-edit-cancel className="pudding-round-action" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>{t("editor.cancelEdit")}</Button> : <>
      <Button data-ai-edit-undo className="pudding-round-action" variant="ghost" size="sm" disabled={busy || undoDisabled} onClick={onUndo}>{t("editor.undoAIEdit")}</Button>
      <AppTooltip content={t("common.close")}><Button data-ai-edit-dismiss className="pudding-round-action" variant="ghost" size="icon-sm" disabled={busy} aria-label={t("common.close")} onClick={onDismiss}><X /></Button></AppTooltip>
    </>}
  </>;
  return <div data-page-edit-status className="pudding-ai-edit-status">
    <Popover>
      <AppTooltip content={label}><PopoverTrigger asChild><button type="button" className="pudding-round-action pudding-ai-edit-trigger pudding-toolbar-dropdown" aria-label={label}>
        {active ? <Spinner className="size-4" /> : <Check className="size-4" />}<span className="pudding-ai-edit-label" role="status">{label}</span>
      </button></PopoverTrigger></AppTooltip>
      <PopoverContent data-ai-edit-menu align="end" className="w-auto max-w-[calc(100vw-2rem)] gap-2 p-2">
        <span className="px-2 text-xs text-muted-foreground">{label}</span><div className="flex items-center gap-1">{actions}</div>
      </PopoverContent>
    </Popover>
    <div className="pudding-ai-edit-actions">{actions}</div>
  </div>;
}
