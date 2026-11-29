import type { StudioIcon as StudioIconValue } from "@/contracts/studio";
import { SectionDialogContent as DialogContent } from "@/components/SectionDialog";
import { useState } from "react";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { Button } from "@/components/ui/button";
import { DialogCancelButton, Dialog, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/AppDialog";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { itemIconColors, itemIconIDs } from "./appearance";

const swatches = {
  red: "bg-red-500",
  orange: "bg-orange-500",
  amber: "bg-amber-500",
  yellow: "bg-yellow-500",
  green: "bg-green-500",
  emerald: "bg-emerald-500",
  teal: "bg-teal-500",
  cyan: "bg-cyan-500",
  blue: "bg-blue-500",
  indigo: "bg-indigo-500",
  violet: "bg-violet-500",
  purple: "bg-purple-500",
  pink: "bg-pink-500",
  rose: "bg-rose-500",
  slate: "bg-slate-500",
  zinc: "bg-zinc-700",
} as const;

export function ItemAppearanceDialog({
  name, icon: originalIcon, iconColor: originalColor, pending, onClose, onSave,
}: {
  name: string;
  icon?: StudioIconValue;
  iconColor?: string;
  pending: boolean;
  onClose: () => void;
  onSave: (icon: StudioIconValue, iconColor: string) => void;
}) {
  const { t } = useI18n();
  const [icon, setIcon] = useState(originalIcon || "orbit");
  const [iconColor, setIconColor] = useState(originalColor || "violet");
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent
        className="sm:max-w-md flex max-h-[min(88vh,36rem)] flex-col gap-3.5 overflow-hidden p-5"
        data-item-appearance-dialog
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("studio.appearance")}</DialogTitle>
          <DialogDescription>{t("studio.appearanceHint")}</DialogDescription>
        </DialogHeader>
        <div className="flex shrink-0 items-center gap-3 rounded-lg border bg-muted/25 px-3 py-2">
          <StudioItemIcon icon={icon} iconColor={iconColor} size="md" className="!size-9 !rounded-lg [&>svg]:!size-5" />
          <span className="min-w-0 truncate text-sm font-medium">{name}</span>
        </div>
        <div className="grid h-44 sm:h-48 min-h-36 grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1 overflow-y-auto rounded-lg border p-1.5">
          {itemIconIDs.map((id) => (
            <button
              key={id}
              type="button"
              aria-label={t(`studio.icon.${id}`)}
              aria-pressed={icon === id}
              title={t(`studio.icon.${id}`)}
              onClick={() => setIcon(id)}
              className={cn(
                "flex size-10 items-center justify-center rounded-lg border border-transparent hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                icon === id && "border-primary/50 bg-accent ring-2 ring-primary/30",
              )}
            >
              <StudioItemIcon icon={id} iconColor={iconColor} size="md" className="size-7 rounded-lg [&>svg]:size-4" />
            </button>
          ))}
        </div>
        <div className="shrink-0 flex flex-wrap gap-1.5" role="group" aria-label={t("studio.iconColor")}>
          {itemIconColors.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t(`studio.color.${color}`)}
              aria-pressed={iconColor === color}
              title={t(`studio.color.${color}`)}
              onClick={() => setIconColor(color)}
              className={cn(
                "flex size-8 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                iconColor === color && "ring-2 ring-offset-2 ring-foreground/60",
              )}
            >
              <span className={cn("size-5 rounded-full", swatches[color])} />
            </button>
          ))}
        </div>
        <DialogFooter className="shrink-0 pt-1">
          <DialogCancelButton disabled={pending} onClick={onClose}>{t("common.cancel")}</DialogCancelButton>
          <Button
            data-item-appearance-save
            disabled={pending || (icon === originalIcon && iconColor === originalColor)}
            onClick={() => onSave(icon, iconColor)}
          >
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
