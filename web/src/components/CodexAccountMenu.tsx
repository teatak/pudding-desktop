import { Button } from "@/components/ui/button";
import { BrandIcon } from "@/components/BrandIcons";
import { Spinner } from "@/components/Spinner";
import { AppDropdownMenuContent, AppDropdownMenuItem, AppDropdownMenuRadioItem, AppDropdownMenuSeparator } from "@/components/AppMenu";
import { ChevronDown, ExternalLink, LogOut, Plus, Users } from "@/components/icons";
import { DropdownMenu, DropdownMenuRadioGroup, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { APIError } from "@/api/client";
import { codexErrorKey, codexNoticeKeys, type useCodexAction, type useCodexCatalog } from "@/hooks/useCodexAccount";
import { useI18n } from "@/i18n";
import { openExternalURL } from "@/lib/desktopBridge";

const usageURL = "https://chatgpt.com/settings/usage";
const installURL = "https://developers.openai.com/codex/cli/";

type AccountControls = { catalog: ReturnType<typeof useCodexCatalog>; action: ReturnType<typeof useCodexAction>; manageAccounts: boolean };
type AccountIdentity = { id: string; email?: string };

function accountLabel({ id, email }: AccountIdentity, accounts: AccountIdentity[]) {
  if (email && accounts.filter(other => other.email === email).length === 1) return email;
  return [email, id.slice(-8)].filter(Boolean).join(" · ");
}

export function CodexAccountMenu({ catalog: { account, active }, action, manageAccounts }: AccountControls) {
  const { t } = useI18n();
  const state = account.data;
  if (!state?.accounts.length || account.isError) return <span className="truncate px-1.5">{t("codex.account")}</span>;
  const signedIn = active?.signedIn ? active : undefined;
  const activeLabel = signedIn && accountLabel(signedIn, state.accounts);
  const login = (id?: string) => action.mutate({ name: "login", id });
  if (!manageAccounts && state.accounts.length === 1 && activeLabel) {
    return <span data-codex-account-label title={activeLabel} className="flex min-w-0 items-center gap-1.5 px-1.5">
      <Users aria-hidden className="size-3.5 shrink-0" /><span className="truncate">{activeLabel}</span>
    </span>;
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" data-codex-account-trigger disabled={state.pending || action.isPending}
          aria-label={[t("codex.account"), activeLabel].filter(Boolean).join(" · ")}
          className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left hover:bg-interactive-hover hover:text-foreground focus-visible:bg-interactive-hover data-[state=open]:bg-interactive-hover">
          <Users aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{activeLabel || t("codex.account")}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="start" aria-label={t("codex.account")} className="w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-1rem)]">
        <DropdownMenuRadioGroup value={signedIn?.id ?? ""} onValueChange={id => {
          if (id === signedIn?.id) return;
          const item = state.accounts.find(account => account.id === id);
          if (item?.signedIn && item.planEnabled) action.mutate({ name: "select", id });
          else if (manageAccounts) login(id);
        }}>
          {state.accounts.map(item => (
            <AppDropdownMenuRadioItem key={item.id} value={item.id} disabled={!state.installed}>
              <span className="min-w-0 break-all whitespace-normal">{accountLabel(item, state.accounts)}</span>
            </AppDropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {manageAccounts && <>
          {(state.installed || signedIn) && <AppDropdownMenuSeparator />}
          {state.installed && <AppDropdownMenuItem onSelect={() => login()}><Plus />{t("codex.addAccount")}</AppDropdownMenuItem>}
          {signedIn && <>
            <AppDropdownMenuItem onSelect={() => void openExternalURL(usageURL)}><ExternalLink />{t("codex.manageUsage")}</AppDropdownMenuItem>
            <AppDropdownMenuSeparator />
            <AppDropdownMenuItem onSelect={() => action.mutate({ name: "logout", id: signedIn.id })}><LogOut />{t("remote.signOut")}</AppDropdownMenuItem>
          </>}
        </>}
      </AppDropdownMenuContent>
    </DropdownMenu>
  );
}

export function CodexAccountStatus({ catalog: { account, active, models }, action, manageAccounts }: AccountControls) {
  const { t } = useI18n();
  const state = account.data;
  const button = (label: string, onClick: () => void, brand = false) => (
    <Button size="sm" type="button" variant={brand ? "outline" : "ghost"} disabled={action.isPending} onClick={onClick}>
      {brand && <BrandIcon name="openai" className="size-4" />}{label}
    </Button>
  );
  const installLink = (
    <button
      type="button"
      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 -ml-1.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-interactive-hover hover:text-foreground hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      onClick={() => void openExternalURL(installURL)}
    >
      <span>{t("codex.install")}</span>
      <ExternalLink className="size-3 shrink-0 opacity-75" aria-hidden="true" />
    </button>
  );
  if (!state && account.isPending) return <Spinner className="m-2 size-4" />;
  if (!state || account.error) return <div role="status">{t("codex.unavailable")} {button(t("common.refresh"), () => void account.refetch())}</div>;
  if (manageAccounts && !state.installed && !state.accounts.length) {
    return (
      <div data-codex-account role="status" className="space-y-2 p-2.5 text-xs text-muted-foreground">
        <p>{t("codex.notInstalled")}</p>
        <p>{t("codex.setup")}</p>
        <div>{installLink}</div>
      </div>
    );
  }
  if (state.pending) {
    return <div data-codex-account className="flex flex-wrap items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
      <Spinner className="size-3" /><span role="status">{t("codex.waiting")}</span>
      {manageAccounts && button(t("common.cancel"), () => action.mutate({ name: "cancel" }))}
    </div>;
  }

  const canLoadModels = state.installed && active?.signedIn && active.planEnabled;
  const modelError = canLoadModels ? models.error : null;
  const message = codexNoticeKeys[state.notice ?? ""] || (modelError && codexErrorKey(modelError));
  const modelsEmpty = canLoadModels && models.isSuccess && !models.data.models.length;
  if (!manageAccounts) {
    const hint = message || (!active ? "codex.chooseAccount" : models.isLoading ? "common.loading" : modelsEmpty ? "picker.noModels" : "");
    return hint ? <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{t(hint)}</p> : null;
  }
  const needsLogin = state.installed && (!active?.planEnabled || modelError instanceof APIError && modelError.code === "codex_signed_out");
  return (
    <div data-codex-account className="grid min-w-0 gap-1 px-2 py-1 text-xs text-muted-foreground empty:hidden">
      {!state.installed && (
        <div role="status" className="space-y-1.5 py-1">
          <p>{t("codex.notInstalled")}</p>
          <p>{t("codex.setup")}</p>
        </div>
      )}
      {message && <p role="status">{t(message)}</p>}
      {active?.signedIn && !active.planEnabled && <p>{t("codex.planDisabled")}</p>}
      {(!state.installed || needsLogin || modelError) && <div className="flex flex-wrap items-center gap-1">
        {!state.installed && installLink}
        {needsLogin && button(t("codex.continue"), () => action.mutate({ name: "login", id: active?.id }), true)}
        {modelError && button(t("common.refresh"), () => void models.refetch())}
      </div>}
      {modelsEmpty && !models.isFetching && <p>{t("picker.noModels")}</p>}
    </div>
  );
}
