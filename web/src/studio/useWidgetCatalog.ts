import { useQueries, useQuery } from "@tanstack/react-query";
import { getSettings } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { boolSetting, SETTINGS_KEYS } from "@/lib/appSettings";
import { fetchWidgetRegistry, listWidgetSources, widgetSourcesKey } from "./widgetCatalogClient";

// The center and sidebar share the same snapshots, preview preference and cache.
export function useWidgetCatalog(token: string, enabled = true) {
  const capabilities = useClientCapabilities();
  enabled = enabled && capabilities.widgetRuntime && Boolean(token);
  const settings = useQuery({ queryKey: queryKeys.settings(), queryFn: () => getSettings(token),
    enabled: enabled && capabilities.configuration });
  const sources = useQuery({ queryKey: widgetSourcesKey, queryFn: () => listWidgetSources(token), enabled,
    staleTime: 300000 });
  const sourceList = sources.data?.sources ?? [];
  const catalogs = useQueries({ queries: sourceList.map(source => ({
    queryKey: ["widget-catalog", source.url],
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchWidgetRegistry(source.url, signal),
    enabled, staleTime: 300000, retry: false,
  })) });
  return { sources, sourceList, catalogs,
    showPreviewVersions: boolSetting(settings.data?.settings, SETTINGS_KEYS.showWidgetPreviewVersions, false) };
}
