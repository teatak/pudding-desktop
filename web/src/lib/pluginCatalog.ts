import { resolveCatalogURL } from "./hubIndex";
import { catalogSourceIdentity } from "@/contracts/hub.mjs";
import pluginPolicy from "@/contracts/plugin.json";
import { supportsPluginAPI, parseVersion } from "@/contracts/compatibility.mjs";
import { z } from "zod";
import { pluginIconSpec } from "@/contracts/api";
import type { PluginDefinition } from "@/api/client";
import type { PluginIconSpec } from "@/components/AppIcon";
import { comparePluginVersions, needsPluginUpgrade, selectPluginInstallRelease } from "./pluginVersions";

type LocalizedText = string | Record<string, string>;
export type PluginRegistryRelease = {
  version: string;
  manifest?: string;
  package: string;
  package_sha256?: string;
  requires?: Record<string, string>;
  targets?: string[];
  released_at?: string;
  channel?: string;
  preview?: boolean;
};
export type PluginRegistryItem = {
  requires?: Record<string, string>;
  /** Assigned by the client, never read from registry content. */
  sourceURL?: string;
  /** Resolved by the client; relative assets stay bound to this catalog snapshot. */
  catalogURL?: string;
  id: string;
  name?: string;
  title?: LocalizedText;
  version?: string;
  description?: LocalizedText;
  icon?: PluginIconSpec;
  icon_sha256?: string;
  manifest?: string;
  package?: string;
  package_sha256?: string;
  releases?: PluginRegistryRelease[];
  targets?: string[];
  tags?: string[];
};
export type PluginRegistry = {
  title?: LocalizedText;
  name?: string;
  items: PluginRegistryItem[];
};
export const pluginAPICompatible = (required?: string) => supportsPluginAPI(required, pluginPolicy.apiVersion);
export const OFFICIAL_PLUGIN_REGISTRY =
  import.meta.env.VITE_PUDDING_PLUGIN_REGISTRY_URL ||
  "https://teatak.github.io/pudding-hub/plugins/registry.json";
export const OFFICIAL_PLUGIN_CATALOG = "https://teatak.github.io/pudding-hub/extensions/plugins/registry.json";
export const PLUGIN_CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const PLUGIN_CATALOG_TARGET = "desktop";

const localized = z.union([z.string(), z.record(z.string(), z.string())]);
const releaseSchema = z.object({
  version: z.string(), package: z.string().min(1), manifest: z.string().optional(),
  package_sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  targets: z.array(z.string()).optional(), requires: z.record(z.string(), z.string()).optional(),
  released_at: z.string().optional(), channel: z.string().optional(), preview: z.boolean().optional(),
});
const registrySchema = z.object({
  kind: z.literal("pudding.plugin.registry").optional(), schema_version: z.union([z.literal(1), z.literal(2)]).optional(),
  title: localized.optional(), name: z.string().optional(),
  items: z.array(releaseSchema.partial().extend({
    id: z.string().min(1), name: z.string().regex(/^[a-z][a-z0-9-]*$/).optional(),
    title: localized.optional(), description: localized.optional(), icon: pluginIconSpec.optional(),
    icon_sha256: z.string().optional(), tags: z.array(z.string()).optional(),
    releases: z.array(releaseSchema).optional(),
  })),
});

export async function fetchPluginRegistry(url: string, signal?: AbortSignal): Promise<PluginRegistry> {
  const catalogURL = await resolveCatalogURL("plugin", url, signal);
  const data = registrySchema.parse(JSON.parse(await fetchPluginText(catalogURL, 1024 * 1024, signal)));
  const ids = new Set<string>();
  for (const item of data.items) {
    const id = pluginRegistryLocalID(item);
    if (!/^[a-z][a-z0-9-]*$/.test(id) || ids.has(id)) throw new Error("Invalid or duplicate plugin ID");
    ids.add(id);
  }
  return {
    ...data,
    items: data.items.filter((item) => normalizedPluginRegistryReleases(item).length > 0)
      .map((item) => ({ ...item, sourceURL: catalogSourceIdentity("plugin", url), catalogURL })),
  };
}

