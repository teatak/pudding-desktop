import { useEffect, useState } from "react";
import { LockKeyhole, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ShellActionButton } from "@/components/ShellActionButton";
import { desktopBridge, type WidgetPermissionName } from "@/lib/desktopBridge";
import { useI18n } from "@/i18n";
import "./widgetError.css";

export function WidgetClipboardPermissionHint({ itemID, visible, onManage }: {
  itemID: string; visible: boolean; onManage: () => void;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState<{ permission: WidgetPermissionName; sequence: number }>();
  useEffect(() => {
    if (!visible) { setShown(undefined); return; }
    const permissions = desktopBridge()?.widgetPermissions;
    const offBlocked = permissions?.onBlocked?.(value => {
      if (value.itemID === itemID) setShown(current => ({ permission: value.permission || "clipboard.write", sequence: (current?.sequence || 0) + 1 }));
    });
    const offUpdated = permissions?.onUpdated(value => {
      if (value.itemID === itemID && value.decision === "granted") setShown(current => current?.permission === (value.permission || "clipboard.write") ? undefined : current);
    });
    return () => { offBlocked?.(); offUpdated?.(); };
  }, [visible, itemID]);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setShown(undefined), 5000);
    return () => window.clearTimeout(timer);
  }, [shown]);
  if (!shown || !visible) return null;
  return <section data-widget-permission-hint data-widget-clipboard-hint={shown.permission === "clipboard.write" || undefined} className="widget-error-panel border-b bg-muted/40 text-muted-foreground">
    <div className="widget-error-header">
      <LockKeyhole aria-hidden className="size-3.5 shrink-0" />
      <span role="status" className="min-w-0 flex-1 truncate text-xs">{t(shown.permission === "notifications.show" ? "studio.permissions.notificationsRequired" : "studio.permissions.copyRequired")}</span>
      <Button data-widget-clipboard-manage variant="ghost" size="sm" className="pudding-round-action h-6 px-2 text-xs" onClick={() => { setShown(undefined); onManage(); }}>
        {t("studio.permissions.manage")}
      </Button>
      <ShellActionButton data-widget-clipboard-hint-dismiss size="icon-xs" aria-label={t("common.close")} onClick={() => setShown(undefined)}><X /></ShellActionButton>
    </div>
  </section>;
}
