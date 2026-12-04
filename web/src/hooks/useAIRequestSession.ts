import { useEffect, useRef, useState } from "react";
import { useIsMutating, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { APIError, createSession, getSession, listSessions, updateSession } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { useAssistant } from "@/hooks/useAssistant";
import { useI18n } from "@/i18n";
import { formatModelLabel } from "@/lib/model";
import { newClientID } from "@/lib/id";
import { useAIRequestTargetStore } from "@/state/aiRequestTargetStore";
import { resolveNewSessionModel, type NewSessionModel } from "@/lib/newSessionModel";
import { useDraftStore } from "@/state/draftStore";
import { resolveModelDisplayName, useModelDisplayNameStore } from "@/state/modelDisplayNameStore";
import { useReasoningEffortPreferenceStore } from "@/state/reasoningEffortPreferenceStore";

type SessionCreation = {
  resourceKey: string;
  input: NewSessionModel & { title: string; clientRequestID: string };
  pending?: ReturnType<typeof createSession>;
};
type AIRequestSessionOptions = {
  token: string;
  authorSessionID?: string;
  resourceKey: string;
  resourceName: string;
};

// Studio only selects/creates a destination here. Conversation/Composer owns
// drafts, submission, retry identity, uploads and queues in both entry points.
export function useAIRequestSession({ token, authorSessionID, resourceKey, resourceName }: AIRequestSessionOptions) {
  const { t } = useI18n();
  const client = useQueryClient();
  const target = useAIRequestTargetStore((state) => state.byResource[resourceKey]);
  const selectTarget = useAIRequestTargetStore((state) => state.select);
  const creation = useRef<SessionCreation>(undefined);
  if (creation.current?.resourceKey !== resourceKey) creation.current = undefined;
  const setTarget = (id: string) => {
    creation.current = undefined;
    selectTarget(resourceKey, id);
  };
  const [creating, setCreating] = useState(false);
  const sessions = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
  });
  const assistant = useAssistant(token);
  const assistantID = assistant.data?.assistant?.sessionID;
  const sessionTitle = (session: { id: string; title: string }) => session.id === assistantID
    ? assistant.data?.assistant?.name || t("assistant.defaultName")
    : session.title || session.id;
  const modelCatalog = useModelCatalog(token);
  const { profiles } = modelCatalog;
  const modelDisplayNames = useModelDisplayNameStore((state) => state.byKey);
  const modelLabel = ({ provider, model }: { provider: string; model: string }) => {
    const profile = profiles.find((profile) => profile.id === provider);
    const entry = profile?.models.find((item) => item.id === model);
    return formatModelLabel(model, entry ? entry.displayName : resolveModelDisplayName(modelDisplayNames, provider, model));
  };
  const modelDescription = (selection: { provider: string; model: string }) => [
    profiles.find((profile) => profile.id === selection.provider)?.displayName,
    modelLabel(selection),
  ].filter(Boolean).join(" · ");
  // The ordinary list excludes the fixed assistant and child sessions.
  // Fetch those identities separately without adding them to the shared list.
  const knownIDs = [...new Set([assistantID, authorSessionID, target].filter((id): id is string => !!id))];
  const knownSessions = useQueries({
    queries: knownIDs.map((id) => ({
      queryKey: queryKeys.session(id),
      queryFn: () => getSession(token, id),
      retry: false,
      staleTime: 0,
    })),
  });
  const available = new Map(
    (sessions.data?.sessions ?? []).filter(session => !session.archivedAt).map((session) => [session.id, session]),
  );
  const unavailable = new Set<string>();
  for (const [index, { data, error, dataUpdatedAt, errorUpdatedAt }] of knownSessions.entries()) {
    const id = knownIDs[index];
    // A restored conversation may have a cached archive/404 from its previous
    // selection. A newer active list snapshot supersedes that stale result.
    if (available.has(id) && sessions.dataUpdatedAt > Math.max(dataUpdatedAt, errorUpdatedAt)) continue;
    if (data?.archivedAt || (error instanceof APIError && error.status === 404 && error.code === "not_found")) {
      unavailable.add(id);
      available.delete(id);
    } else if (data) available.set(id, data);
  }
  // A list refresh (including an archive in another UI surface) must also
  // refresh explicit identities. Absence from the list alone is insufficient:
  // child conversations are intentionally excluded from that list.
  useEffect(() => {
    const cache = client.getQueryCache();
    const list = cache.find({ queryKey: queryKeys.sessions(), exact: true });
    const refresh = () => {
      for (const id of new Set([assistantID, authorSessionID, target]))
        if (id) void client.refetchQueries({ queryKey: queryKeys.session(id), exact: true }, { cancelRefetch: false });
    };
    // Success notifications also cover unchanged lists and refreshes within
    // the same millisecond; dataUpdatedAt alone can miss either deletion.
    const unsubscribe = cache.subscribe(event => {
      if (event.type !== "updated" || event.query !== list || event.action.type !== "success") return;
      refresh();
    });
    refresh();
    return unsubscribe;
  }, [client, assistantID, authorSessionID, target]);
  const author = authorSessionID ? available.get(authorSessionID) : undefined;
  const selectedID = target ?? authorSessionID ?? "";
  const invalidTarget = unavailable.has(selectedID);
  const targetID = invalidTarget ? "" : selectedID;
  const destination = available.get(targetID);
  const selectedQuery = knownSessions[knownIDs.indexOf(targetID)];
  // Cached sessions remain usable during refresh failures. An uncached explicit
  // target is loading/failed, never an invitation to silently choose another.
  const error = destination ? null : selectedQuery?.error || sessions.error;
  const pending = !destination && !error && (creating || (targetID ? !!selectedQuery?.isPending : sessions.isPending));
  const retry = () => {
    void sessions.refetch();
    if (selectedQuery) void selectedQuery.refetch();
  };
  useEffect(() => {
    if (invalidTarget) selectTarget(resourceKey, "");
  }, [invalidTarget, selectedID, resourceKey, selectTarget]);
  const modelPending = useIsMutating({ mutationKey: ["session-model-settings", targetID], exact: true }) > 0;
  const busy = modelPending || creating;
  const scope = (id: string) => id === author?.id ? t("selectionComment.authorSession") : "";
  const priority = (id: string) => id === assistantID ? 0 : id === author?.id ? 1 : 2;
  const options = [...available.values()].sort(
    (a, b) => priority(a.id) - priority(b.id),
  );
  const createNewSession = async () => {
    if (modelCatalog.isPending) throw new Error(t("common.loading"));
    if (modelCatalog.error) throw modelCatalog.error;
    const model = resolveNewSessionModel(profiles, useDraftStore.getState().model, [...available.values()], useReasoningEffortPreferenceStore.getState().byModel);
    if (!model) throw new Error(t("selectionComment.noModels"));
    if (!creation.current || creation.current.input.provider !== model.provider || creation.current.input.model !== model.model || creation.current.input.reasoningEffort !== model.reasoningEffort) {
      creation.current = { resourceKey, input: { ...model, title: resourceName, clientRequestID: newClientID() } };
    }
    const intent = creation.current;
    setCreating(true);
    try {
      const session = await (intent.pending ??= (async () => {
        const { reasoningEffort, ...input } = intent.input;
        const created = await createSession(token, input);
        // Creation and effort configuration share the retry identity. Do not
        // switch to a half-configured session after a lost POST/PATCH response.
        return (created.reasoningEffort || "") === reasoningEffort ? created
          : updateSession(token, created.id, { reasoningEffort });
      })());
      client.setQueryData(queryKeys.session(session.id), session);
      // A late creation must not change a newly selected target or another item.
      if (creation.current !== intent) return;
      creation.current = undefined;
      selectTarget(resourceKey, session.id);
      useDraftStore.getState().setModel({ provider: model.provider, model: model.model });
      void client.invalidateQueries({ queryKey: queryKeys.sessions() });
      return session;
    } catch (error) {
      if (creation.current === intent) throw error;
    } finally {
      intent.pending = undefined;
      setCreating(false);
    }
  };
  return { busy, sessions, assistant, destination, targetID, creating, pending, error, retry, modelCatalog,
    modelDescription, sessionTitle, options, scope, setTarget, createNewSession };
}
export type AIRequestSessionController = ReturnType<typeof useAIRequestSession>;