export function pluginCatalogKey(item: PluginRegistryItem) {
  return !item.sourceURL || item.sourceURL === OFFICIAL_PLUGIN_REGISTRY
    ? item.id : JSON.stringify([item.sourceURL, item.id]);
}

export function pluginSourceMatches(installed: Pick<PluginDefinition, "sourceURL">, item: PluginRegistryItem) {
  // Uncatalogued local/MCP plugins must never be adopted by an unrelated catalog.
  if (!installed.sourceURL || !item.sourceURL) return !installed.sourceURL && !item.sourceURL;
  try { return catalogSourceIdentity("plugin", installed.sourceURL) === catalogSourceIdentity("plugin", item.sourceURL); }
  catch { return installed.sourceURL === item.sourceURL; }
}

export function pluginCatalogForInstalled(items: PluginRegistryItem[], installed: Pick<PluginDefinition, "id" | "sourceURL">) {
  return items.find((item) => pluginRegistryLocalID(item) === installed.id && pluginSourceMatches(installed, item));
}

export function pluginCatalogByInstalledID(items: PluginRegistryItem[], installed: PluginDefinition[]) {
  return new Map(installed.map((plugin) => [plugin.id, pluginCatalogForInstalled(items, plugin)]));
}

export function pluginPackageURL(value: string, registryURL: string) {
  const base = new URL(registryURL, typeof location === "undefined" ? undefined : location.href);
  const url = new URL(value, base);
  // Only an explicit development catalog override may use the local Vite origin.
  const development = Boolean(import.meta.env.VITE_PUDDING_PLUGIN_REGISTRY_URL) && registryURL === OFFICIAL_PLUGIN_REGISTRY && url.origin === base.origin;
  if ((!development && url.protocol !== "https:") || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("Invalid plugin package URL");
  }
  return url.href;
}

export async function fetchPluginText(url: string, limit: number, signal?: AbortSignal, registryURL = url) {
  const response = await fetch(pluginPackageURL(url, registryURL), {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    credentials: "omit", redirect: "error", cache: "reload", referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error(`Plugin download failed (${response.status})`);
  if (!response.body) throw new Error("Empty plugin download");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) throw new Error("Plugin download exceeds size limit");
      chunks.push(value);
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function fetchPluginPackage(item: PluginRegistryItem, registryURL: string, release?: PluginRegistryRelease): Promise<string> {
  const target = release || pluginRegistryDefaultRelease(item, true);
  if (!target?.package) throw new Error("plugin package is missing");
  const catalogURL = item.catalogURL || await resolveCatalogURL("plugin", registryURL);
  const url = new URL(pluginPackageURL(target.package, catalogURL));
  if (target.package_sha256) url.searchParams.set("v", target.package_sha256);
  const body = await fetchPluginText(url.href, 8 * 1024 * 1024, undefined, catalogURL);
  if (target.package_sha256) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== target.package_sha256.toLowerCase()) throw new Error("plugin package hash mismatch");
  }
  const pkg = JSON.parse(body);
  if (pkg.kind !== "pudding.plugin.package" || ![1, 2].includes(pkg.schema_version) || pkg.plugin?.id !== pluginRegistryLocalID(item) || pkg.plugin?.version !== target.version) {
    throw new Error("plugin package identity mismatch");
  }
  if (!pluginAPICompatible(target.requires?.pudding_plugin) || !pluginAPICompatible(pkg.plugin.api_version)) {
    throw new Error("plugin_api_incompatible");
  }
  if (pkg.schema_version === 2) {
    const declared = parseVersion(pkg.plugin.api_version);
    const required = parseVersion(target.requires?.pudding_plugin?.replace(/^\^/, ""));
    if (!declared || !required || declared.some((part, i) => part !== required[i])) throw new Error("plugin API requirements differ between catalog and package");
  }
  return body;
}

