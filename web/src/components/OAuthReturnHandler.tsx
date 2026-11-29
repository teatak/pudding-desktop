import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "@/lib/notifications";

import { completePluginOAuth } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { onOAuthConnected } from "@/lib/desktopBridge";

export function OAuthReturnHandler({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const { t } = useI18n();

  useEffect(() => onOAuthConnected((payload) => {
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
