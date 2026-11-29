import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clearBrowserSiteData, listBrowserSites } from "@/api/browserSiteData";
import { queryKeys } from "@/api/queryKeys";
import { desktopBridge } from "@/lib/desktopBridge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/Spinner";
import { BrowserSiteDataClearDialog } from "@/browser/BrowserSiteDataClearDialog";
import { RefreshCw } from "@/components/icons";
import { SettingsSection } from "./shared";
import { useI18n } from "@/i18n";

export function BrowserSiteDataSettings() {
  const { t } = useI18n();
  const client = useQueryClient();
  const available = Boolean(desktopBridge()?.browserSiteData);
  const sites = useQuery({queryKey: queryKeys.browserSiteData(), queryFn: listBrowserSites, enabled: available});
  const [url, setURL] = useState("");
  const [manual, setManual] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [cleared, setCleared] = useState("");
  const clear = useMutation({mutationFn: clearBrowserSiteData, onSuccess: ({origin}) => {
    setSelected(null);
    setManual(false);
    setURL("");
    setCleared(origin);
    void client.invalidateQueries({queryKey: queryKeys.browserSiteData()});
  }});
  const select = (value: string) => {
    setCleared("");
    clear.reset();
    try {
      const parsed = new URL(value);
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error("invalid URL");
      setSelected(parsed.origin);
      setInvalid(false);
    } catch { setInvalid(true); }
  };
  if (!available) return <SettingsSection title={t("browser.siteDataTitle")}><p className="text-sm text-muted-foreground">{t("browser.siteDataDesktopOnly")}</p></SettingsSection>;
  return <SettingsSection title={t("browser.siteDataOpenSites")} action={
    <div className="flex shrink-0 items-center gap-1">
      <Button size="icon-sm" variant="ghost" data-site-data-action="refresh" aria-label={t("browser.siteDataRefresh")} title={t("browser.siteDataRefresh")} disabled={sites.isFetching || clear.isPending} onClick={() => void sites.refetch()}><RefreshCw /></Button>
      <Button size="sm" variant="outline" data-site-data-action="manual" aria-expanded={manual} onClick={() => {setManual(!manual); setInvalid(false); setCleared("");}}>{t("browser.clearByURL")}</Button>
    </div>
  }>
    {manual && <form className="grid gap-2" onSubmit={event => {event.preventDefault(); select(url);}}>
      <p className="text-xs leading-5 text-muted-foreground">{t("browser.siteDataScope")}</p>
      <div className="flex flex-wrap gap-2">
        <Input autoFocus className="min-w-0 flex-1" type="text" inputMode="url" dir="ltr" aria-label={t("browser.siteDataURL")} aria-invalid={invalid} placeholder="https://example.com" value={url} onChange={event => {setURL(event.target.value); setInvalid(false);}} disabled={clear.isPending} />
        <Button type="submit" variant="outline" disabled={!url.trim() || clear.isPending}>{t("browser.siteDataClear")}</Button>
      </div>
      {invalid && <p role="alert" className="text-sm text-destructive">{t("browser.siteDataInvalid")}</p>}
    </form>}
    {sites.isPending ? <Spinner /> : sites.isError ? <p role="alert" className="text-sm text-destructive">{t("browser.siteDataLoadFailed")}</p> : !sites.data.length ? <p className="text-sm text-muted-foreground">{t("browser.siteDataEmpty")}</p> :
      <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border bg-card">
        {sites.data.map(origin => <li key={origin} data-site-origin={origin} className="flex items-center justify-between gap-3 px-4 py-3">
          <bdi className="min-w-0 break-all text-sm">{origin}</bdi>
          <Button size="sm" variant="outline" disabled={clear.isPending} onClick={() => select(origin)}>{t("browser.siteDataClear")}</Button>
        </li>)}
      </ul>}
    {cleared && <p role="status" className="break-words text-sm">{t("browser.siteDataCleared", {origin: cleared})}</p>}
    <BrowserSiteDataClearDialog origin={selected} pending={clear.isPending} failed={clear.isError}
      onClose={() => setSelected(null)} onConfirm={() => {if (selected) clear.mutate(selected);}} />
  </SettingsSection>;
}
