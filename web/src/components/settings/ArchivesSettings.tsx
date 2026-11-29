import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import { Archive, RotateCcw, Search, Trash2 } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import type { StudioItem } from "@/contracts/studio";
import { useI18n } from "@/i18n";
import { deleteStudioItem, invalidateStudioItems, listArchivedStudioItems, restoreStudioItem, studioKeys } from "@/studio/client";
import { ArchivedSessionsSettings } from "./ArchivedSessionsSettings";
import { SETTINGS_CARD_CLASS, SETTINGS_CONTENT_CLASS } from "./shared";
import { cn } from "@/lib/utils";

export function ArchivesSettings({ token }: { token: string }) {
  const { t } = useI18n();
  return <Tabs defaultValue="sessions" className="mx-auto w-full max-w-4xl gap-5">
    <TabsList>
      <TabsTrigger value="sessions">{t("rail.sessions")}</TabsTrigger>
      <TabsTrigger value="studio" data-studio-archives-tab>{t("studio.title")}</TabsTrigger>
    </TabsList>
    <TabsContent value="sessions"><ArchivedSessionsSettings token={token} /></TabsContent>
    <TabsContent value="studio"><ArchivedStudioSettings token={token} /></TabsContent>
  </Tabs>;
}

function ArchivedStudioSettings({ token }: { token: string }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<StudioItem[]>();
  const archives = useQuery({ queryKey: studioKeys.archived, queryFn: () => listArchivedStudioItems(token) });
  const items = archives.data?.items ?? [];
  const filtered = items.filter((item) => item.name.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale)));
  const restore = useMutation({
    mutationFn: (item: StudioItem) => restoreStudioItem(token, item.id, item.revision),
    onSuccess: () => invalidateStudioItems(client),
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: async (targets: StudioItem[]) => {
      let failed = false;
      for (const item of targets) {
        try { await deleteStudioItem(token, item.id, item.revision); }
        catch { failed = true; }
      }
      if (failed) throw new Error(t("studio.deleteFailed"));
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => {
      setDeleting(undefined);
      return invalidateStudioItems(client);
    },
  });
  const busy = restore.isPending || remove.isPending;
  return <div className={cn(SETTINGS_CONTENT_CLASS, "gap-4")} data-studio-archives>
    <p className="text-sm text-muted-foreground">{t("studio.archivesHint")}</p>
    <div className="flex items-center gap-2">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder={t("studio.archivesSearch")} value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <Button variant="destructive" disabled={!items.length || busy} onClick={() => setDeleting(items)}>
        <Trash2 />{t("studio.archivesClear")}
      </Button>
    </div>
    {archives.isError ? <p role="alert" className="text-sm text-destructive">{archives.error.message}</p> : null}
    {archives.isPending ? <div className="grid place-items-center py-12"><Spinner /></div> : null}
    {archives.isSuccess && !filtered.length ? <div className={cn(SETTINGS_CARD_CLASS, "grid justify-items-center gap-2 px-4 py-12 text-sm text-muted-foreground")}>
      <Archive /><span>{t(query.trim() ? "rail.searchEmpty" : "studio.archivesEmpty")}</span>
    </div> : null}
    {filtered.length ? <div className={cn(SETTINGS_CARD_CLASS, "divide-y divide-border/50")}>
      {filtered.map((item) => <div key={item.id} data-studio-archived-item={item.id} className="flex items-center gap-3 px-4 py-3">
        <StudioItemIcon kind={item.kind} icon={item.icon} iconColor={item.iconColor} size="md" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{item.name}</div>
          <div className="mt-1 text-xs text-muted-foreground">{t("studio.archivedOn", { date: new Date(item.archivedAt!).toLocaleDateString(locale) })}</div>
        </div>
        <span className="flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={t("studio.restore")} data-studio-restore onClick={() => restore.mutate(item)}>
                {restore.isPending && restore.variables.id === item.id ? <Spinner /> : <RotateCcw />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t("studio.restore")}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={t("studio.delete")} data-studio-purge onClick={() => setDeleting([item])}>
                <Trash2 />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t("studio.delete")}</TooltipContent>
          </Tooltip>
        </span>
      </div>)}
    </div> : null}
    <AlertDialog open={!!deleting} onOpenChange={(open) => !open && !remove.isPending && setDeleting(undefined)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("studio.deleteTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{deleting?.length === 1 ? t("studio.deleteConfirm", { name: deleting[0].name }) : t("studio.archivesClearConfirm", { count: deleting?.length ?? 0 })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={remove.isPending} data-studio-purge-confirm onClick={(event) => {
            event.preventDefault(); if (deleting) remove.mutate(deleting);
          }}>{remove.isPending ? <Spinner /> : null}{t("studio.delete")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
