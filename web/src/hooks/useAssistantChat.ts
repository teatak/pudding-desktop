import { useIsMutating, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { openAssistant } from "@/api/assistant";
import { useAssistant } from "@/hooks/useAssistant";
import { queryKeys } from "@/api/queryKeys";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { antigravityProfileID, codexProfileID, resolveCatalogModel } from "@/lib/modelCatalog";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useI18n } from "@/i18n";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useDraftStore } from "@/state/draftStore";

export function useAssistantChat(token: string, enabled: boolean) {
  const { locale } = useI18n();
  const client = useQueryClient();
  const deleting = useIsMutating({ mutationKey: [...queryKeys.assistant(), "delete"] }) > 0;
  const cachedProfile = useAssistant(token, false);
  const readySnapshot = cachedProfile.data?.assistant?.sessionID ? cachedProfile.data : undefined;
  const { nativeActions } = useClientCapabilities();
  const lastModel = useDraftStore(state => state.model);
  const catalog = useModelCatalog(token, enabled && !readySnapshot && nativeActions, false, lastModel);
  const remembered = resolveCatalogModel(catalog.profiles, lastModel);
  const first = catalog.profiles.find(profile => profile.models.length > 0);
  const provider = remembered?.provider ?? first?.id;
  const model = remembered?.model ?? first?.models[0]?.id;
  const loadingRememberedModel =
    (lastModel.provider?.startsWith("local_agent:") && lastModel.provider !== codexProfileID && catalog.agentProfiles.isLoading) ||
    (lastModel.provider === antigravityProfileID && catalog.localQuery.isLoading) ||
    catalog.selectedACP?.isLoading ||
    (lastModel.provider === codexProfileID && (catalog.codex.account.isLoading || catalog.codex.models.isLoading));
  const canOpen = enabled && !deleting && !readySnapshot && hasAPIAuthentication(token) && catalog.isSuccess && !loadingRememberedModel;
  const query = useQuery({
    // Model defaults only initialize the one assistant conversation; changing
    // them must not change its cache identity or unmount the active composer.
    queryKey: [...queryKeys.assistant(), "chat"],
    enabled: canOpen,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      // Opening is idempotent in Core. It only fills missing defaults and binds
      // one conversation, including after a lost response or another window.
      await client.cancelQueries({ queryKey: queryKeys.assistant(), exact: true });
      const snapshot = await openAssistant(token, { locale, provider, model });
      client.setQueryData(queryKeys.assistant(), snapshot);
      return snapshot;
    },
  });
  useEffect(() => {
    // An assistant opened before any model was configured still needs its
    // first conversation once a model becomes available.
    if (canOpen && query.isSuccess && !query.isFetching && query.data.assistant && !query.data.assistant.sessionID && provider && model) {
      void query.refetch();
    }
  }, [canOpen, query.isSuccess, query.isFetching, query.data, query.refetch, provider, model]);
  const snapshot = readySnapshot ?? query.data;
  const bindingConversation = !readySnapshot && query.isSuccess && (loadingRememberedModel || Boolean(provider && model)) && !query.data.assistant?.sessionID;
  return {
    ...query,
    data: snapshot,
    isSuccess: Boolean(readySnapshot) || query.isSuccess,
    isPending: !readySnapshot && (query.isPending || bindingConversation),
    error: readySnapshot ? null : (catalog.error || query.error),
    refetch: () => (catalog.error && !readySnapshot ? catalog.refetch() : query.refetch()),
  };
}
