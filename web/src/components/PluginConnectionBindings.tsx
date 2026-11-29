import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, type ReactNode } from "react";
import { getPluginConnectionBindings, patchPluginConnectionBindings, type PluginDefinition } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { RadioGroup } from "@/components/ui/radio-group";
import { useI18n } from "@/i18n";
import { toast } from "@/lib/notifications";

function useActiveConnection(pluginID: string, token: string) {
  const { t } = useI18n();
  const client = useQueryClient();
  const key = queryKeys.pluginConnectionBindings(pluginID);
  const query = useQuery({ queryKey: key, queryFn: () => getPluginConnectionBindings(token, pluginID), enabled: Boolean(token) });
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const mutation = useMutation({
    mutationKey: key,
    mutationFn: (connectionID: string) => patchPluginConnectionBindings(token, pluginID, { active: connectionID }),
    onSuccess: (data) => client.setQueryData(key, data),
    onError: () => toast.error(t("plugins.bindings.saveFailed")),
  });
  return { query, mutation, busy };
}

export type ActiveConnectionSelection = { activeID: string; pendingID?: string };

export function PluginConnectionBindings({ plugin, token, children }: {
  plugin: PluginDefinition;
  token: string;
  children?: (selection: ActiveConnectionSelection) => ReactNode;
}) {
  const { t } = useI18n();
  const descriptionID = useId();
  const { query, mutation, busy } = useActiveConnection(plugin.id, token);
  const activeID = query.data?.bindings.active || "";
  return <div className="grid min-w-0 gap-3">
    <p id={descriptionID} className="text-xs leading-5 text-muted-foreground">{t("plugins.bindings.description")}</p>
    {query.isError ? <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
      {t("plugins.bindings.loadFailed")}
      <Button size="sm" variant="outline" disabled={query.isFetching} aria-busy={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? <Spinner /> : null}{t("common.refresh")}</Button>
    </div> : query.isPending ? <Spinner /> : !activeID ? <p role="status" className="text-xs text-muted-foreground">{t("plugins.bindings.none")}</p> : null}
    <RadioGroup
      aria-label={t("plugins.bindings.title")}
      aria-describedby={descriptionID}
      aria-busy={busy}
      value={activeID}
      disabled={query.isPending || query.isError || busy}
      onValueChange={(connectionID) => {
        if (connectionID && connectionID !== activeID && !busy) mutation.mutate(connectionID);
      }}
    >
      {children?.({ activeID, pendingID: mutation.isPending ? mutation.variables : undefined })}
    </RadioGroup>
  </div>;
}
