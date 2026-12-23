import {useEffect, useRef, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Download, FolderClosed, RefreshCw, Trash2, X} from "@/components/icons";
import {cancelBrowserDownload, clearBrowserDownloads, listBrowserDownloads, removeBrowserDownload, revealBrowserDownload} from "@/api/browserDownloads";
import {queryKeys} from "@/api/queryKeys";
import {desktopBridge, type BrowserDownload} from "@/lib/desktopBridge";
import {formatBytes} from "@/lib/fileSize";
import {cn} from "@/lib/utils";
import {useI18n} from "@/i18n";
import {ShellActionButton} from "@/components/ShellActionButton";
import {Button} from "@/components/ui/button";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";
import {Spinner} from "@/components/Spinner";

const progressRingCircumference = 2 * Math.PI * 10;

export function BrowserDownloads({active}:{active:boolean}) {
  const {t}=useI18n();
  const client=useQueryClient();
  const bridge=desktopBridge()?.browserDownloads;
  const [open,setOpen]=useState(false);
  const [hasUnseen,setHasUnseen]=useState(false);
  const openRef=useRef(open);
  openRef.current=open;
  useEffect(()=>{if(!active) setOpen(false);},[active]);
  useEffect(()=>{if(open) setHasUnseen(false);},[open]);
  useEffect(()=>{
    if(!bridge || !active) return;
    return bridge.onChanged(()=>{
      void client.invalidateQueries({queryKey:queryKeys.browserDownloads()});
      if(!openRef.current) setHasUnseen(true);
    });
  },[active,bridge,client]);
  const downloads=useQuery({
    enabled:active && Boolean(bridge),
    queryKey:queryKeys.browserDownloads(),
    queryFn:()=>listBrowserDownloads(),
    refetchInterval:(query)=>((query.state.data?.downloads || []).some(record=>record.state==='progressing') ? 1500 : false),
  });
  if(!bridge) return null;
  const records=downloads.data?.downloads || [];
  const activeRecords=records.filter(record=>record.state==='progressing');
  const isDownloading=activeRecords.length>0;
  const totalBytes=activeRecords.reduce((sum,item)=>sum+(item.totalBytes>0?item.totalBytes:0),0);
  const receivedBytes=activeRecords.reduce((sum,item)=>sum+(item.totalBytes>0?Math.min(item.receivedBytes,item.totalBytes):0),0);
  const progress=totalBytes>0?Math.min(1,receivedBytes/totalBytes):null;
  const showBadge=!isDownloading && hasUnseen && records.length>0;
  return <Popover open={active && open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <ShellActionButton
        aria-label={isDownloading ? `${t("browser.downloadsTitle")} (${activeRecords.length})` : t("browser.downloadsTitle")}
        data-download-indicator={isDownloading ? "progressing" : showBadge ? "unseen" : "idle"}
        disabled={!active}
        size="icon-sm"
        className={cn(
          "relative h-7 w-7 shrink-0 rounded-md transition-colors",
          isDownloading ? "text-primary hover:text-primary" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {isDownloading ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className={cn("pointer-events-none absolute inset-0 m-auto size-6 -rotate-90", progress===null && "animate-spin")}
          >
            <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" className="opacity-20" />
            <circle
              cx="12"
              cy="12"
              r="10"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={progressRingCircumference}
              strokeDashoffset={progress===null ? progressRingCircumference*0.7 : progressRingCircumference*(1-progress)}
            />
          </svg>
        ) : null}
        <Download className="size-3.5" />
        {showBadge ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-emerald-500 ring-2 ring-background"
          />
        ) : null}
      </ShellActionButton>
    </PopoverTrigger>
    <PopoverContent align="end" className="w-80 max-w-[var(--radix-popover-content-available-width)] p-0" aria-label={t("browser.downloadsTitle")}>
      <BrowserDownloadList />
    </PopoverContent>
  </Popover>;
}

export function BrowserDownloadList() {
  const {t,locale}=useI18n();
  const client=useQueryClient();
  const [limit,setLimit]=useState(20);
  const [actionError,setActionError]=useState<string | null>(null);
  const downloads=useQuery({queryKey:queryKeys.browserDownloads(),queryFn:()=>listBrowserDownloads(),refetchInterval:2000});
  const bridge=desktopBridge()?.browserDownloads;
  useEffect(()=>bridge?.onChanged(()=>{
    void client.invalidateQueries({queryKey:queryKeys.browserDownloads()});
  }),[bridge,client]);
  const refresh=()=>client.invalidateQueries({queryKey:queryKeys.browserDownloads()});
  const action=useMutation({
    mutationFn:({id,type}:{id?:string;type:"cancel" | "reveal" | "remove" | "clear"})=>{
      if(type==='cancel') return cancelBrowserDownload(id!);
      if(type==='reveal') return revealBrowserDownload(id!);
      if(type==='remove') return removeBrowserDownload(id!);
      return clearBrowserDownloads();
    },
    onMutate:()=>setActionError(null),
    onSuccess:refresh,
    onError:(_error,variables)=>{setActionError(variables.type);void refresh();},
  });
  const records=downloads.data?.downloads || [];
  const clearableCount=records.filter(record=>record.state!=='progressing').length;
  return <section className="min-w-0">
    <header className="flex items-center justify-between border-b px-3 py-2">
      <h2 className="text-sm font-medium">{t("browser.downloadsTitle")}</h2>
      <div className="flex items-center gap-0.5">
        {clearableCount>0 ? (
          <Button variant="ghost" size="icon-sm" data-download-action="clear" aria-label={t("browser.downloadsClear")} title={t("browser.downloadsClear")} onClick={()=>action.mutate({type:'clear'})} disabled={action.isPending}>
            <Trash2 className="size-3.5" />
          </Button>
        ) : null}
        <Button variant="ghost" size="icon-sm" aria-label={t("browser.downloadsRefresh")} onClick={()=>void downloads.refetch()} disabled={downloads.isFetching}>
          {downloads.isFetching?<Spinner />:<RefreshCw className="size-3.5" />}
        </Button>
      </div>
    </header>
    {downloads.data?.historyError && <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">{t(`browser.downloadsHistory_${downloads.data.historyError.operation}`)}</p>}
    {actionError && <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">{t(`browser.downloadsAction_${actionError}`)}</p>}
    <div className="max-h-[min(28rem,60vh)] overflow-y-auto overscroll-contain">
      {downloads.isPending?<div className="flex justify-center p-6"><Spinner /></div>:
        downloads.isError?<p role="alert" className="p-4 text-sm text-destructive">{t("browser.downloadsLoadFailed")}</p>:
        !records.length?<p className="px-3 py-3 text-xs text-muted-foreground">{t("browser.downloadsEmpty")}</p>:
        <ul className="divide-y">{records.slice(0,limit).map(record=>{
          const running=record.state==='progressing';
          const canReveal=record.state==='completed' && record.fileStatus==='available';
          const error=record.errorCode==='interrupted_on_restart'?t("browser.downloadsRestarted"):
            record.errorCode==='interrupted'?t("browser.downloadsInterrupted"):record.error;
          const showStatus=running || record.state!=='completed' || record.fileStatus!=='available';
          const statusLabel=record.fileStatus==='missing'?t("browser.downloadsMissing"):
            record.fileStatus==='unavailable'?t("browser.downloadsUnavailable"):t(`browser.downloads_${record.state}`);
          const statusDanger=record.state==='failed' || record.fileStatus==='missing' || record.fileStatus==='unavailable';
          const sizeText=`${formatBytes(record.receivedBytes)}${running && record.totalBytes>0?` / ${formatBytes(record.totalBytes)}`:''}`;
          const source=sourceLabel(record);
          const fullTime=new Date(record.startedAt).toLocaleString(locale);
          const shortTime=formatShortTime(record.startedAt,locale);
          return <li key={record.id} data-download-id={record.id} className="group/dl grid min-w-0 gap-1 px-3 py-2 transition-colors hover:bg-interactive-hover/50">
            <div className="flex min-w-0 items-center justify-between gap-2">
              {canReveal ? (
                <button
                  type="button"
                  disabled={action.isPending}
                  title={record.filename}
                  onClick={()=>action.mutate({id:record.id,type:'reveal'})}
                  className="min-w-0 flex-1 truncate text-left text-sm font-medium hover:underline disabled:no-underline"
                >
                  {record.filename}
                </button>
              ) : (
                <div className={cn("min-w-0 flex-1 truncate text-sm font-medium", !running && record.state!=='completed' && "text-muted-foreground")} title={record.filename}>
                  {record.filename}
                </div>
              )}
              <div className="flex shrink-0 items-center gap-0.5">
                {running?<Button variant="ghost" size="icon-sm" data-download-action="cancel" aria-label={`${t("browser.downloadsCancel")} ${record.filename}`} disabled={action.isPending} onClick={()=>action.mutate({id:record.id,type:'cancel'})}><X className="size-4" /></Button>:<>
                  {record.state==='completed'?<Button variant="ghost" size="icon-sm" className="text-muted-foreground/75 group-hover/dl:text-foreground" data-download-action="reveal" aria-label={`${t("browser.downloadsReveal")} ${record.filename}`} title={t("browser.downloadsReveal")} disabled={action.isPending || record.fileStatus!=='available'} onClick={()=>action.mutate({id:record.id,type:'reveal'})}><FolderClosed className="size-3.5" /></Button>:null}
                  <Button variant="ghost" size="icon-sm" className="text-muted-foreground/75 group-hover/dl:text-muted-foreground hover:text-foreground" data-download-action="remove" aria-label={`${t("browser.downloadsRemove")} ${record.filename}`} title={t("browser.downloadsRemove")} disabled={action.isPending} onClick={()=>action.mutate({id:record.id,type:'remove'})}><X className="size-3.5" /></Button>
                </>}
              </div>
            </div>
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {showStatus ? <span className={cn("shrink-0", statusDanger && "text-destructive")}>{statusLabel}</span> : null}
              {showStatus ? <span aria-hidden="true" className="shrink-0 opacity-50">·</span> : null}
              <span className="shrink-0 tabular-nums">{sizeText}</span>
              <span aria-hidden="true" className="shrink-0 opacity-50">·</span>
              <span className="min-w-0 flex-1 truncate" title={record.sourceTitle || record.url}>{source}</span>
              <time className="shrink-0 tabular-nums text-muted-foreground/80" dateTime={record.startedAt} title={fullTime}>{shortTime}</time>
            </div>
            {running && <progress className="h-1 w-full accent-foreground" aria-label={record.filename} value={record.totalBytes>0?Math.min(record.receivedBytes,record.totalBytes):undefined} max={record.totalBytes>0?record.totalBytes:1} />}
            {error && <p className="break-words text-xs text-destructive">{error}</p>}
          </li>;
        })}</ul>}
      {records.length>limit && <Button variant="ghost" className="w-full text-xs" onClick={()=>setLimit(count=>count+20)}>{t("browser.downloadsMore")}</Button>}
    </div>
  </section>;
}
function sourceLabel(record:BrowserDownload) {
  if(record.sourceTitle) return record.sourceTitle;
  try {return new URL(record.url).host || new URL(record.url).origin;} catch {return record.filename;}
}
function formatShortTime(iso:string, locale:string) {
  const date=new Date(iso);
  if(Number.isNaN(date.getTime())) return "";
  const now=new Date();
  const sameDay=date.getFullYear()===now.getFullYear() && date.getMonth()===now.getMonth() && date.getDate()===now.getDate();
  if(sameDay) return date.toLocaleTimeString(locale,{hour:"2-digit",minute:"2-digit"});
  return date.toLocaleDateString(locale,{month:"numeric",day:"numeric"});
}
