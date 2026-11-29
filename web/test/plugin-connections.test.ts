import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { createTestViteServer } from "./vite-test-server.ts";
import type { PluginMCPEndpointStatus } from "../contracts/api.ts";

const server = await createTestViteServer();
const { PluginsPane } = await server.ssrLoadModule("/src/components/PluginsPane.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const content = (html: string) => JSDOM.fragment(html).textContent || "";
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("zh-CN");

async function connectionHTML(connections: Array<{ id: string; authMethodID: string; reauthorizationRequired?: boolean }>, pluginID = "github", statuses?: PluginMCPEndpointStatus[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.plugins(), { plugins: [{
    id: pluginID, name: pluginID, requiredMode: "work", source: "installed", enabled: true,
    auth: { methods: [{ id: "github-app", type: "oauth2" }] },
    endpoints: statuses ? { api: { kind: "mcp", transport: "streamable_http", url: "https://fixture.test/mcp", description: "Fixture endpoint description" } } : undefined,
  }] });
  client.setQueryData(queryKeys.pluginConnections(), { connections: connections.map((connection) => ({
    ...connection, pluginID, name: connection.id, authType: "oauth2", tokenSet: true,
  })) });
  client.setQueryData(queryKeys.pluginCatalog(), { items: [] });
  client.setQueryData(queryKeys.settings(), { settings: {} });
  if (statuses) client.setQueryData(queryKeys.pluginMCPStatus(pluginID), { pluginID, endpoints: statuses });
  const root = createRootRoute({ component: Outlet });
  const route = createRoute({
    getParentRoute: () => root, path: "/", validateSearch: (search) => search,
    component: () => React.createElement(PluginsPane, { token: "test" }),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [`/?view=plugins&plugin=${pluginID}`] }),
    isServer: true,
  });
  try {
    await router.load();
    return renderToString(React.createElement(QueryClientProvider, { client },
      React.createElement(AppTooltipProvider, null, React.createElement(RouterProvider, { router }))));
  } finally {
    client.clear();
  }
}

test("repository access is a single header button immediately before adding a connection", async () => {
  const html = await connectionHTML([{ id: "primary", authMethodID: "github-app" }, { id: "secondary", authMethodID: "github-app" }]);
  const access = translate("plugins.githubAccessTitle");
  assert.equal([...JSDOM.fragment(html).querySelectorAll("button")].filter(button => button.textContent === access).length, 1);
  const buttons = [...JSDOM.fragment(html).querySelectorAll("button")].map(button => button.textContent);
  assert.equal(buttons[buttons.indexOf(access) + 1], translate("plugins.addConnection"));
  assert.ok(content(html).indexOf(access) < content(html).indexOf("primary"));
});

test("repository access is hidden without a connection, while add remains available", async () => {
  const html = await connectionHTML([]);
  assert.ok(!content(html).includes(translate("plugins.githubAccessTitle")));
  assert.ok(content(html).includes(translate("plugins.addConnection")));
  assert.ok(content(html).includes(translate("plugins.noConnections")));
});

test("GitHub App access settings do not appear for PAT, expired authorization or other plugins", async () => {
  for (const [connections, pluginID] of [
    [[{ id: "pat", authMethodID: "pat" }], "github"],
    [[{ id: "expired", authMethodID: "github-app", reauthorizationRequired: true }], "github"],
    [[{ id: "other", authMethodID: "github-app" }], "gitlab"],
  ] as const) {
    assert.ok(!content(await connectionHTML([...connections], pluginID)).includes(translate("plugins.githubAccessTitle")));
  }
});

test("MCP endpoints omit duplicate connection-required status while keeping the connection guidance above", async () => {
  for (const statuses of [[], [{ pluginID: "cloudflare", endpointName: "api", status: "needs_connection" }]]) {
    const html = await connectionHTML([], "cloudflare", statuses);
    assert.ok(!content(html).includes(translate("plugins.mcpStatus.needs_connection")));
    assert.doesNotMatch(html, /needs_connection/);
    assert.ok(content(html).includes(translate("plugins.addConnection")));
    assert.ok(content(html).includes(translate("plugins.noConnections")));
    assert.match(html, /Fixture endpoint description/);
  }
});

test("MCP endpoint availability and actual failures remain visible", async () => {
  const html = await connectionHTML([], "cloudflare", [
    { pluginID: "cloudflare", endpointName: "api", status: "needs_connection" },
    { pluginID: "cloudflare", endpointName: "api", connectionID: "ready", status: "available" },
    { pluginID: "cloudflare", endpointName: "api", connectionID: "broken", status: "unavailable", error: "Fixture service failure" },
  ]);
  assert.ok(!content(html).includes(translate("plugins.mcpStatus.needs_connection")));
  assert.doesNotMatch(html, /needs_connection/);
  assert.ok(content(html).includes(translate("plugins.mcpStatus.available", "zh-CN")));
  assert.ok(content(html).includes(translate("plugins.mcpStatus.unavailable", "zh-CN")));
  assert.match(html, /Fixture service failure/);
});
