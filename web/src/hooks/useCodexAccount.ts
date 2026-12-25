import { queryOptions, useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { APIError, request } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { codexAccountState, codexModels, codexAccountActionResult } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { openExternalURL } from "@/lib/desktopBridge";
import { toast } from "@/lib/notifications";
import { hasAPIAuthentication, usesCookieAuthentication } from "@/state/apiTransport";
import { remoteMetadataURL } from "@/state/apiBase";

export const codexUsageURL = "https://chatgpt.com/settings/usage";
export const codexInstallURL = "https://developers.openai.com/codex/cli/";

type AccountIdentity = { id: string; email?: string };

export function codexAccountLabel({ id, email }: AccountIdentity, accounts: AccountIdentity[]) {
  if (email && accounts.filter(other => other.email === email).length === 1) return email;
  return [email, id.slice(-8)].filter(Boolean).join(" · ");
}

const errorKeys: Record<string, string> = {
  codex_signed_out: "codex.reconnect", codex_plan_disabled: "codex.planDisabled",
  codex_login_pending: "codex.waiting",
  codex_access_restricted: "codex.restricted", codex_usage_limit: "codex.limit",
  credential_storage_unavailable: "plugins.credentialStorageUnavailable",
};

export function codexErrorKey(error: unknown) {
  return (error instanceof APIError && errorKeys[error.code]) || "codex.unavailable";
}

export const codexNoticeKeys: Record<string, string> = {
  expired: "codex.expired", cancelled: "codex.cancelled", login_failed: "codex.loginFailed",
  revocation_unconfirmed: "codex.revokeUnconfirmed",
};

export function codexAccountQuery(token: string) {
  const remote = usesCookieAuthentication();
  return queryOptions({
    queryKey: remote ? queryKeys.remoteCodexAccount(remoteMetadataURL("/models")) : queryKeys.codexAccount(),
    queryFn: ({ signal }) => request(token, remote ? "/remote/codex/account" : "/desktop/codex/account", codexAccountState, { signal }),
    retry: false,
  });
}

export function useCodexAccount(token: string, enabled: boolean, pickerOpen = false) {
  return useQuery({
    ...codexAccountQuery(token),
    enabled: enabled && hasAPIAuthentication(token),
    staleTime: 60_000, refetchOnMount: pickerOpen ? "always" : true,
    refetchInterval: query => query.state.data?.pending ? 1000 : pickerOpen ? 5000 : false,
  });
}

export function codexModelsQuery(token: string, accountID: string) {
  const remote = usesCookieAuthentication();
  const path = remote ? "/remote/models/codex" : "/desktop/codex/models";
  return queryOptions({
    queryKey: remote ? queryKeys.remoteCodexModels(remoteMetadataURL("/models"), accountID) : queryKeys.codexModels(accountID),
    queryFn: ({ signal }) => request(token, accountID ? path + "?account=" + encodeURIComponent(accountID) : path, codexModels, { signal }),
    staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false,
  });
}

export function useCodexModels(token: string, account: ReturnType<typeof useCodexAccount>, enabled: boolean, id?: string) {
  const data = account.data;
  const active = data?.accounts.find(item => item.id === (id || data.active));
  const legacyRemote = usesCookieAuthentication() && account.isError && !id;
  const available = Boolean(data?.installed && active?.signedIn && active.planEnabled);
  const models = useQuery({
    ...codexModelsQuery(token, id || active?.id || ""),
    enabled: enabled && hasAPIAuthentication(token) && !data?.pending && (legacyRemote || available),
  });
  return { account, active, models, entries: (available || legacyRemote) && models.isSuccess ? models.data.models : undefined };
}

export function useCodexCatalog(token: string, enabled: boolean, pickerOpen: boolean, id?: string) {
  const account = useCodexAccount(token, enabled, pickerOpen);
  return useCodexModels(token, account, enabled, id);
}

export function useCodexAction(token: string) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const remote = usesCookieAuthentication();
  return useMutation({
    mutationFn: async ({ name, id }: {name: "login" | "logout" | "cancel" | "select"; id?: string}) => {
      const path = name === "select" && remote ? "/remote/codex/account/select" : "/desktop/codex/account/" + name;
      const result = await request(token, path, codexAccountActionResult, {
        method: "POST", body: JSON.stringify({ id }),
        headers: name === "login" ? { "Accept-Language": locale } : undefined,
      });
      if (name === "login" && result.authorizationURL) await openExternalURL(result.authorizationURL);
    },
    onError: error => { toast.error(t(codexErrorKey(error))); },
    onSettled: async () => {
      const base = remote ? remoteMetadataURL("/models") : "";
      await client.invalidateQueries({ queryKey: remote ? queryKeys.remoteCodexAccount(base) : queryKeys.codexAccount() });
      await client.invalidateQueries({ queryKey: remote ? ["remote-codex-models", base] : ["desktop", "codex-models"] });
    },
  });
}
