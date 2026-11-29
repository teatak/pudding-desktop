import { resolveCatalogURL } from "@/lib/hubIndex";
export { catalogSourceIdentity } from "@/contracts/hub.mjs";
import { catalogSourceIdentity } from "@/contracts/hub.mjs";
import {
  widgetRegistry,
  widgetLibrarySource,
  widgetSourcesResponse,
  type WidgetRegistryItem,
  type WidgetRegistryRelease,
} from "@/contracts/widget";
import policy from "@/contracts/widget.json";
import { supportsVersion } from "@/contracts/compatibility.mjs";
import runtime from "@/contracts/runtime.json";
import { comparePluginVersions, isPreviewRelease, selectPluginInstallRelease } from "@/lib/pluginVersions";
import { request } from "@/api/client";
import { z } from "zod";
import type { StudioItem } from "@/contracts/studio";

export function availableWidgetUpdate(entry: WidgetRegistryItem, item: StudioItem, includePreview = false) {
  if (!item.origin || item.origin.copy) return undefined;
  const release = compatibleWidgetRelease(entry, includePreview, item.origin);
  if (!release) return undefined;
  const comparison = comparePluginVersions(release.version, item.origin.version);
  if (comparison < 0 || (comparison === 0 && item.headRevision === item.activeRevision)) return undefined;
  return { release, modified: item.headRevision !== item.origin.sourceHash };
}
export function hasWidgetUpdate(entry: WidgetRegistryItem | undefined, item: StudioItem | undefined, includePreview = false) {
  const update = entry && item && availableWidgetUpdate(entry, item, includePreview);
  return Boolean(update && !update.modified);
}
export function widgetUpdateIDs(items: StudioItem[], catalogs: { url: string; items: WidgetRegistryItem[] }[], includePreview = false) {
  return new Set(items.filter(item => {
    if (item.kind !== "widget" || !item.origin) return false;
    const catalog = catalogs.find(catalog => catalogSourceIdentity("widget", catalog.url) ===
      catalogSourceIdentity("widget", item.origin!.registryURL));
    return hasWidgetUpdate(catalog?.items.find(entry => entry.id === item.origin!.packageID), item, includePreview);
  }).map(item => item.id));
}
export const widgetSourcesKey = ["widget-sources"] as const;
export const listWidgetSources = (token: string) =>
  request(token, "/studio/widget-sources", widgetSourcesResponse);
export const addWidgetSource = (token: string, url: string) =>
  request(token, "/studio/widget-sources", widgetLibrarySource, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
export const removeWidgetSource = (token: string, id: string) =>
  request(
    token,
    `/studio/widget-sources/${encodeURIComponent(id)}`,
    z.object({ removed: z.string() }),
    { method: "DELETE" },
  );
export function widgetPackageURL(value: string, registryURL: string) {
  const url = new URL(value, registryURL);
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new Error("Invalid widget package URL");
  return url.href;
}
export function widgetRegistryReleases(
  item: WidgetRegistryItem,
  includePreview = false,
): WidgetRegistryRelease[] {
  return item.releases
    .filter(
      (r) =>
        supportsVersion(r.requires.sdkVersion, policy.sdkVersion) &&
        r.requires.protocolVersion >= policy.distribution.minProtocolVersion &&
        r.requires.protocolVersion <= runtime.protocolVersion &&
        (includePreview || !isPreviewRelease(r)),
    )
    .sort((a, b) => comparePluginVersions(b.version, a.version));
}
export function compatibleWidgetRelease(
  item: WidgetRegistryItem,
  includePreview = false,
  installed?: { version?: string },
): WidgetRegistryRelease | undefined {
  return selectPluginInstallRelease(widgetRegistryReleases(item, true), includePreview, installed);
}
export function installableWidgetEntries(items: WidgetRegistryItem[], includePreview = false) {
  return items.filter(item => compatibleWidgetRelease(item, includePreview) !== undefined);
}
export async function fetchWidgetText(
  url: string,
  limit: number,
  signal?: AbortSignal,
) {
  const response = await fetch(widgetPackageURL(url, url), {
    signal,
    credentials: "omit",
    cache: "no-cache",
    redirect: "error",
  });
  if (!response.ok)
    throw new Error(`Widget download failed (${response.status})`);
  if (!response.body) throw new Error("Empty widget download");
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) throw new Error("Widget download exceeds size limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(all);
}
export async function fetchWidgetRegistry(
  registryURL: string,
  signal?: AbortSignal,
) {
  const catalogURL = await resolveCatalogURL("widget", registryURL, signal);
  const registry = widgetRegistry.parse(
    JSON.parse(await fetchWidgetText(catalogURL, 1024 * 1024, signal)),
  );
  return {...registry, items: registry.items.map(item=>({...item, releases:item.releases.map(release=>({...release, package:widgetPackageURL(release.package,catalogURL)}))}))};
}
export const fetchWidgetPackage = async (
  release: WidgetRegistryRelease,
  registryURL: string,
  signal?: AbortSignal,
) =>
  fetchWidgetText(
    widgetPackageURL(release.package, release.package.startsWith("https://") ? registryURL : await resolveCatalogURL("widget", registryURL, signal)),
    policy.distribution.maxBytes,
    signal,
  );
