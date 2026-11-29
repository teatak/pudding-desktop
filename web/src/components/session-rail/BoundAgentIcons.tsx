import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listExternalAgents } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AppTooltip } from "@/components/AppTooltip";
import { ExternalAgentIcon } from "@/components/ExternalAgentIcon";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { desktopBridge } from "@/lib/desktopBridge";
import { formatExternalAgentDisplayName } from "@/mcp/externalAgent";

export function BoundAgentIcons({ sessionID, token, onOpen }: { sessionID: string; token: string; onOpen: () => void }) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const bridge = desktopBridge()?.widgetMCP;
  const enabled = Boolean(bridge?.config && capabilities.configuration && capabilities.sessionManagement);
  const client = useQueryClient();
  const { data } = useQuery({ queryKey: queryKeys.externalAgents(sessionID), queryFn: () => listExternalAgents(token, sessionID),
    enabled, networkMode: "always" });
  useEffect(() => {
    if (enabled) return bridge?.onBindingsChanged?.(() => {
      void client.invalidateQueries({ queryKey: queryKeys.externalAgents(sessionID) });
    });
  }, [bridge, client, enabled, sessionID]);
  const agents = data?.bindings;
  if (!enabled || !agents?.length) return null;
  return agents.map(agent => {
    const name = formatExternalAgentDisplayName(agent.name, agent.title);
    return <AppTooltip key={agent.id} content={name}>
      <ShellActionButton size="sm" className="h-7 shrink-0 px-1 text-muted-foreground" aria-label={t("agent.linkedNames", { names: name })} aria-haspopup="dialog" onClick={onOpen}>
        <ExternalAgentIcon pngBase64={agent.iconPNGBase64} />
      </ShellActionButton>
    </AppTooltip>;
  });
}
