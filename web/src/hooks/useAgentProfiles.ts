import { useQuery } from "@tanstack/react-query";
import { listAgents } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication, usesCookieAuthentication } from "@/state/apiTransport";

export function useAgentProfiles(token: string, enabled = true) {
  const capabilities = useClientCapabilities();
  return useQuery({
    queryKey: queryKeys.agents(),
    queryFn: () => listAgents(token),
    enabled: enabled && capabilities.nativeActions && !usesCookieAuthentication() && hasAPIAuthentication(token),
    staleTime: 5 * 60_000,
    retry: false,
  });
}
