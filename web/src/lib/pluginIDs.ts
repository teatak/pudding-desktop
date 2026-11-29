// Compatibility for built-in ID renames, including the historical Studio ID.
// Retirement: six calendar months after the first stable release containing the
// rename, following Core docs/plugin-ids.md. Never rename external plugin IDs.
const renamedPluginIDs = new Map<string, string>([
  ["studio", "artifact"],
  ["artifacts", "artifact"],
  ["markdown", "page-authoring"],
  ["note-authoring", "page-authoring"],
  ["tables", "sheet-authoring"],
  // Subsession first stable: 0.8.4 (2026-10-31); remove after 2027-04-30.
  ["collaboration", "subsession"],
  ["subagent", "subsession"],
  ["web", "web-search-fetch"],
]);

export function currentPluginID(id: string): string {
  const value = id.trim();
  return renamedPluginIDs.get(value) ?? value;
}

export function pluginMatchesID(plugin: { id: string; source?: string }, id: string | undefined): boolean {
  return plugin.id === id || (plugin.source === "builtin" && currentPluginID(plugin.id) === currentPluginID(id || ""));
}

export function pluginIDAliases(id: string): string[] {
  const current = currentPluginID(id);
  return Array.from(renamedPluginIDs).filter(([, value]) => value === current).map(([old]) => old);
}
