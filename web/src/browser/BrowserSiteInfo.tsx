import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/Spinner";
import { desktopBridge, type BrowserSiteAction } from "@/lib/desktopBridge";
import { toast } from "@/lib/notifications";
import { queryKeys } from "@/api/queryKeys";
import { getBrowserSiteInfo, clearCurrentBrowserSite, revokeCurrentBrowserPermission } from "@/api/browserSiteInfo";
import { electronBrowserBridge } from "@/browser/electronBridge";
import { BrowserSiteDataClearDialog } from "@/browser/BrowserSiteDataClearDialog";
import { browserConnectionError } from "@/browser/browserConnectionError";
import { useI18n } from "@/i18n";

export function BrowserSiteInfo({sessionID, tabID, url, active}: {sessionID: string; tabID: string; url: string; active: boolean}) {
  const {t, locale} = useI18n();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<BrowserSiteAction | null>(null);
  const available = Boolean(desktopBridge()?.browserSiteInfo);
  const key = queryKeys.browserSiteInfo(sessionID, tabID);
  const info = useQuery({queryKey: key, queryFn: () => getBrowserSiteInfo({sessionID, tabID}), enabled: available && open && active, staleTime: 0});
  const clear = useMutation({mutationFn: clearCurrentBrowserSite, onSuccess: ({origin}) => {
    setConfirmation(null);setOpen(false);
    toast.success(t("browser.siteDataCleared", {origin}));
    void client.invalidateQueries({queryKey: queryKeys.browserSiteData()});
  }});
  const revoke = useMutation({mutationFn: revokeCurrentBrowserPermission, onSuccess: () => {
    void client.invalidateQueries({queryKey: key});
    void client.invalidateQueries({queryKey: queryKeys.browserPermissions()});
  }, onError: () => toast.error(t("browser.siteInfoResetFailed"))});
  useEffect(() => {if (!active) {setOpen(false);setConfirmation(null);}}, [active]);
  useEffect(() => {
    const changed = () => {void client.invalidateQueries({queryKey: queryKeys.browserSiteInfo(sessionID, tabID)});};
    const stopPermission = desktopBridge()?.browserPermissions?.onChanged(changed);
    const stopPage = electronBrowserBridge()?.onUpdated?.(snapshot => {
      if (snapshot.sessionID !== sessionID || snapshot.tabID !== tabID) return;
      if (snapshot.loading || snapshot.status === "lost" || snapshot.url !== url) {setOpen(false);setConfirmation(null);}
      changed();
    });
    return () => {stopPermission?.();stopPage?.();};
  }, [client, sessionID, tabID, url]);
  if (!available) return null;
  const data = info.isFetching || info.isError ? undefined : info.data;
  const error = browserConnectionError(data?.errorCode);
  const pending = clear.isPending || revoke.isPending;
  return <>
    <Popover open={open && active} onOpenChange={value => {setOpen(value);if(value) void info.refetch();}}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" className="pointer-events-auto size-6 shrink-0 rounded-full text-muted-foreground" aria-label={t("browser.siteInfoTitle")} data-browser-site-info-trigger><Info className="size-3.5" /></Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 max-w-[var(--radix-popover-content-available-width)] max-h-[70vh] overflow-y-auto" aria-label={t("browser.siteInfoTitle")}>
        <div className="grid w-full min-w-0 gap-2 text-xs" data-browser-site-info>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 font-medium">{t("browser.siteInfoTitle")}</div>
            {data?.origin && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="pudding-round-action shrink-0"
                disabled={pending || !data.canClear}
                data-site-info-action="clear"
                onClick={() => {
                  clear.reset();
                  setConfirmation({sessionID, tabID, pageID: data.pageID, origin: data.origin});
                  setOpen(false);
                }}
              >
                {t("browser.siteDataClear")}
              </Button>
            )}
          </div>
          {info.isPending || info.isFetching ? <Spinner /> : info.isError ? <div role="alert">
            <p>{t("browser.siteInfoLoadFailed")}</p><Button variant="outline" size="sm" onClick={() => void info.refetch()}>{t("browser.siteDataRefresh")}</Button>
          </div> : data && <>
            {data.connection !== "https" && <div data-site-connection={data.connection} className="grid gap-1">
              <p className="font-medium">{t(data.connection === "error" ? error.titleKey : `browser.siteConnection_${data.connection}`)}</p>
              {(data.connection === "http" || data.connection === "warning" || data.connection === "error") && (
                <p className="text-muted-foreground">{t(data.connection === "error" ? error.descriptionKey : `browser.siteConnectionHint_${data.connection}`)}</p>
              )}
              {data.errorCode && <p className="break-all font-mono">{data.errorCode}</p>}
            </div>}
            {data.connection === "https" && (data.certificate ? (
              <dl
                className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-3 gap-y-1 leading-4 [overflow-wrap:anywhere] [&>dt]:text-muted-foreground"
                data-site-certificate
              >
                <dt>{t("browser.siteInfoProtocol")}</dt>
                <dd>{data.certificate.protocol}</dd>
                <dt>{t("browser.siteInfoIssuer")}</dt>
                <dd title={data.certificate.issuer}>
                  {data.certificate.issuerOrganization || data.certificate.issuer}
                </dd>
                <dt>{t("browser.siteInfoSubject")}</dt>
                <dd>{data.certificate.subject}</dd>
                <dt>{t("browser.siteInfoValidUntil")}</dt>
                <dd className="tabular-nums">
                  {new Date(data.certificate.validTo * 1000).toLocaleDateString(locale)}
                </dd>
              </dl>
            ) : <p className="text-muted-foreground">{t("browser.siteInfoCertificateUnavailable")}</p>)}
            {data.origin && data.permissions.length > 0 && <div className="grid gap-2 border-t pt-2">
              <p className="font-medium">{t("browser.permissionsTitle")}</p>
              <p className="text-muted-foreground">{t("browser.siteInfoResetHint")}</p>
              <ul className="grid gap-2">{data.permissions.map(permission => <li key={permission.id} data-permission-id={permission.id} className="flex items-center justify-between gap-2">
                <div className="min-w-0"><p>{t(`browser.permission_${permission.permission}`)} · {t(`browser.permissions_${permission.decision}`)}</p>
                  {permission.origin !== data.origin && <p className="break-all text-muted-foreground">{t("browser.siteInfoEmbedded")} <bdi>{permission.origin}</bdi></p>}
                </div>
                <Button type="button" variant="outline" size="sm" disabled={pending || !data.canClear} onClick={() => revoke.mutate({sessionID, tabID, pageID: data.pageID, origin: data.origin, permissionID: permission.id})}>{t("browser.permissionsReset")}</Button>
              </li>)}</ul>
            </div>}
          </>}
        </div>
      </PopoverContent>
    </Popover>
    <BrowserSiteDataClearDialog origin={confirmation?.origin ?? null} pending={clear.isPending} failed={clear.isError} onClose={() => setConfirmation(null)} onConfirm={() => {if (confirmation) clear.mutate(confirmation);}} />
  </>;
}