export function pluginRegistryLocalID(item: PluginRegistryItem) {
  return item.name || item.id.split("/").pop() || item.id;
}

export function pluginRegistryDefaultRelease(
  item: PluginRegistryItem,
  includePreview: boolean,
  installed?: PluginDefinition,
): PluginRegistryRelease | undefined {
  return selectPluginInstallRelease(normalizedPluginRegistryReleases(item), includePreview, installed);
}
export function availablePluginUpdate(item: PluginRegistryItem | undefined, installed: PluginDefinition, includePreview = false) {
  if (!item || !pluginSourceMatches(installed, item)) return undefined;
  const release = pluginRegistryDefaultRelease(item, includePreview, installed);
  return release && needsPluginUpgrade(installed, release) ? release : undefined;
}

export function normalizedPluginRegistryReleases(item: PluginRegistryItem): PluginRegistryRelease[] {
  const releases = (item.releases || []).map(normalizedPluginRegistryRelease).filter((release): release is PluginRegistryRelease => Boolean(release));
  if (item.package) {
    const topLevel: PluginRegistryRelease = {
      version: item.version || "",
      manifest: item.manifest,
      package: item.package,
      package_sha256: item.package_sha256,
      targets: item.targets,
      requires: item.requires,
    };
    if (!releases.some((release) => release.version === topLevel.version && release.package === topLevel.package)) {
      releases.push(topLevel);
    }
  }
  return releases
    .filter((release) => supportsPluginRegistryTarget(release.targets, PLUGIN_CATALOG_TARGET) && pluginAPICompatible(release.requires?.pudding_plugin))
    .sort(compareRegistryReleases);
}

function normalizedPluginRegistryRelease(value: PluginRegistryRelease | undefined): PluginRegistryRelease | null {
  const version = value?.version?.trim();
  const packagePath = value?.package?.trim();
  if (!version || !packagePath) {
    return null;
  }
  return {
    ...value,
    version,
    package: packagePath,
    manifest: value?.manifest?.trim(),
    package_sha256: value?.package_sha256?.trim(),
    channel: value?.channel?.trim(),
    targets: normalizedPluginRegistryTargets(value?.targets),
  };
}

function normalizedPluginRegistryTargets(values: string[] | undefined) {
  return (values || []).map((value) => value.trim().toLowerCase()).filter(Boolean);
}

function supportsPluginRegistryTarget(targets: string[] | undefined, target: string) {
  const normalized = normalizedPluginRegistryTargets(targets);
  // targets predates the mobile catalog; an omitted value is a legacy desktop release.
  return normalized.length === 0 ? target === "desktop" : normalized.includes(target);
}

function compareRegistryReleases(a: PluginRegistryRelease, b: PluginRegistryRelease) {
  return comparePluginVersions(b.version, a.version);
}

export function pluginRegistryTitle(item: PluginRegistryItem, locale: string) {
  return localizedText(item.title, locale) || item.name || item.id;
}

export function pluginRegistryDescription(item: PluginRegistryItem, locale: string) {
  return localizedText(item.description, locale) || "";
}

export function pluginRegistryIconURL(item: PluginRegistryItem, registryURL: string) {
  const raw = item.icon?.svg?.trim();
  if (!raw) {
    return undefined;
  }
  let url: URL;
  try { url = new URL(pluginPackageURL(raw, item.catalogURL || registryURL)); } catch { return undefined; }
  const cacheKey = item.icon_sha256 || item.package_sha256 || item.version || item.id;
  if (cacheKey) {
    url.searchParams.set("v", cacheKey);
  }
  return url.href;
}

export function localizedText(value: LocalizedText | undefined, locale: string) {
  if (!value) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  return value[locale] || (locale.startsWith("zh") ? value["zh-CN"] || value["zh-TW"] : "") || value.en || "";
}
