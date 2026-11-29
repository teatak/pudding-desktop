import {useEffect, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Download, FolderOpen, RefreshCw, X} from "@/components/icons";
import {cancelBrowserDownload, listBrowserDownloads, revealBrowserDownload} from "@/api/browserDownloads";
import {queryKeys} from "@/api/queryKeys";
import {desktopBridge, type BrowserDownload} from "@/lib/desktopBridge";
import {formatBytes} from "@/lib/fileSize";
import {useI18n} from "@/i18n";
import {ShellActionButton} from "@/components/ShellActionButton";
import {Button} from "@/components/ui/button";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";
import {Spinner} from "@/components/Spinner";

export function BrowserDownloads({sessionID, active}:{sessionID:string; active:boolean}) {
  const {t}=useI18n();
  const [open,setOpen]=useState(false);
  useEffect(()=>{setOpen(false);},[active,sessionID]);
  if(!desktopBridge()?.browserDownloads) return null;
  return <Popover open={active && open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <ShellActionButton aria-label={t("browser.downloadsTitle")} disabled={!active} size="icon-sm" className="h-7 w-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground">
        <Download className="size-3.5" />
      </ShellActionButton>
    </PopoverTrigger>
    <PopoverContent align="end" className="w-80 max-w-[var(--radix-popover-content-available-width)] p-0" aria-label={t("browser.downloadsTitle")}>
      <BrowserDownloadList key={sessionID} sessionID={sessionID} />
    </PopoverContent>
  </Popover>;
}

export function BrowserDownloadList({sessionID}:{sessionID:string}) {
  const {t,locale}=useI18n();
  const client=useQueryClient();
  const [limit,setLimit]=useState(20);
  const [actionError,setActionError]=useState<string | null>(null);
  const downloads=useQuery({queryKey:queryKeys.browserDownloads(sessionID),queryFn:()=>listBrowserDownloads(sessionID),refetchInterval:2000});
  const bridge=desktopBridge()?.browserDownloads;
  useEffect(()=>bridge?.onChanged(change=>{
    if(change.sessionID===sessionID) void client.invalidateQueries({queryKey:queryKeys.browserDownloads(sessionID)});
  }),[bridge,client,sessionID]);
  const refresh=()=>client.invalidateQueries({queryKey:queryKeys.browserDownloads(sessionID)});
  const action=useMutation({
    mutationFn:({id,type}:{id:string;type:"cancel" | "reveal"})=>type==='cancel'?cancelBrowserDownload(sessionID,id):revealBrowserDownload(sessionID,id),
    onMutate:()=>setActionError(null),
    onSuccess:refresh,
    onError:(_error,variables)=>{setActionError(variables.type);void refresh();},
  });
  const records=(downloads.data?.downloads || []).filter(record=>record.sessionID===sessionID);
  return <section className="min-w-0">
    <header className="flex items-center justify-between border-b px-3 py-1.5">
      <h2 className="font-medium">{t("browser.downloadsTitle")}</h2>
      <Button variant="ghost" size="icon-sm" aria-label={t("browser.downloadsRefresh")} onClick={()=>void downloads.refetch()} disabled={downloads.isFetching}>
        {downloads.isFetching?<Spinner />:<RefreshCw className="size-4" />}
      </Button>
    </header>
    {downloads.data?.historyError && <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">{t(`browser.downloadsHistory_${downloads.data.historyError.operation}`)}</p>}
    {actionError && <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">{t(`browser.downloadsAction_${actionError}`)}</p>}
    <div className="max-h-[min(28rem,60vh)] overflow-y-auto overscroll-contain">
      {downloads.isPending?<div className="flex justify-center p-6"><Spinner /></div>:
        downloads.isError?<p role="alert" className="p-4 text-sm text-destructive">{t("browser.downloadsLoadFailed")}</p>:
        !records.length?<p className="px-3 py-2.5 text-xs text-muted-foreground">{t("browser.downloadsEmpty")}</p>:
        <ul className="divide-y">{records.slice(0,limit).map(record=>{
          const running=record.state==='progressing';
          const error=record.errorCode==='interrupted_on_restart'?t("browser.downloadsRestarted"):
            record.errorCode==='interrupted'?t("browser.downloadsInterrupted"):record.error;
          const label=record.fileStatus==='missing'?t("browser.downloadsMissing"):
            record.fileStatus==='unavailable'?t("browser.downloadsUnavailable"):t(`browser.downloads_${record.state}`);
          return <li key={record.id} data-download-id={record.id} className="grid min-w-0 gap-1 px-3 py-2">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0 break-words font-medium">{record.filename}</div>
              {running?<Button variant="ghost" size="icon-sm" data-download-action="cancel" aria-label={`${t("browser.downloadsCancel")} ${record.filename}`} disabled={action.isPending} onClick={()=>action.mutate({id:record.id,type:'cancel'})}><X className="size-4" /></Button>:
                record.state==='completed'?<Button variant="ghost" size="icon-sm" data-download-action="reveal" aria-label={`${t("browser.downloadsReveal")} ${record.filename}`} disabled={action.isPending || record.fileStatus!=='available'} onClick={()=>action.mutate({id:record.id,type:'reveal'})}><FolderOpen className="size-4" /></Button>:null}
            </div>
            <div className="truncate text-xs text-muted-foreground" title={sourceLabel(record)}>{t(record.windowID?"browser.downloadsPopup":"browser.downloadsTab")} · {sourceLabel(record)}</div>
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
              <span>{label}</span><span className="tabular-nums">{formatBytes(record.receivedBytes)}{running && record.totalBytes>0?` / ${formatBytes(record.totalBytes)}`:''}</span>
            </div>
            {running && <progress className="h-1.5 w-full accent-foreground" aria-label={record.filename} value={record.totalBytes>0?Math.min(record.receivedBytes,record.totalBytes):undefined} max={record.totalBytes>0?record.totalBytes:1} />}
            {error && <p className="break-words text-xs text-destructive">{error}</p>}
            <time className="text-xs text-muted-foreground" dateTime={record.startedAt}>{new Date(record.startedAt).toLocaleString(locale)}</time>
          </li>;
        })}</ul>}
      {records.length>limit && <Button variant="ghost" className="w-full" onClick={()=>setLimit(count=>count+20)}>{t("browser.downloadsMore")}</Button>}
    </div>
  </section>;
}
function sourceLabel(record:BrowserDownload) {
  if(record.sourceTitle) return record.sourceTitle;
  try {return new URL(record.url).origin;} catch {return record.filename;}
}
