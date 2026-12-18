import { useState } from "react";
import { BrandIcon } from "@/components/BrandIcons";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { Check, ExternalLink, LogOut, Plus } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import {
  codexAccountLabel, codexInstallURL, codexNoticeKeys, codexUsageURL, useCodexAccount, useCodexAction,
} from "@/hooks/useCodexAccount";
import { useI18n } from "@/i18n";
import { openExternalURL } from "@/lib/desktopBridge";
import { SettingsSection } from "./shared";

export function CodexAccountSettings({ token }: { token: string }) {
  const { t } = useI18n();
  const account = useCodexAccount(token, true, true);
  const action = useCodexAction(token);
  const [logoutID, setLogoutID] = useState<string>();
  const state = account.data;
  const selected = state?.accounts.find(item => item.id === logoutID && item.signedIn);
  const busy = action.isPending || state?.pending;
  const authorizing = state?.pending || (action.isPending && action.variables.name === "login");
  const notice = codexNoticeKeys[state?.notice ?? ""];
  const refresh = (
    <Button type="button" size="sm" variant="outline" disabled={account.isFetching} onClick={() => void account.refetch()}>
      {t("common.refresh")}
    </Button>
  );
  return (
    <SettingsSection title="Codex" action={account.isError || !state?.installed ? refresh : (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {authorizing && (
          <Button type="button" size="sm" variant="outline" disabled={action.isPending} data-codex-action="cancel"
            onClick={() => action.mutate({ name: "cancel" })}>{t("common.cancel")}</Button>
        )}
        <Button type="button" size="sm" variant="outline" disabled={busy} aria-busy={authorizing} data-codex-action="add"
          onClick={() => action.mutate({ name: "login" })}>
          {authorizing ? <Spinner className="size-3.5" /> : <Plus />}{t("codex.addAccount")}
        </Button>
      </div>
    )}>
      {account.isLoading ? <Spinner /> : account.isError || !state ? (
        <p role="alert" className="text-sm text-destructive">{t("codex.unavailable")}</p>
      ) : (
        <>
          {!state.installed ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>{t("codex.notInstalled")} {t("codex.setup")}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void openExternalURL(codexInstallURL)}>
                {t("codex.install")}<ExternalLink />
              </Button>
            </div>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {t(authorizing ? "codex.waiting" : "codex.billing")}
            </p>
          )}
          {notice && <p role="status" className="text-sm text-muted-foreground">{t(notice)}</p>}
          {state.accounts.length > 0 && (
            <ul className="grid gap-2">
              {state.accounts.map(item => {
                const usable = item.signedIn && item.planEnabled;
                const active = state.active === item.id && usable;
                const label = codexAccountLabel(item, state.accounts);
                return (
                  <li key={item.id} data-codex-id={item.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card px-4 py-3">
                    <BrandIcon name="codex" />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate text-sm font-medium" title={label}>{label}</span>
                      {active ? (
                        <span className="flex items-center gap-1 text-xs text-muted-foreground" aria-current="true">
                          <Check className="size-3" />{t("codex.current")}
                        </span>
                      ) : !usable && (
                        <span className="text-xs text-muted-foreground">{t(item.signedIn ? "codex.planDisabled" : "codex.reconnect")}</span>
                      )}
                    </div>
                    {active ? (
                      <Button size="sm" type="button" variant="ghost" onClick={() => void openExternalURL(codexUsageURL)}>
                        {t("codex.manageUsage")}<ExternalLink />
                      </Button>
                    ) : state.installed && (
                      <Button size="sm" type="button" variant="outline" disabled={busy}
                        data-codex-action={usable ? "select" : "login"}
                        onClick={() => action.mutate({ name: usable ? "select" : "login", id: item.id })}>
                        {t(usable ? "codex.switch" : "codex.signInAgain")}
                      </Button>
                    )}
                    {item.signedIn && (
                      <Button size="icon-sm" type="button" variant="ghost" disabled={busy} data-codex-action="logout"
                        aria-label={t("codex.signOutAccount", { account: label })} title={t("remote.signOut")}
                        onClick={() => setLogoutID(item.id)}><LogOut /></Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {selected && (
            <AlertDialog open onOpenChange={open => { if (!open && !action.isPending) setLogoutID(undefined); }}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("codex.signOutAccount", { account: codexAccountLabel(selected, state.accounts) })}</AlertDialogTitle>
                  <AlertDialogDescription>{t("codex.signOutHint")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={action.isPending}>{t("common.cancel")}</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" disabled={busy} data-codex-action="confirm-logout"
                    onClick={event => {
                      event.preventDefault();
                      action.mutate({ name: "logout", id: selected.id }, { onSuccess: () => setLogoutID(undefined) });
                    }}>{t("remote.signOut")}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </>
      )}
    </SettingsSection>
  );
}
