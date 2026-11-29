import { useQueries, useQueryClient } from "@tanstack/react-query";
import type { StudioItem } from "@/contracts/studio";
import { type Locale, useI18n } from "@/i18n";
import { newClientID } from "@/lib/id";
import { fetchWidgetPackage, fetchWidgetRegistry } from "./widgetCatalogClient";
import { installWidgetPackage, studioKeys } from "./client";

export async function recoverInstalledWidgetTitles(token: string, item: StudioItem, locale: Locale, signal: AbortSignal) {
  const origin = item.origin!;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  const registry = await fetchWidgetRegistry(origin.registryURL, bounded);
  const release = registry.items.find(entry => entry.id === origin.packageID)?.releases.find(entry => entry.version === origin.version && entry.packageHash === origin.packageHash);
  if (!release) return null;
  const packageJSON = await fetchWidgetPackage(release, origin.registryURL, bounded);
  bounded.throwIfAborted();
  return installWidgetPackage(token, {
    packageJSON, packageHash: origin.packageHash, registryURL: origin.registryURL,
    packageID: origin.packageID, version: origin.version, locale,
    mode: "upgrade", itemID: item.id, expectedRevision: item.revision,
    clientRequestID: newClientID(),
  });
}

// Legacy installations did not retain titles. Recover only the exact installed
// package, never a newer version. Offline/unavailable releases keep their name.
export function useInstalledWidgetTitles(token: string, items: StudioItem[]) {
  const client = useQueryClient();
  const { locale } = useI18n();
  useQueries({ queries: items.filter(item => item.kind === "widget" && item.origin && !item.origin.copy && !item.origin.titles).map(item => ({
    queryKey: ["widget-installed-titles", item.id, item.origin!.packageHash],
    retry: false,
    staleTime: Infinity,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const origin = item.origin!;
      const updated = await recoverInstalledWidgetTitles(token, item, locale, signal);
      if (!updated) return null;
      const merge = (current: StudioItem) => current.id === item.id && current.origin?.packageHash === origin.packageHash
        ? { ...current, origin: updated.origin } : current;
      client.setQueryData<StudioItem>(studioKeys.detail(item.id), current => current ? merge(current) : current);
      client.setQueryData<{ items: StudioItem[] }>(studioKeys.all, current => current ? { ...current, items: current.items.map(merge) } : current);
      void client.invalidateQueries({ predicate: query => query.queryKey[0] === "session" && query.queryKey[2] === "studio" && query.queryKey[3] === "mounts" });
      return updated.origin?.titles ?? null;
    },
  })) });
}
