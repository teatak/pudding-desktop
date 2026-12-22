import { useQueries, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCodexCatalog } from "@/hooks/useCodexAccount";
import { useAgentProfiles } from "@/hooks/useAgentProfiles";
import { useEffect, useMemo, useCallback } from "react";
import { APIError, fetchACPCatalog, fetchRemoteAntigravityCatalog, listProviders } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { remoteModels } from "@/contracts/api";
import { readACPCatalogCache, writeACPCatalogCache } from "@/lib/acpCatalogCache";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import {
  availableModelCatalog, localAgentModelCatalog, providerModelCatalog, codexModelCatalog,
  agentCatalogIdentity, antigravityProfileID, isStandardACP, needsAgentEffort, resolveCatalogModel, type AgentCatalog,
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

export type LocalAgentChoices = boolean | "antigravity" | "acp";

// A refresh replaces the list, but most ACP peers report levels for just one model.
function mergeAgentCatalog(fresh: AgentCatalog, previous?: AgentCatalog): AgentCatalog {
  // A single implicit CLI default also owns its levels without a currentModelId.
  if (fresh.status !== "ready" || previous?.status !== "ready" || fresh.models.length === 1) return fresh;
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
}

export function agentCatalogQuery(client: QueryClient, token: string, provider: string, model?: string, remoteURL = "") {
  const queryKey = queryKeys.acpCatalog(provider, remoteURL);
  // Antigravity always probes on startup. Its disk snapshot is for display only.
  const complete = provider === antigravityProfileID;
  const saved = remoteURL || complete || client.getQueryState(queryKey) ? undefined : readACPCatalogCache(provider);
  return {
    queryKey,
    initialData: saved?.catalog,
    // Keep cached model choices visible while checking a pre-steering snapshot.
    initialDataUpdatedAt: saved?.catalog.models.some(item => item.canSteer === undefined) ? 0 : saved?.updatedAt,
    staleTime: 5 * 60_000, gcTime: Infinity, refetchOnWindowFocus: false, retry: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<AgentCatalog> => {
      // AGY supplies every model's effort presets in one authoritative response.
      const fresh = await fetchACPCatalog(token, provider, signal, complete ? undefined : model);
      const catalog = complete ? fresh : mergeAgentCatalog(fresh, client.getQueryData<AgentCatalog>(queryKey));
      if (!remoteURL) writeACPCatalogCache(provider, catalog);
      return catalog;
    },
  };
}

// Keep independent lookups alive across model changes. A late reply can only
// fill in its own effort choices, never replace the catalog or the selection.
function agentModelQuery(client: QueryClient, token: string, provider: string, model: string, remoteURL: string) {
  return {
    queryKey: queryKeys.acpModel(provider, model, remoteURL),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: async () => {
      const fresh = await fetchACPCatalog(token, provider, undefined, model);
      const result = fresh.models.find(item => item.id === model);
      if (!result || fresh.currentModelId !== model) return false;
      // Looking up one model doesn't refresh the rest of the list.
      const key = queryKeys.acpCatalog(provider, remoteURL);
      const updatedAt = client.getQueryState(key)?.dataUpdatedAt;
      const merged = client.setQueryData<AgentCatalog>(key, catalog => {
        const entry = catalog?.models.find(item => item.id === model);
        if (!catalog || !entry || !needsAgentEffort(catalog, entry)) return undefined;
        return {
          ...catalog,
          checkedModels: [...(catalog.checkedModels ?? []), model],
          models: catalog.models.map(item => item.id === model
            ? { ...item, reasoningOptions: result.reasoningOptions, defaultReasoning: result.defaultReasoning }
            : item),
        };
      }, { updatedAt });
      if (merged && !remoteURL) writeACPCatalogCache(provider, merged, updatedAt);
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
  const agents = useMemo(() => {
    if (desktopAgents) return (agentProfiles.data?.agents ?? []).filter(p => p.enabled).map(agentCatalogIdentity);
    if (remoteAgents) return (metadataQuery.data?.agents ?? []).filter(p => isStandardACP(p.id)).map(agentCatalogIdentity);
    return [];
  }, [desktopAgents, remoteAgents, agentProfiles.data, metadataQuery.data]);
  const remoteQuery = useQuery({
    queryKey: ["remote-antigravity-models", metadataURL],
    queryFn: ({ signal }) => fetchRemoteAntigravityCatalog(token, signal),
    enabled: Boolean(remoteAgents) && hasAPIAuthentication(token), retry: false,
    staleTime: 5 * 60_000, gcTime: Infinity, refetchOnWindowFocus: false,
  });
  // Keep AGY's eager discovery. Other ACP profiles are fetched on demand.
  const listAllACP = pickerOpen && !conversation;
  const includePeers = includeLocalAgents !== "antigravity" && Boolean(conversation || listAllACP);
  const chatAgents = useMemo(() => agents.filter(agent =>
    agent.id === antigravityProfileID || (includePeers && isStandardACP(agent.id))), [agents, includePeers]);
  const combineACPQueries = useCallback((results: UseQueryResult<AgentCatalog>[]) =>
    results.map((query, index) => ({ agent: chatAgents[index], query })), [chatAgents]);
  const acpQueries = useQueries({
    queries: chatAgents.map(({ id }) => {
      const planner = conversation?.provider === id ? conversation.model : undefined;
      const executor = conversation?.executorProvider === id ? conversation.executorModel : undefined;
      const target = conversation?.editingExecution ? executor || planner : planner || executor;
      const active = id === antigravityProfileID || listAllACP || conversation?.provider === id ||
        conversation?.executorProvider === id || conversation?.viewedProvider === id;
      return { ...agentCatalogQuery(client, token, id, target, metadataURL), enabled: active && hasAPIAuthentication(token) };
    }),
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
    const configured = cookieAuthentication
      ? availableModelCatalog(metadataQuery.data?.models ?? [])
      : providerModelCatalog(providersQuery.data?.providers ?? []);
    // Keep the existing display order of API profiles, AGY, Codex and other ACP agents.
    if (cookieAuthentication) {
      if (remoteAgents && remoteQuery.data?.models.length) configured.push(localAgentModelCatalog(remoteQuery.data));
      if (includeCodex && (codex.account.data?.accounts.length || codexModels?.length)) {
        configured.push(codexModelCatalog(codexModels));
      }
    } else {
      const agy = acpQueries.find(({ agent }) => agent.id === antigravityProfileID);
      if (agy) configured.push(localAgentModelCatalog(agy.query.data, agy.agent));
      if (includeCodex) configured.push(codexModelCatalog(activeCodexModels));
    }
    for (const { agent, query } of acpQueries) {
      if (agent.id !== antigravityProfileID) configured.push(localAgentModelCatalog(query.data, agent));
    }
    return configured;
  }, [cookieAuthentication, metadataQuery.data, providersQuery.data, remoteAgents, includeCodex, remoteQuery.data, codex.account.data, codexModels, activeCodexModels, acpQueries]);
  useEffect(() => {
    useModelDisplayNameStore.getState().rememberProfiles(profiles);
  }, [profiles]);
  // A provider may serve both roles. Probe each selected model only once.
  const targets = acpQueries.flatMap(({ agent, query }) => {
    const catalog = query.data;
    if (agent.id === antigravityProfileID || !conversation || !query.isEnabled || !query.isSuccess || query.isFetching || !catalog) return [];
    return catalog.models.filter(item => (
      (agent.id === conversation.provider && item.id === conversation.model)
      || (agent.id === conversation.executorProvider && item.id === conversation.executorModel)
    ) && needsAgentEffort(catalog, item)).map(item => ({ provider: agent.id, model: item.id }));
  });
  const probes = useQueries({ queries: targets.map(({ provider, model }) => agentModelQuery(client, token, provider, model, metadataURL)) });
  const modelProbes = targets.map(({ provider, model }, index) => ({ provider, model, query: probes[index] }));
  const query = cookieAuthentication ? metadataQuery : providersQuery;
  const selectedACP = remoteAgents && conversation?.provider === antigravityProfileID
    ? remoteQuery : acpQueries.find(entry => entry.agent.id === conversation?.provider)?.query;
  // Cover both the profile lookup and the CLI probe without treating cached
  // capabilities as permission to record, normalize an effort or start a draft.
  const previewModel = desktopAgents && conversation?.provider === antigravityProfileID &&
    (agentProfiles.isPending || selectedACP?.isPending) ? conversation.model : undefined;
  const pendingSelection = useMemo(() => {
    if (!previewModel) return null;
    const saved = readACPCatalogCache(antigravityProfileID);
    return saved ? resolveCatalogModel([localAgentModelCatalog(saved.catalog)], {
      provider: antigravityProfileID, model: previewModel,
    }) : null;
  }, [previewModel]);
  return { profiles, pendingSelection, agentProfiles, hasAgent: agents.length > 0, remoteQuery, acpQueries, selectedACP, modelProbes, codex, remoteAgents, isPending: query.isPending, isFetching: query.isFetching, isLoading: query.isLoading, isSuccess: query.isSuccess, error: query.error, refetch: query.refetch };
}
