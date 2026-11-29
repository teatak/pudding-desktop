import { useEffect, useId } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { SectionDialogContent } from "@/components/SectionDialog";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { desktopBridge, type WidgetPermissionName } from "@/lib/desktopBridge";
import { useI18n } from "@/i18n";

export function WidgetPermissionsDialog({ itemID, name, onClose }: { itemID: string; name: string; onClose: () => void }) {
  const { t } = useI18n();
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <SectionDialogContent data-widget-permissions className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t("studio.permissions.title")}</DialogTitle>
        <DialogDescription className="truncate">{name}</DialogDescription>
      </DialogHeader>
      <PermissionRow itemID={itemID} permission="clipboard.write" />
      {desktopBridge()?.widgetNotifications ? <PermissionRow itemID={itemID} permission="notifications.show" /> : null}
    </SectionDialogContent>
  </Dialog>;
}

function PermissionRow({ itemID, permission }: { itemID: string; permission: WidgetPermissionName }) {
  const { t } = useI18n();
  const id = useId();
  const notifications = permission === "notifications.show";
  const client = useQueryClient();
  const bridge = desktopBridge()?.widgetPermissions;
  const queryKey = ["widget-permissions", itemID, permission];
  const query = useQuery({ queryKey, queryFn: () => {
    if (!bridge) throw new Error(t("studio.permissions.unavailable"));
    return bridge.get(itemID, permission);
  }, retry: false, staleTime: 0 });
  useEffect(() => bridge?.onUpdated(value => {
    if (value.itemID === itemID && (value.permission || "clipboard.write") === permission) client.setQueryData(["widget-permissions", itemID, permission], value.decision);
  }), [bridge, client, itemID, permission]);
  const update = useMutation({
    mutationFn: (allowed: boolean) => {
      if (!bridge) throw new Error(t("studio.permissions.unavailable"));
      return bridge.set(itemID, allowed ? "granted" : "denied", permission);
    },
    onSuccess: decision => client.setQueryData(queryKey, decision),
  });
  return <>
      <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
        <div className="min-w-0">
          <p id={`${id}-label`} className="text-sm font-medium">{t(notifications ? "studio.permissions.notifications" : "studio.permissions.clipboard")}</p>
          <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">{t(notifications ? "studio.permissions.notificationsHint" : "studio.permissions.hint")}</p>
        </div>
        {query.isPending ? <Spinner className="size-4" /> : <Switch data-widget-clipboard-permission={!notifications || undefined} data-widget-notifications-permission={notifications || undefined}
          aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`}
          checked={query.data === "granted"} disabled={!query.data || update.isPending}
          onCheckedChange={value => update.mutate(value)} />}
      </div>
      {query.error || update.error ? <div role="alert" className="max-h-24 overflow-auto text-sm text-destructive">
        {t("studio.permissions.failed")}
        {query.error ? <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>{t("common.retry")}</Button> : null}
      </div> : null}
  </>;
}
