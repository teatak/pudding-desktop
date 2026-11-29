import type { PluginConnection, PluginDefinition } from "@/api/client";

export type WidgetSourceDependency = { pluginID: string; endpoint: string };
export type WidgetSourceReadiness = {
  slot: string;
  pluginID: string;
  plugin?: PluginDefinition;
  connections: PluginConnection[];
  connection?: PluginConnection;
  kind: "ready" | "install" | "enable" | "connect" | "select" | "reauthorize" | "endpoint";
  autoBind?: string;
};

// This preflight only reads configuration. Core still validates the exact
// endpoint and credentials for every request; unrelated accounts are never probed.
export function widgetSourceReadiness(
  sources: Record<string, WidgetSourceDependency>,
  bindings: Record<string, string>,
  plugins: PluginDefinition[],
  connections: PluginConnection[],
  activeBindings: Record<string, string> = {},
): WidgetSourceReadiness[] {
  return Object.entries(sources).map(([slot, source]) => {
    const plugin = plugins.find(plugin => plugin.id === source.pluginID);
    const all = connections.filter(connection => connection.pluginID === source.pluginID);
    const active = plugin?.connection?.selection === "single_active";
    const options = all.filter(connection => !connection.reauthorizationRequired && (!active || connection.id === activeBindings[source.pluginID]));
    const base = { slot, pluginID: source.pluginID, plugin, connections: options };
    if (!plugin) return { ...base, kind: "install" };
    if (!plugin.enabled) return { ...base, kind: "enable" };
    if (!plugin.endpoints?.[source.endpoint]) return { ...base, kind: "endpoint" };
    const bound = bindings[slot];
    const connection = all.find(connection => connection.id === bound);
    if (connection?.reauthorizationRequired) return { ...base, connection, kind: "reauthorize" };
    if (bound) return options.some(connection => connection.id === bound)
      ? { ...base, connection, kind: "ready" }
      : { ...base, kind: options.length ? "select" : "connect" };
    if (options.length === 1) return { ...base, connection: options[0], autoBind: options[0].id, kind: "ready" };
    if (options.length > 1) return { ...base, kind: "select" };
    if (all.length) return { ...base, connection: all.length === 1 ? all[0] : undefined, kind: all.length === 1 && all[0].reauthorizationRequired ? "reauthorize" : "select" };
    // Match Core's connectionless endpoint rule, including configuration fields.
    const connectionless = !plugin.connection?.fields?.some(field => field.required) &&
      (plugin.kind === "mcp" || (plugin.auth !== undefined && !plugin.auth.required));
    return { ...base, kind: connectionless ? "ready" : "connect" };
  });
}

export type WidgetRequestIssue = "reauthorize" | "select" | "network" | "credentials" | "permissions";
export function widgetRequestIssue(error: unknown): WidgetRequestIssue | undefined {
  // Error codes, not localized messages, define recovery. Abort and ordinary
  // business validation failures remain with the original caller.
  const code = (error as { code?: string } | null)?.code;
  if (code === "connection_reauthorization_required") return "reauthorize";
  if (code === "connection_selection_required" || code === "widget_connection_unavailable") return "select";
  if (code === "credential_storage_unavailable") return "credentials";
  if (code === "upstream_access_denied") return "permissions";
  if (code === "upstream_unavailable" || code === "network_error") return "network";
}

export class WidgetReadinessError extends Error {
  readonly hostHandled = true;
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
