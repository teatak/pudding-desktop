import { useQueries, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCodexCatalog } from "@/hooks/useCodexAccount";
import { useAgentProfiles } from "@/hooks/useAgentProfiles";
import { useEffect, useMemo, useCallback } from "react";
import { APIError, fetchACPCatalog, fetchLocalAgentCatalog, listProviders } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { remoteModels } from "@/contracts/api";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import {
  availableModelCatalog, localAgentModelCatalog, providerModelCatalog, codexModelCatalog,
  agentCatalogIdentity, antigravityProfileID, isStandardACP, needsAgentEffort, type AgentCatalog,
} from "@/lib/modelCatalog";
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

// A fresh response owns the model list and all metadata for the probed model.
function agentCatalogQuery(client: QueryClient, token: string, provider: string, model?: string) {
  const queryKey = queryKeys.acpCatalog(provider);
  return {
    queryKey,
    retry: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<AgentCatalog> => {
      const fresh = await fetchACPCatalog(token, provider, signal, model);
      const previous = client.getQueryData<AgentCatalog>(queryKey);
      if (!fresh.currentModelId || fresh.status !== "ready" || previous?.status !== "ready") return fresh;
      const checked = new Set(previous.checkedModels);
      if (previous.currentModelId) checked.add(previous.currentModelId);
      return {
        ...fresh,
        checkedModels: fresh.models.filter(item => checked.has(item.id)).map(item => item.id),
        models: fresh.models.map(item => {
          if (item.id === fresh.currentModelId || item.reasoningOptions.length) return item;
          const known = previous.models.find(old => old.id === item.id);
          return known?.reasoningOptions.length
            ? { ...item, reasoningOptions: known.reasoningOptions, defaultReasoning: known.defaultReasoning }
            : item;
        }),
      };
    },
  };
}

// Keep independent lookups alive across model changes. A late reply can only
// fill in its own effort choices, never replace the catalog or the selection.
function agentModelQuery(client: QueryClient, token: string, provider: string, model: string) {
  return {
    queryKey: queryKeys.acpModel(provider, model),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: async () => {
      const fresh = await fetchACPCatalog(token, provider, undefined, model);
      const result = fresh.models.find(item => item.id === model);
      if (!result || fresh.currentModelId !== model) return false;
      client.setQueryData<AgentCatalog>(queryKeys.acpCatalog(provider), catalog => {
        const entry = catalog?.models.find(item => item.id === model);
        if (!catalog || !entry || !needsAgentEffort(catalog, entry)) return undefined;
        return {
          ...catalog,
          checkedModels: [...(catalog.checkedModels ?? []), model],
          models: catalog.models.map(item => item.id === model
            ? { ...item, reasoningOptions: result.reasoningOptions, defaultReasoning: result.defaultReasoning }
            : item),
        };
      });
      return true;
    },
  };
}

export function useModelCatalog(token: string, includeLocalAgents: LocalAgentChoices = false, pickerOpen = false, conversation?: {
  provider?: string; model?: string; executorProvider?: string; executorModel?: string; viewedProvider?: string; editingExecution?: boolean;
}) {
  const client = useQueryClient();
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
  const chatAgents = useMemo(() => agents.filter(agent => isStandardACP(agent.id)), [agents]);
  const combineACPQueries = useCallback((results: UseQueryResult<AgentCatalog>[]) =>
    results.map((query, index) => ({ agent: chatAgents[index], query })), [chatAgents]);
  const localQuery = useQuery({
    queryKey: remoteAgents ? ["remote-antigravity-models", metadataURL] : queryKeys.localAgentCatalog(),
    queryFn: ({ signal }) => fetchLocalAgentCatalog(token, signal),
    enabled: (Boolean(agy) || remoteAgents) && hasAPIAuthentication(token), retry: false,
    staleTime: 5 * 60_000, gcTime: Infinity, refetchOnWindowFocus: false,
  });
  // Discovery starts a CLI. Probe only the conversation, executor and visible catalog.
  const acpQueries = useQueries({
    queries: includeLocalAgents === true && desktopAgents && conversation ? chatAgents.map(({ id }) => {
      const planner = conversation.provider === id ? conversation.model : undefined;
      const executor = conversation.executorProvider === id ? conversation.executorModel : undefined;
      const target = conversation.editingExecution ? executor || planner : planner || executor;
      return {
        ...agentCatalogQuery(client, token, id, target),
        enabled: (conversation.provider === id || conversation.executorProvider === id || conversation.viewedProvider === id) && hasAPIAuthentication(token),
        staleTime: 5 * 60_000, gcTime: Infinity, refetchOnWindowFocus: false,
      };
    }) : [],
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
  // A provider may serve both roles. Probe each selected model only once.
  const targets = acpQueries.flatMap(({ agent, query }) => {
    const catalog = query.data;
    if (!conversation || !query.isEnabled || !catalog) return [];
    return catalog.models.filter(item => (
      (agent.id === conversation.provider && item.id === conversation.model)
      || (agent.id === conversation.executorProvider && item.id === conversation.executorModel)
    ) && needsAgentEffort(catalog, item)).map(item => ({ provider: agent.id, model: item.id }));
  });
  const probes = useQueries({ queries: targets.map(({ provider, model }) => agentModelQuery(client, token, provider, model)) });
  const modelProbes = targets.map(({ provider, model }, index) => ({ provider, model, query: probes[index] }));
  const query = cookieAuthentication ? metadataQuery : providersQuery;
  const selectedACP = acpQueries.find(entry => entry.agent.id === conversation?.provider)?.query;
  return { profiles, agentProfiles, hasAgent: agents.length > 0, localQuery, acpQueries, selectedACP, modelProbes, codex, remoteAgents, isPending: query.isPending, isFetching: query.isFetching, isLoading: query.isLoading, isSuccess: query.isSuccess, error: query.error, refetch: query.refetch };
}
