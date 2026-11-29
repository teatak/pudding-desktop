import { z } from "zod";
import { request } from "@/api/client";
import { pluginLibrarySource, pluginSourcesResponse } from "@/contracts/api";
export type { PluginLibrarySource } from "@/contracts/api";

export const pluginSourcesKey = ["plugin-sources"] as const;
export const listPluginSources = (token: string) => request(token, "/plugins/sources", pluginSourcesResponse);
export const addPluginSource = (token: string, url: string) => request(token, "/plugins/sources", pluginLibrarySource, {
  method: "POST", body: JSON.stringify({ url }),
});
export const removePluginSource = (token: string, id: string) => request(token, `/plugins/sources/${encodeURIComponent(id)}`, z.object({ removed: z.string() }), { method: "DELETE" });

export function normalizePluginSourceURL(raw: string) {
  const url = new URL(raw.trim());
  if (raw.length > 2048 || url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("Invalid plugin source URL");
  }
  return url.href;
}
