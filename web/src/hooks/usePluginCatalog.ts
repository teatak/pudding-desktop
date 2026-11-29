import { useMemo } from "react";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { queryKeys } from "@/api/queryKeys";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { PLUGIN_CATALOG_CACHE_TTL_MS, OFFICIAL_PLUGIN_REGISTRY, fetchPluginRegistry, type PluginRegistry } from "@/lib/pluginCatalog";
import { listPluginSources, pluginSourcesKey, type PluginLibrarySource } from "@/lib/pluginSources";

const official: PluginLibrarySource[] = [{ id: "official", url: OFFICIAL_PLUGIN_REGISTRY, official: true }];
function combineCatalogs(results: UseQueryResult<PluginRegistry>[]) {
  return { data: { items: results.flatMap((result) => result.data?.items || []) }, results };
}
export function usePluginCatalog(token = "", enabled = true) {
  const capabilities = useClientCapabilities();
  enabled = enabled && capabilities.configuration;
  const sourcesQuery = useQuery({
    queryKey: pluginSourcesKey, queryFn: () => listPluginSources(token), enabled,
    retry: false, staleTime: PLUGIN_CATALOG_CACHE_TTL_MS,
  });
  const sources = useMemo(() => (sourcesQuery.data?.sources || official).map((source) =>
    source.official ? { ...source, url: OFFICIAL_PLUGIN_REGISTRY } : source,
  ), [sourcesQuery.data]);
  const combined = useQueries({ combine: combineCatalogs, queries: sources.map((source) => ({
    queryKey: queryKeys.pluginCatalogSource(source.url),
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchPluginRegistry(source.url, signal),
    enabled, retry: false, staleTime: PLUGIN_CATALOG_CACHE_TTL_MS,
  })) });
  const { data, results: catalogs } = combined;
  return {
    data, sources, sourcesQuery,
    sourceResults: sources.map((source, index) => ({ source, catalog: catalogs[index] })),
    isLoading: sourcesQuery.isLoading || catalogs.some((catalog) => catalog.isLoading),
    isFetching: sourcesQuery.isFetching || catalogs.some((catalog) => catalog.isFetching),
    isSuccess: sourcesQuery.isSuccess && catalogs.every((catalog) => catalog.isSuccess),
    isError: sourcesQuery.isError || catalogs.some((catalog) => catalog.isError),
    refetch: async () => { await sourcesQuery.refetch(); await Promise.all(catalogs.map((catalog) => catalog.refetch())); },
  };
}
