import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import { APIError, listSessions } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { sheetBody, type StudioItemRevision } from "@/contracts/studio";
import { useI18n } from "@/i18n";
import { AppTooltip } from "@/components/AppTooltip";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Spinner } from "@/components/Spinner";
import { DiffPanel } from "@/components/diff/DiffViewer";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverDescription, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listItemRevisions, readSheetRevision, studioKeys } from "./client";
import { readPageRevision } from "@/studio/page/client";
import { restoreNativeVersion } from "./nativeHistory";
import { toCSV } from "./sheetModel";

export function NativeHistoryPopover({ token, id, kind, revisionID, disabled, visible, onUndoAI }: {
  token: string;
  id: string;
  kind: "page" | "note" | "sheet";
  revisionID?: string;
  disabled: boolean;
  visible: boolean;
  onUndoAI?: (revision: string) => Promise<void>;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { if (!visible) setOpen(false); }, [visible]);
  const version = chosen ?? revisionID;
  const versions = useQuery({
    queryKey: studioKeys.revisions(id),
    queryFn: () => listItemRevisions(token, id),
    enabled: open && visible,
  });
  const read = kind === "sheet" ? readSheetRevision : readPageRevision;
  const selected = useQuery<{ revision: StudioItemRevision }>({
    queryKey: [...studioKeys.revisions(id), version],
    queryFn: () => read(token, id, version!),
    enabled: open && visible && !!version,
  });
  const parentID = selected.data?.revision.parentRevision;
  const parent = useQuery<{ revision: StudioItemRevision }>({
    queryKey: [...studioKeys.revisions(id), parentID],
    queryFn: () => read(token, id, parentID!),
    enabled: open && visible && !!parentID,
  });
  const sessions = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
    enabled: open && visible,
  });
  const restore = async (target: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await restoreNativeVersion(token, id, kind, target, client);
      setOpen(false);
    } catch (error) {
      setError(error instanceof APIError && error.status === 409
        ? "editor.restoreChanged" : (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const loading = versions.isLoading || selected.isLoading || parent.isLoading;
  const readError = versions.error ?? selected.error ?? parent.error;
  const diffText = (body?: string) => kind === "sheet" && body
    ? toCSV(sheetBody.parse(JSON.parse(body))) : body ?? "";
  const blocked = disabled || busy || loading || !!readError || !selected.data;

  return (
    <Popover open={open && visible} onOpenChange={(value) => {
      if (busy) return;
      if (value) { setChosen(revisionID); setError(undefined); }
      setOpen(value);
    }}>
      <AppTooltip content={t("editor.history")}>
        <PopoverTrigger asChild>
          <ShellActionButton data-native-history-trigger size="icon-sm" aria-label={t("editor.history")} disabled={!revisionID} className="text-muted-foreground hover:text-foreground">
            <History className="size-4" />
          </ShellActionButton>
        </PopoverTrigger>
      </AppTooltip>
      <PopoverContent data-native-history={id} align="end" aria-label={t("editor.history")} className="w-[34rem] max-w-[calc(100vw-2rem)] max-h-[min(32rem,var(--radix-popover-content-available-height))] gap-3 overflow-hidden p-3" onInteractOutside={(event) => { if (busy) event.preventDefault(); }} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}>
        <PopoverHeader>
          <PopoverTitle>{t("editor.history")}</PopoverTitle>
          <PopoverDescription className="text-xs">{t("editor.historyHint")}</PopoverDescription>
        </PopoverHeader>
        <Select value={version} onValueChange={(value) => { setChosen(value); setError(undefined); }} disabled={busy}>
          <SelectTrigger data-native-history-version aria-label={t("editor.history")} className="h-8 w-full shrink-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {versions.data?.revisions.map((revision, index, all) => (
              <SelectItem data-native-version={revision.hash} key={revision.hash} value={revision.hash}>
                {t("editor.versionNumber", { number: all.length - index })} · {new Date(revision.createdAt).toLocaleString(locale)} · {revision.author?.kind === "session"
                  ? sessions.data?.sessions.find((s) => s.id === revision.author?.sessionID)?.title || t("editor.session")
                  : t("editor.you")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {error && <p role="alert" className="text-xs text-destructive">{t(error)}</p>}
        {readError ? <p role="alert" className="text-xs text-destructive">{readError.message}</p>
          : loading ? <div className="flex justify-center p-6"><Spinner /></div>
          : selected.data && <div data-native-history-diff className="h-72 min-h-0 overflow-hidden rounded-lg border">
              <DiffPanel path={kind === "sheet" ? "history.csv" : "history.md"} oldValue={diffText(parent.data?.revision.body)} newValue={diffText(selected.data.revision.body)} />
            </div>}
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {onUndoAI && selected.data?.revision.author?.kind === "session" && parentID && <Button data-native-undo-ai size="sm" variant="outline" disabled={blocked} onClick={() => {
            setBusy(true); setError(undefined);
            void onUndoAI(version!).then(() => setOpen(false)).catch(error => setError((error as Error).message)).finally(() => setBusy(false));
          }}>{t("editor.undoAIEdit")}</Button>}
          <Button data-native-restore-previous size="sm" variant="outline" disabled={blocked || !parentID} onClick={() => void restore(parentID!)}>{t("editor.restorePrevious")}</Button>
          <Button data-native-restore size="sm" disabled={blocked} onClick={() => void restore(version!)}>{busy && <Spinner />}{t("editor.restore")}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
