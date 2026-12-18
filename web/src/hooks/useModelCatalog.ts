import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useCodexCatalog } from "@/hooks/useCodexAccount";
import { useAgentProfiles } from "@/hooks/useAgentProfiles";
import { useEffect, useMemo, useCallback } from "react";
import { APIError, type ACPCatalog, fetchACPCatalog, fetchLocalAgentCatalog, listProviders, request } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { localAgentCatalog, remoteModels } from "@/contracts/api";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { availableModelCatalog, localAgentModelCatalog, providerModelCatalog, codexModelCatalog, agentCatalogIdentity, antigravityProfileID } from "@/lib/modelCatalog";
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

export function useModelCatalog(token: string, includeLocalAgents: LocalAgentChoices = false, pickerOpen = false, conversation?: { provider?: string; executorProvider?: string; viewedProvider?: string }) {
  const capabilities = useClientCapabilities();
  const cookieAuthentication = usesCookieAuthentication();
  const desktopAgents = includeLocalAgents && capabilities.nativeActions && !cookieAuthentication;
  const remoteAgents = includeLocalAgents && cookieAuthentication;
  const metadataURL = cookieAuthentication ? remoteMetadataURL("/models") : "";
  const metadataQuery = useQuery({
    queryKey: ["remote-models", metadataURL], queryFn: () => loadAvailableModels(metadataURL),
    enabled: cookieAuthentication && hasAPIAuthentication(token),
  });
  const agentProfiles = useAgentProfiles(token, Boolean(desktopAgents));
  const agents = useMemo(() => desktopAgents
    ? (agentProfiles.data?.agents ?? []).filter(p => p.enabled).map(agentCatalogIdentity)
    : [], [desktopAgents, agentProfiles.data]);
  const agy = agents.find(agent => agent.id === antigravityProfileID);
  const chatAgents = useMemo(() => agents.filter(agent => agent.id !== antigravityProfileID), [agents]);
  const combineACPQueries = useCallback((results: UseQueryResult<ACPCatalog>[]) =>
    results.map((query, index) => ({ agent: chatAgents[index], query })), [chatAgents]);
  const localQuery = useQuery({
    queryKey: remoteAgents ? ["remote-antigravity-models", metadataURL] : queryKeys.localAgentCatalog(),
    queryFn: ({ signal }) => remoteAgents
      ? request(token, "/remote/models/antigravity", localAgentCatalog, { signal })
      : fetchLocalAgentCatalog(token, signal),
    enabled: (Boolean(agy) || remoteAgents) && hasAPIAuthentication(token), retry: false,
    staleTime: 5 * 60_000, gcTime: Infinity, refetchOnWindowFocus: false,
  });
  // Discovery starts a CLI. Probe only the conversation, executor and visible catalog.
  const acpQueries = useQueries({
    queries: includeLocalAgents === true && desktopAgents && conversation ? chatAgents.map(({ id }) => ({
      queryKey: queryKeys.acpCatalog(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchACPCatalog(token, id, signal),
      enabled: (conversation.provider === id || conversation.executorProvider === id || conversation.viewedProvider === id) && hasAPIAuthentication(token),
      retry: false, staleTime: 5 * 60_000, gcTime: Infinity, refetchOnWindowFocus: false,
    })) : [],
    combine: combineACPQueries,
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
    if (agy) configured.push(localAgentModelCatalog(localQuery.data, agy));
    if (includeCodex) configured.push(codexModelCatalog(activeCodexModels));
    for (const { agent, query } of acpQueries) configured.push(localAgentModelCatalog(query.data, agent));
    return configured;
  }, [cookieAuthentication, metadataQuery.data, providersQuery.data, remoteAgents, agy, includeCodex, localQuery.data, codex.account.data, codexModels, activeCodexModels, acpQueries]);
  useEffect(() => {
    useModelDisplayNameStore.getState().rememberProfiles(profiles);
  }, [profiles]);
  const query = cookieAuthentication ? metadataQuery : providersQuery;
  const selectedACP = acpQueries.find(entry => entry.agent.id === conversation?.provider)?.query;
  return { profiles, agentProfiles, hasAgent: agents.length > 0, localQuery, acpQueries, selectedACP, codex, remoteAgents, isPending: query.isPending, isFetching: query.isFetching, isLoading: query.isLoading, isSuccess: query.isSuccess, error: query.error, refetch: query.refetch };
}
