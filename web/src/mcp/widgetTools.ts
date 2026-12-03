import { desktopBridge } from "@/lib/desktopBridge";
import { handleExternalWidgetMCP } from "./externalWidgetMCP";
import { useCallback, useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/api/queryKeys";
import { apiURL } from "@/state/apiBase";
import { getRuntimeID, getRuntimeType } from "@/state/runtime";
import { isElectronShell } from "@/state/shell";
import { useBrowserMCP, type RuntimePluginDefinition } from "./browserMCP";
import { createWidgetInteractionTools, widgetInteractionPlugin } from "./widgetInteractionTools";
import { createInputFlowTools } from "./inputFlowTools";
import { createWidgetSourceTools, widgetAuthoringSkills } from "./widgetSourceTools";

export function useWidgetMCP(token: string) {
  const client = useQueryClient();
  useEffect(() => {
    const bridge = desktopBridge()?.widgetMCP;
    if (!token || !bridge) return;
    const pending = new Map<string, AbortController>();
    const unsubscribeBindings = bridge.onBindingsChanged?.(() => {
      void client.invalidateQueries({
        predicate: query => query.queryKey[0] === "session" && query.queryKey[2] === "external-agents",
      });
    });
    const cancel = bridge.onCancel(id => pending.get(id)?.abort(new Error("MCP request cancelled")));
    const unsubscribe = bridge.onRequest(request => {
      const controller = new AbortController();
      pending.set(request.id, controller);
      void handleExternalWidgetMCP(token, request, controller.signal)
        .then(result => bridge.respond({ id: request.id, result }), error =>
          bridge.respond({ id: request.id, error: String(error.message || error) }))
        .finally(() => pending.delete(request.id));
    });
    return () => {
      unsubscribeBindings?.();
      unsubscribe(); cancel();
      for (const controller of pending.values()) controller.abort(new Error("Widget bridge closed"));
    };
  }, [client, token]);
  const desktop = isElectronShell();
  const endpoint = useMemo(() => {
    if (!token) return "";
    const url = new URL(apiURL("/mcp/ws"), window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("token", token);
    return url.toString();
  }, [token]);
  const runtimeInfo = useMemo(
    () => ({ id: getRuntimeID(), type: getRuntimeType() }),
    [],
  );
  const serverInfo = useMemo(
    () => ({ name: "pudding-desktop", version: "1.0" }),
    [],
  );
  const plugins = useMemo<RuntimePluginDefinition[]>(
    () =>
      desktop
        ? [
            widgetInteractionPlugin,
            {
              id: "widget-authoring",
              name: "Widget Authoring",
              version: "2.0",
              description:
                "Create or revise widget source in Code mode. Open an existing draft, commit, inspect and activate the verified revision. For opening or operating saved widgets load widget-interaction.",
              requiredMode: "code",
              defaultSkillID: "widget-code",
              skills: widgetAuthoringSkills,
            },
          ]
        : [],
    [desktop],
  );
  const tools = useMemo(
    () => [
      ...(desktop ? [...createWidgetSourceTools(token, client), ...createWidgetInteractionTools(token)] : []),
      ...createInputFlowTools(),
    ],
    [desktop, token, client],
  );
  const changed = useCallback(() => {
    void client.invalidateQueries({ queryKey: queryKeys.plugins() });
    void client.invalidateQueries({ queryKey: queryKeys.browserMCPSessions() });
    void client.invalidateQueries({
      predicate: (query) => query.queryKey[0] === "session" && query.queryKey[2] === "usage",
    });
  }, [client]);
  useBrowserMCP({
    plugins,
    endpoint,
    enabled: Boolean(token),
    onRegistryChanged: changed,
    runtimeInfo,
    serverInfo,
    tools,
  });
}
