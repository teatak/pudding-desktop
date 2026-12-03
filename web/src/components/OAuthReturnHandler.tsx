import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "@/lib/notifications";

import { completePluginOAuth } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { codexAccountQuery, codexErrorKey, codexNoticeKeys } from "@/hooks/useCodexAccount";
import { useI18n } from "@/i18n";
import { onOAuthConnected } from "@/lib/desktopBridge";

async function showCodexLoginResult(client: QueryClient, token: string, t: (key: string) => string) {
  const state = await client.fetchQuery({ ...codexAccountQuery(token), staleTime: 0 });
  if (state.pending) {
    toast.info(t("codex.waiting"));
    return;
  }
  const notice = codexNoticeKeys[state.notice ?? ""];
  if (notice) {
    const notify = state.notice === "cancelled" ? toast.info : toast.error;
    notify(t(notice));
    return;
  }
  const account = state.accounts.find(item => item.id === state.active && item.signedIn);
  if (!account) {
    toast.info(t("codex.reconnect"));
  } else if (!account.planEnabled) {
    toast.info(t("codex.planDisabled"), { description: account.email });
  } else {
    toast.success(t("codex.connected"), { description: account.email });
    await client.invalidateQueries({ queryKey: queryKeys.codexModels(account.id) });
  }
}

export function OAuthReturnHandler({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const { t } = useI18n();

  useEffect(() => onOAuthConnected((payload) => {
    if (payload.kind === "codex") {
      void showCodexLoginResult(queryClient, token, t).catch(error => toast.error(t(codexErrorKey(error))));
      return;
    }
    const finish = async () => {
      if (payload.provider === "github" && payload.state) {
        await completePluginOAuth(token, {
          provider: payload.provider,
          ticket: payload.ticket,
          state: payload.state,
          error: payload.error,
        });
      }
      toast.success(t("plugins.oauthConnected"));
      await queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnections() });
      await queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === "plugins" && query.queryKey[2] === "mcp",
      });
    };
    void finish().catch(() => toast.error(t("plugins.oauthCompleteFailed")));
  }), [queryClient, t, token]);

  return null;
}
