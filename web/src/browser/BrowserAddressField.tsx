import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "@/lib/notifications";
import { clearBrowserHistory, deleteBrowserHistoryEntry } from "@/api/client";
import { CornerDownLeft, History, Trash2 } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ConfirmationDialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { BrowserSuggestionField } from "./BrowserSuggestionField";
import { browserOpenErrorDescription } from "./browserErrors";
import { removeBrowserHistoryFromCache } from "./historyCache";

export function BrowserAddressField({ active = true, sessionID, token, value, onChange, onSubmit, pending = false, leading }: {
  leading?: ReactNode;
  active?: boolean;
  sessionID: string;
  token: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (address: string) => void;
  pending?: boolean;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);
  const addressInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!active) setClearHistoryOpen(false);
  }, [active]);

  const deleteHistoryMutation = useMutation({
    mutationFn: (historyID: string) => deleteBrowserHistoryEntry(token, sessionID, historyID),
    onSuccess: (_data, id) => removeBrowserHistoryFromCache(queryClient, id),
    onError: (error) => {
      toast.error(t("browser.historyDeleteFailed"), { description: browserOpenErrorDescription(null, error) });
    },
  });
  const clearHistoryMutation = useMutation({
    mutationFn: () => clearBrowserHistory(token, sessionID),
    onSuccess: () => {
      setClearHistoryOpen(false);
      return removeBrowserHistoryFromCache(queryClient);
    },
    onError: (error) => {
      toast.error(t("browser.historyClearFailed"), { description: browserOpenErrorDescription(null, error) });
    },
  });
  return (
    <>
      <BrowserSuggestionField active={active && !clearHistoryOpen} pending={pending} inputRef={addressInputRef}
        sessionID={sessionID} token={token} leading={leading} value={value} onChange={onChange} onSubmit={onSubmit}
        aria-label={t("browser.urlPlaceholder")} placeholder={t("browser.urlPlaceholder")} className="pr-8"
        onFocus={event => {
          const input = event.currentTarget;
          window.setTimeout(() => { if (document.activeElement === input) input.select(); }, 0);
        }}
        historyAction={id => <Button aria-label={t("browser.historyDelete")}
          className="pudding-round-action mr-1 size-7 shrink-0 text-muted-foreground opacity-0 group-aria-selected/option:opacity-100 hover:text-destructive group-hover/option:opacity-100"
          disabled={deleteHistoryMutation.isPending && deleteHistoryMutation.variables === id}
          size="icon-sm" type="button" variant="ghost" tabIndex={-1}
          onClick={event => {
            event.stopPropagation();
            deleteHistoryMutation.mutate(id);
          }}>
          {deleteHistoryMutation.isPending && deleteHistoryMutation.variables === id
            ? <Spinner className="size-3.5" /> : <Trash2 className="size-3.5" />}
        </Button>}
        historyFooter={<div className="mt-1 flex shrink-0 items-center justify-between border-t px-1 pt-1">
          <div className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-muted-foreground">
            <History className="size-3.5 shrink-0" />
            <span className="truncate">{t("browser.historyGlobal")}</span>
          </div>
          <Button className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
            size="sm" type="button" variant="ghost" onClick={() => setClearHistoryOpen(true)}>
            {t("browser.historyClear")}
          </Button>
        </div>}>
        <Button aria-label={t("browser.openURL")}
          className="absolute inset-y-0 right-px my-auto size-7 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0 group-focus-within:opacity-100"
          disabled={pending || !value.trim()} size="icon-sm" type="button" variant="ghost" onClick={() => onSubmit(value)}>
          {pending ? <Spinner className="size-4" /> : <CornerDownLeft className="size-3.5" />}
        </Button>
      </BrowserSuggestionField>
      <AlertDialog open={clearHistoryOpen} onOpenChange={setClearHistoryOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("browser.historyClearTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("browser.historyClearDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={clearHistoryMutation.isPending}
              variant="destructive"
              onClick={() => clearHistoryMutation.mutate()}
            >
              {t("browser.historyClear")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
