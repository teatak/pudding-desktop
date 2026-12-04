import { useQuery } from "@tanstack/react-query";
import { useCodexCatalog } from "@/hooks/useCodexAccount";
import { useEffect, useMemo } from "react";
import { APIError, fetchLocalAgentCatalog, listProviders, request } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { localAgentCatalog, remoteModels } from "@/contracts/api";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { availableModelCatalog, localAgentModelCatalog, providerModelCatalog, codexModelCatalog } from "@/lib/modelCatalog";
import { remoteMetadataURL } from "@/state/apiBase";
import { hasAPIAuthentication, usesCookieAuthentication } from "@/state/apiTransport";
import { useModelDisplayNameStore } from "@/state/modelDisplayNameStore";

export async function loadAvailableModels(url: string) {
  const response = await fetch(url, { credentials: "same-origin" });
  const payload = await response.json();
  if (response.status === 401) window.dispatchEvent(new Event("pudding-remote-auth-expired"));
  if (!response.ok) throw new APIError(response.status, typeof payload.error === "string" ? payload.error : response.statusText, payload.detail);
  return remoteModels.parse(payload);
}

export type LocalAgentChoices = boolean | "antigravity";

export function useModelCatalog(token: string, includeLocalAgents: LocalAgentChoices = false, pickerOpen = false) {
  const capabilities = useClientCapabilities();
  const cookieAuthentication = usesCookieAuthentication();
  const desktopAgents = includeLocalAgents && capabilities.nativeActions && !cookieAuthentication;
  const remoteAgents = includeLocalAgents && cookieAuthentication;
  const metadataURL = cookieAuthentication ? remoteMetadataURL("/models") : "";
  const metadataQuery = useQuery({
    queryKey: ["remote-models", metadataURL], queryFn: () => loadAvailableModels(metadataURL),
    enabled: cookieAuthentication && hasAPIAuthentication(token),
  });
  const localQuery = useQuery({
    queryKey: remoteAgents ? ["remote-antigravity-models", metadataURL] : queryKeys.localAgentCatalog(),
    queryFn: ({ signal }) => remoteAgents
      ? request(token, "/remote/models/antigravity", localAgentCatalog, { signal })
      : fetchLocalAgentCatalog(token, signal),
    enabled: (desktopAgents || remoteAgents) && hasAPIAuthentication(token), retry: false,
    staleTime: 5 * 60_000, gcTime: Infinity, refetchOnWindowFocus: false,
  });
  const includeCodex = includeLocalAgents === true && (desktopAgents || remoteAgents);
  const codex = useCodexCatalog(token, includeCodex, pickerOpen);
  const codexModels = codex.models.isSuccess ? codex.models.data.models : undefined;
  const activeCodexModels = codex.account.data?.installed && codex.active?.signedIn && codex.active.planEnabled
    ? codexModels : undefined;
  const providersQuery = useQuery({
    queryKey: queryKeys.providers(), queryFn: () => listProviders(token),
    enabled: !cookieAuthentication && capabilities.modelSettings && hasAPIAuthentication(token),
  });
  const profiles = useMemo(() => {
    if (cookieAuthentication) {
      const available = availableModelCatalog(metadataQuery.data?.models || []);
      if (remoteAgents && localQuery.data?.models.length) available.push(localAgentModelCatalog(localQuery.data));
      if (includeCodex && (codex.account.data?.accounts.length || codexModels?.length)) {
        available.push(codexModelCatalog(codexModels));
      }
      return available;
    }
    const configured = providerModelCatalog(providersQuery.data?.providers || []);
    if (desktopAgents) configured.push(localAgentModelCatalog(localQuery.data));
    if (includeCodex) configured.push(codexModelCatalog(activeCodexModels));
    return configured;
  }, [cookieAuthentication, metadataQuery.data, providersQuery.data, remoteAgents, desktopAgents, includeCodex, localQuery.data, codex.account.data, codexModels, activeCodexModels]);
  useEffect(() => {
    useModelDisplayNameStore.getState().rememberProfiles(profiles);
  }, [profiles]);
  const query = cookieAuthentication ? metadataQuery : providersQuery;
  return { profiles, localQuery, codex, remoteAgents, isPending: query.isPending, isFetching: query.isFetching, isLoading: query.isLoading, isSuccess: query.isSuccess, error: query.error, refetch: query.refetch };
}
