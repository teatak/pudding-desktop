import { Minus, Plus, Printer, Search, ZoomIn } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DropdownMenuShortcut } from "@/components/ui/dropdown-menu";
import { AppDropdownMenuItem, AppDropdownMenuSeparator } from "@/components/AppMenu";
import { useI18n } from "@/i18n";
import { primaryShortcut } from "@/lib/keyboardShortcuts";

export function PageMenuItems({ onFind, onPrint, zoomPercent, onZoom, disabled = false, trailingSeparator = true }: {
  onFind: () => void;
  onPrint: () => void;
  zoomPercent: number;
  onZoom: (action: "in" | "out" | "reset") => void;
  disabled?: boolean;
  trailingSeparator?: boolean;
}) {
  const { t } = useI18n();
  return <>
    <AppDropdownMenuItem aria-keyshortcuts={primaryShortcut("F").aria} disabled={disabled} onSelect={onFind}><Search />{t("browser.findInPage")}<DropdownMenuShortcut>{primaryShortcut("F").label}</DropdownMenuShortcut></AppDropdownMenuItem>
    <AppDropdownMenuItem aria-keyshortcuts={primaryShortcut("P").aria} disabled={disabled} onSelect={onPrint}><Printer />{t("browser.print")}<DropdownMenuShortcut>{primaryShortcut("P").label}</DropdownMenuShortcut></AppDropdownMenuItem>
    <AppDropdownMenuSeparator />
    <div className="flex h-9 items-center gap-1 px-1.5 text-sm">
      <ZoomIn className="size-4 text-muted-foreground" /><span className="min-w-0 flex-1">{t("browser.zoom")}</span>
      <div className="pudding-round-group flex items-center border bg-muted/35">
        <Button disabled={disabled || zoomPercent <= 25} aria-label={t("browser.zoomOut")} className="size-7 rounded-l-full rounded-r-none" size="icon-sm" type="button" variant="ghost" onClick={() => onZoom("out")}><Minus className="size-3.5" /></Button>
        <Button disabled={disabled} aria-label={t("browser.zoomReset")} className="h-7 w-14 rounded-none border-x px-1 text-xs tabular-nums" size="sm" type="button" variant="ghost" onClick={() => onZoom("reset")}>{zoomPercent}%</Button>
        <Button disabled={disabled || zoomPercent >= 500} aria-label={t("browser.zoomIn")} className="size-7 rounded-l-none rounded-r-full" size="icon-sm" type="button" variant="ghost" onClick={() => onZoom("in")}><Plus className="size-3.5" /></Button>
      </div>
    </div>
    {trailingSeparator && <AppDropdownMenuSeparator />}
  </>;
}
