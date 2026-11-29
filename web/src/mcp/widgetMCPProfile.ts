import { brandIconDataURL, brandIconName } from "@/components/BrandIcons";
import type { WidgetMCPClient } from "@/lib/desktopBridge";

export function widgetMCPCandidate(client: WidgetMCPClient) {
  const { profile } = client;
  return {
    id: client.id, name: client.name, kind: "external" as const,
    connected: client.connected,
    model: profile
      ? { id: profile.model, name: `${profile.model} (MCP)`, icon: brandIconDataURL(brandIconName(profile.provider) || "mcp") }
      : { id: "mcp", name: "MCP", icon: brandIconDataURL("mcp") },
  };
}
