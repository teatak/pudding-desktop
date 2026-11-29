// Used only by the isolated Electron context-budget smoke.
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { router } from "../src/main";
import { queryKeys } from "../src/api/queryKeys";
import { useWidgetMCP } from "../src/mcp/widgetTools";

let root: Root | undefined;
let host: HTMLDivElement | undefined;

function RuntimeProbe({ token }: { token: string }) {
  useWidgetMCP(token);
  return null;
}

export function connectUsageProbe(token: string, sessionID: string) {
  const client = router.options.context!.queryClient;
  const key = queryKeys.sessionUsage(sessionID);
  const previous = client.getQueryData<Record<string, unknown>>(key);
  if (!previous) throw new Error("Usage must already be mounted");
  // Reproduce the cached estimate obtained before desktop tools are registered.
  client.setQueryData(key, { ...previous, contextEstimatedTokens: 1 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(createElement(QueryClientProvider, { client }, createElement(RuntimeProbe, { token })));
}

export function stopUsageProbe() {
  root?.unmount();
  host?.remove();
  root = undefined;
  host = undefined;
}
