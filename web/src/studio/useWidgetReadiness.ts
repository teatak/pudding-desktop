import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { getPluginConnectionBindings, listPluginConnections, listPlugins } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import type { StudioItem } from "@/contracts/studio";
import { bindWidget, studioKeys } from "./client";
import { retryWidgetQueries } from "./runtime";
import { widgetRequestIssue, widgetSourceReadiness, type WidgetRequestIssue, type WidgetSourceDependency } from "./widgetReadiness";

export function useWidgetReadiness({ token, item, sources, hash, sessionID, visible, autoBind = true }: {
  token: string; item?: StudioItem; sources?: Record<string, WidgetSourceDependency>;
  hash: string; sessionID: string; visible: boolean; autoBind?: boolean;
}) {
  const client = useQueryClient();
  const identity = `${item?.id}:${hash}:${item?.bindingVersion}`;
  const [issue, setIssue] = useState<{ identity: string; slot: string; kind: WidgetRequestIssue; connectionID?: string; configRevision?: string }>();
  const [retryVersion, setRetryVersion] = useState(0);
  const currentIssue = issue?.identity === identity ? issue : undefined;
  const hasSources = Boolean(sources && Object.keys(sources).length);
  const plugins = useQuery({ queryKey: queryKeys.plugins(), queryFn: () => listPlugins(token), enabled: hasSources });
  const connections = useQuery({ queryKey: queryKeys.pluginConnections(), queryFn: () => listPluginConnections(token), enabled: hasSources });
  const singleActive = (plugins.data?.plugins ?? []).filter(plugin =>
    plugin.enabled && plugin.connection?.selection === "single_active" && Object.values(sources ?? {}).some(source => source.pluginID === plugin.id));
  const activeQueries = useQueries({ queries: singleActive.map(plugin => ({
    queryKey: queryKeys.pluginConnectionBindings(plugin.id), queryFn: () => getPluginConnectionBindings(token, plugin.id), enabled: hasSources,
  })) });
  const activeBindings = Object.fromEntries(singleActive.map((plugin, index) => [plugin.id, activeQueries[index].data?.bindings.active ?? ""]));
  const states = widgetSourceReadiness(sources ?? {}, item?.bindings ?? {}, plugins.data?.plugins ?? [], connections.data?.connections ?? [], activeBindings);
  const blocker = states.find(state => state.kind !== "ready");
  const snapshotError = hasSources ? plugins.error || connections.error || activeQueries.find(query => query.error)?.error : undefined;
  const snapshotLoading = hasSources && (plugins.isPending || connections.isPending || activeQueries.some(query => query.isPending));
  const [bindingError, setBindingError] = useState<{ identity: string; error: Error }>();
  const autoSource = states.find(state => state.autoBind);
  const autoBindings = autoSource ? { [autoSource.slot]: autoSource.autoBind! } : {};
  const needsBinding = autoBind && !currentIssue && !snapshotLoading && !snapshotError && !blocker && Boolean(autoSource);
  const report = (error: unknown, slot: string, connectionID?: string) => {
    const kind = widgetRequestIssue(error);
    const connection = connectionID ? connections.data?.connections.find(connection => connection.id === connectionID) : states.find(state => state.slot === slot)?.connection;
    if (kind) setIssue({ identity, slot, kind, connectionID: connection?.id, configRevision: connection?.updatedAt });
    return kind;
  };
  const autoBindingKey = JSON.stringify(autoBindings);
  const bindingRequest = useRef("");
  useEffect(() => {
    if (!item || !needsBinding || bindingError?.identity === identity) return;
    const key = `${identity}:${autoBindingKey}`;
    if (bindingRequest.current === key) return;
    bindingRequest.current = key;
    void bindWidget(token, item.id, item.revision, hash, { ...item.bindings, ...JSON.parse(autoBindingKey) }).then(updated => {
      client.setQueryData<StudioItem>(studioKeys.detail(updated.id), current => !current || current.revision <= updated.revision ? updated : current);
    }).catch((error: Error) => {
      if (!report(error, autoSource!.slot)) setBindingError({ identity, error });
      void client.invalidateQueries({ queryKey: studioKeys.detail(item.id), exact: true });
    }).finally(() => { if (bindingRequest.current === key) bindingRequest.current = ""; });
  }, [token, item, hash, identity, needsBinding, autoBindingKey, client, bindingError]);

  const ready = !snapshotLoading && !snapshotError && !blocker && !needsBinding;
  const recovery = useRef({ identity, ready });
  const retry = () => {
    setIssue(undefined);
    setBindingError(undefined);
    setRetryVersion(version => version + 1);
    void Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.plugins(), exact: true }),
      client.invalidateQueries({ queryKey: queryKeys.pluginConnections() }),
      ...singleActive.map(plugin => client.invalidateQueries({ queryKey: queryKeys.pluginConnectionBindings(plugin.id) })),
    ]);
  };
  useEffect(() => {
    const previous = recovery.current;
    recovery.current = { identity, ready };
    if (previous.identity !== identity || !ready) return;
    // An authorization/configuration change resumes suspended reads without
    // replacing the guest or losing its local UI state. Network failures require
    // an explicit retry, avoiding an unbounded retry loop against a service.
    const issueConnection = currentIssue && connections.data?.connections.find(connection => connection.id === currentIssue.connectionID);
    if ((!previous.ready && !currentIssue) || (currentIssue && issueConnection?.updatedAt !== currentIssue.configRevision)) {
      setIssue(undefined);
      setRetryVersion(version => version + 1);
    }
  }, [identity, ready, connections.dataUpdatedAt, currentIssue?.kind, item, hash, sessionID]);
  useEffect(() => {
    if (item && ready && !currentIssue) retryWidgetQueries(item.id, hash, sessionID);
  }, [identity, ready, currentIssue, retryVersion, item, hash, sessionID]);
  useEffect(() => {
    if (!visible || !hasSources || (ready && currentIssue?.kind !== "reauthorize" && currentIssue?.kind !== "select")) return;
    // OAuth finishes in the external browser. Observe only local snapshots while
    // setup is incomplete, and stop polling as soon as the widget is ready.
    const timer = setInterval(() => {
      void plugins.refetch(); void connections.refetch();
      for (const query of activeQueries) void query.refetch();
    }, 3000);
    return () => clearInterval(timer);
  }, [visible, hasSources, ready, currentIssue, plugins.refetch, connections.refetch, singleActive.map(plugin => plugin.id).join(",")]);
  return {
    states, blocker, connections, ready, loading: snapshotLoading || (needsBinding && bindingError?.identity !== identity),
    error: snapshotError || (bindingError?.identity === identity ? bindingError.error : undefined),
    issue: currentIssue, retry,
    report,
  };
}
