import { useQuery } from '@tanstack/react-query';
import { HUB_INDEX_URL, parseHubIndex, readHubSourceReference, catalogSourceReference, type HubCatalogType, type HubIndex } from '@/contracts/hub.mjs';
export { HUB_INDEX_URL, hubSourceReference } from '@/contracts/hub.mjs';
export type { HubSource, HubCatalogType } from '@/contracts/hub.mjs';
export const hubIndexKey = ['hub-index', HUB_INDEX_URL] as const;
export async function fetchHubIndex(url = HUB_INDEX_URL, signal?: AbortSignal): Promise<HubIndex> {
  const response = await fetch(url, {signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000), credentials:'omit', redirect:'error', cache:'no-cache'});
  if (!response.ok) throw new Error(`Hub index download failed (${response.status})`);
  if (!response.body) throw new Error('Empty Hub index');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const {done,value} = await reader.read(); if (done) break;
      size += value.length; if (size > 1024 * 1024) throw new Error('Hub index exceeds size limit');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  return parseHubIndex(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
}
export function useHubIndex(enabled: boolean) {
  return useQuery({queryKey:hubIndexKey, queryFn:({signal})=>fetchHubIndex(HUB_INDEX_URL,signal), enabled, staleTime:300000, retry:false});
}
export async function resolveCatalogURL(type: HubCatalogType, sourceURL: string, signal?: AbortSignal) {
  // Explicit development catalogs keep their existing local fixture URL.
  const override = type === 'widget' ? import.meta.env.VITE_PUDDING_WIDGET_REGISTRY_URL : import.meta.env.VITE_PUDDING_PLUGIN_REGISTRY_URL;
  if (override && sourceURL === override) return sourceURL;
  const reference = readHubSourceReference(catalogSourceReference(type, sourceURL));
  if (!reference) return sourceURL;
  const index = await fetchHubIndex(reference.indexURL,signal);
  const source = index.sources.find(source=>source.id===reference.sourceID);
  const catalog = source?.catalogs.find(catalog=>catalog.type===type);
  if (!catalog) throw new Error('Hub source does not provide this catalog');
  if (!(type === 'widget' ? [2] : [1,2]).includes(catalog.schemaVersion)) throw new Error('Unsupported catalog format; upgrade Pudding');
  return catalog.url;
}
