import { useQuery } from "@tanstack/react-query";

import { listExternalAgents } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { desktopBridge } from "@/lib/desktopBridge";

export function useExternalAgentBindings(token: string, sessionID: string) {
  const capabilities = useClientCapabilities();
  const enabled = Boolean(desktopBridge()?.widgetMCP?.config && capabilities.configuration && capabilities.sessionManagement);
  const { data } = useQuery({
    queryKey: queryKeys.externalAgents(sessionID),
    queryFn: () => listExternalAgents(token, sessionID),
    enabled,
    networkMode: "always",
  });
  return enabled ? data?.bindings : undefined;
}
