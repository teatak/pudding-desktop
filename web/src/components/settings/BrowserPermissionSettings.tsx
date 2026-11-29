import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listBrowserPermissions, revokeBrowserPermission } from "@/api/browserPermissions";
import { queryKeys } from "@/api/queryKeys";
import { desktopBridge, type BrowserPermission } from "@/lib/desktopBridge";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ConfirmationDialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";

function groupByPage(records: BrowserPermission[]) {
  const pages = new Map<string, BrowserPermission[]>();
  for (const record of records) {
    const key = JSON.stringify([record.sessionID, record.tabID, record.windowID]);
    const page = pages.get(key);
    if (page) page.push(record);
    else pages.set(key, [record]);
  }
  return pages;
}

export function BrowserPermissionSettings() {
  const { t } = useI18n();
  const bridge = desktopBridge()?.browserPermissions;
  const client = useQueryClient();
  const [selected, setSelected] = useState<BrowserPermission | null>(null);
  const permissions = useQuery({
    queryKey: queryKeys.browserPermissions(), queryFn: listBrowserPermissions, enabled: Boolean(bridge),
  });
  useEffect(() => bridge?.onChanged(() => {
    void client.invalidateQueries({ queryKey: queryKeys.browserPermissions() });
  }), [bridge, client]);
  const revoke = useMutation({
    mutationFn: revokeBrowserPermission,
    onSuccess: () => {
      setSelected(null);
      return client.invalidateQueries({ queryKey: queryKeys.browserPermissions() });
    },
  });
  if (!bridge) return <p className="text-sm text-muted-foreground">{t("browser.permissionsDesktopOnly")}</p>;
  if (permissions.isPending) return <Spinner />;
  if (permissions.isError) return <div role="alert" className="flex items-center gap-3 text-sm">
    {t("browser.permissionsLoadFailed")}
    <Button variant="outline" size="sm" onClick={() => void permissions.refetch()}>{t("browser.permissionsRetry")}</Button>
  </div>;
  if (!permissions.data.length && !selected) return <p className="text-sm text-muted-foreground">{t("browser.permissionsEmpty")}</p>;
  return <>
    <ul className="divide-y rounded-lg border bg-card">
      {Array.from(groupByPage(permissions.data), ([key, records]) => {
        const page = records[0];
        return <li key={key} className="flex items-start justify-between gap-3 px-4 py-3">
          <div className="grid min-w-0 gap-1 text-sm">
            <bdi className="break-all font-medium">{page.topOrigin}</bdi>
            {records.map(record => <div key={record.id} data-permission-id={record.id} className="text-xs leading-5 text-muted-foreground">
              {t(`browser.permission_${record.permission}`)} · {t(`browser.permissions_${record.decision}`)}
              {record.origin !== page.topOrigin && <> · {t("browser.siteInfoEmbedded")} <bdi className="break-all">{record.origin}</bdi></>}
            </div>)}
          </div>
          <Button size="sm" variant="outline" onClick={() => { revoke.reset(); setSelected(page); }}>{t("browser.resetPagePermissions")}</Button>
        </li>;
      })}
    </ul>
    <AlertDialog open={Boolean(selected)} onOpenChange={open => { if (!open && !revoke.isPending) setSelected(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("browser.resetPagePermissions")}</AlertDialogTitle>
          <AlertDialogDescription>
            <bdi className="block break-all font-medium text-foreground">{selected?.topOrigin}</bdi>
            {t("browser.permissionsScope")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {revoke.isError && <p role="alert" className="text-sm text-destructive">{t("browser.permissionsResetFailed")}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={revoke.isPending}>{t("common.cancel")}</AlertDialogCancel>
          <Button variant="destructive" disabled={revoke.isPending} onClick={() => { if (selected) revoke.mutate(selected.id); }}>{t("browser.permissionsReset")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
