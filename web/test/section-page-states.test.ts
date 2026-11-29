import assert from "node:assert/strict";
import test, { after } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { JSDOM } from "jsdom";
import { QueryClient, QueryClientProvider, type QueryKey } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterContextProvider, RouterProvider } from "@tanstack/react-router";
import { createTestViteServer } from "./vite-test-server.ts";

const storageDOM = new JSDOM("", { url: "http://localhost" });
const globals = ["window", "self", "document", "localStorage", "sessionStorage", "HTMLElement", "Element", "Node", "IS_REACT_ACT_ENVIRONMENT"] as const;
const previousGlobals = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
for (const name of globals) Object.defineProperty(globalThis, name, { configurable: true, value: name === "IS_REACT_ACT_ENVIRONMENT" ? true : storageDOM.window[name] });
storageDOM.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
after(() => {
  globals.forEach((name, i) => {
    if (previousGlobals[i]) Object.defineProperty(globalThis, name, previousGlobals[i]!);
    else Reflect.deleteProperty(globalThis, name);
  });
  storageDOM.window.close();
});
const server = await createTestViteServer();
const { ScheduledTasksPane } = await server.ssrLoadModule("/src/components/ScheduledTasksPane.tsx");
const { ProjectsPane } = await server.ssrLoadModule("/src/components/ProjectsPane.tsx");
const { PluginsPane } = await server.ssrLoadModule("/src/components/PluginsPane.tsx");
const { WidgetCatalog } = await server.ssrLoadModule("/src/studio/WidgetCatalog.tsx");
const { StudioSidebar } = await server.ssrLoadModule("/src/studio/StudioPane.tsx");
const { useAppSearch } = await server.ssrLoadModule("/src/hooks/useAppSearch.ts");
const { appSearchSchema } = await server.ssrLoadModule("/src/lib/route.ts");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { scheduledTasksKey } = await server.ssrLoadModule("/src/lib/scheduledTasks.ts");
const { studioKeys } = await server.ssrLoadModule("/src/studio/client.ts");
const { widgetSourcesKey } = await server.ssrLoadModule("/src/studio/widgetCatalogClient.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");

function errorQuery(client: QueryClient, queryKey: QueryKey) {
  client.getQueryCache().build(client, { queryKey }).setState({ status: "error", error: new Error("Test request failed"), fetchStatus: "idle" });
}
async function pageHTML(component: React.ComponentType<any>, search: string, seed: (client: QueryClient) => void, props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity, gcTime: Infinity } } });
  seed(client);
  const root = createRootRoute({ component: Outlet });
  const route = createRoute({
    getParentRoute: () => root, path: "/", validateSearch: (search) => search,
    component: () => React.createElement(component, { token: "fixture", ...props }),
  });
  const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: [`/?${search}`] }), isServer: true });
  try {
    await router.load();
    return renderToString(React.createElement(QueryClientProvider, { client },
      React.createElement(AppTooltipProvider, null, React.createElement(RouterProvider, { router }))));
  } finally {
    client.clear();
  }
}

test("scheduled task loading and errors do not masquerade as an empty template landing", async () => {
  const loading = await pageHTML(ScheduledTasksPane, "view=tasks", () => {});
  assert.match(loading, /role="status"/);
  assert.doesNotMatch(loading, /data-scheduled-task-template/);
  const failed = await pageHTML(ScheduledTasksPane, "view=tasks", (client) => errorQuery(client, scheduledTasksKey));
  assert.match(failed, /role="alert"/);
  assert.doesNotMatch(failed, /data-scheduled-task-template/);
  const empty = await pageHTML(ScheduledTasksPane, "view=tasks", (client) => client.setQueryData(scheduledTasksKey, { tasks: [] }));
  assert.match(empty, /data-scheduled-task-create/);
  assert.doesNotMatch(empty, /role="status"/);
});

test("the current URL snapshot keeps valid route fields and discards malformed fields", async () => {
  function SearchProbe() {
    return React.createElement("output", null, JSON.stringify(useAppSearch()));
  }
  // The hook reads location.search even if the router has yet to validate the match.
  const html = await pageHTML(SearchProbe, "view=tasks&task=%5B%22bad%22%5D&session=source&section=invalid&unknown=extra", () => {});
  const dom = new JSDOM(html);
  try {
    assert.deepEqual(JSON.parse(dom.window.document.querySelector("output")!.textContent!), { view: "tasks", session: "source" });
  } finally {
    dom.window.close();
  }
});

for (const { view, field, endpoint, data, pane, landing } of [
  { view: "tasks", field: "task", endpoint: "/scheduled-tasks", data: { tasks: [] }, pane: ScheduledTasksPane, landing: "[data-scheduled-task-landing]" },
  { view: "projects", field: "project", endpoint: "/projects", data: { projects: [] }, pane: ProjectsPane, landing: "[data-project-landing]" },
]) {
  test(`${view}: an absent selection is cleared after the list is known`, async (t) => {
    const listResponse = Promise.withResolvers<Response>();
    t.mock.method(globalThis, "fetch", async (url) => {
      const path = new URL(String(url), "http://localhost").pathname;
      if (path.endsWith(endpoint)) return listResponse.promise;
      assert.ok(path.endsWith("/sessions"), path);
      return Response.json({ sessions: [] });
    });
    const { createRoot } = await import("react-dom/client");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const props = { token: "fixture", onOpenProjectDraft() {}, onCreateProject() {} };
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const rootRoute = createRootRoute();
    const index = createRoute({ getParentRoute: () => rootRoute, path: "/", validateSearch: appSearchSchema });
    const history = createMemoryHistory({ initialEntries: [`/?view=${view}&${field}=deleted`] });
    const router = createRouter({ history, routeTree: rootRoute.addChildren([index]), isServer: false });
    await router.load();
    const render = () => React.act(async () => root.render(React.createElement(QueryClientProvider, { client },
      React.createElement(AppTooltipProvider, null, React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(pane, props),
      })))));
    try {
      await render();
      assert.equal(router.state.location.search[field], "deleted");
      listResponse.resolve(Response.json(data));
      for (let attempts = 0; attempts < 30 && router.state.location.search[field]; attempts++) {
        await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
      }
      assert.deepEqual({ ...router.state.location.search }, { view });
      assert.equal(history.location.state.__TSR_index, 0, "cleanup replaces the invalid history entry");
      // The Node router build reads snapshots without subscribing to location changes.
      await render();
      assert.ok(container.querySelector(landing));
    } finally {
      await React.act(async () => root.unmount());
      client.clear();
      container.remove();
    }
  });
}

test("project conversation failures stay errors, and a successful empty list keeps its creation action", async () => {
  const seed = (client: QueryClient) => client.setQueryData(queryKeys.projects(), { projects: [{ id: "project", name: "Project", rootDirs: [], createdAt: "2026-10-13T00:00:00Z", lastActivityAt: "2026-10-13T00:00:00Z" }] });
  const failed = await pageHTML(ProjectsPane, "view=projects&project=project", (client) => { seed(client); errorQuery(client, queryKeys.sessions()); });
  assert.match(failed, /role="alert"/);
  assert.ok(!failed.includes(translate("project.noConversations", "en")));
  const empty = await pageHTML(ProjectsPane, "view=projects&project=project", (client) => { seed(client); client.setQueryData(queryKeys.sessions(), { sessions: [] }); });
  assert.ok(empty.includes(translate("project.noConversations", "en")));
  assert.ok(empty.includes(translate("project.newConversation", "en")));
});

test("plugin detail waits for its identity and connections instead of flashing the marketplace", async () => {
  const loading = await pageHTML(PluginsPane, "view=plugins&plugin=browser", (client) => {
    client.setQueryData(queryKeys.settings(), { settings: {} });
    client.setQueryData(queryKeys.pluginCatalog(), { items: [] });
  });
  assert.match(loading, /role="status"/);
  assert.doesNotMatch(loading, /data-plugins-add-mcp/);
});

test("the widget library waits for archives before showing an empty installed collection", async () => {
  const seed = (client: QueryClient) => client.setQueryData(widgetSourcesKey, { sources: [] });
  const props = { items: [], onOpen() {} };
  const loading = await pageHTML(WidgetCatalog, "view=studio&widgetLibrary=installed", seed, props);
  assert.match(loading, /role="status"/);
  assert.ok(!loading.includes(translate("studio.hub.empty", "en")));
  const failed = await pageHTML(WidgetCatalog, "view=studio&widgetLibrary=installed", (client) => { seed(client); errorQuery(client, studioKeys.archived); }, props);
  assert.match(failed, /role="alert"/);
  assert.ok(!failed.includes(translate("studio.hub.empty", "en")));
  const empty = await pageHTML(WidgetCatalog, "view=studio&widgetLibrary=installed", (client) => { seed(client); client.setQueryData(studioKeys.archived, { items: [] }); }, props);
  assert.ok(empty.includes(translate("studio.hub.empty", "en")));
});

test("module sidebars select the destination while the previous route match is still pending", async () => {
  for (const { component, search, inactive, active } of [
    { component: StudioSidebar, search: { view: "studio", studioLibrary: "all" }, inactive: "[data-studio-create]", active: "[data-studio-library-open]" },
  ]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
    client.setQueryData(queryKeys.settings(), { settings: {} });
    let pause = false;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    // App renders from the root route, so it can mount a new module before
    // the index route's previous search has been replaced.
    const root = createRootRoute({ component: () => React.createElement(component, { token: "fixture" }) });
    const index = createRoute({
      getParentRoute: () => root, path: "/", validateSearch: search => search,
      beforeLoad: () => { if (pause) { entered.resolve(); return release.promise; } },
    });
    const router = createRouter({ routeTree: root.addChildren([index]), history: createMemoryHistory({ initialEntries: ["/?session=previous"] }), isServer: true });
    await router.load();
    pause = true;
    const navigation = router.navigate({ to: "/", search });
    try {
      await entered.promise;
      assert.deepEqual({ ...router.state.location.search }, search);
      assert.deepEqual({ ...router.state.matches.at(-1)?.search }, { session: "previous" });
      const html = renderToString(React.createElement(QueryClientProvider, { client },
        React.createElement(AppTooltipProvider, null, React.createElement(RouterProvider, { router }))));
      const dom = new JSDOM(html);
      try {
        assert.equal(dom.window.document.querySelector(inactive)?.getAttribute("data-active"), "false", `${search.view}: homepage must never flash selected`);
        if (active) assert.equal(dom.window.document.querySelector(active)?.getAttribute("data-active"), "true", `${search.view}: destination is selected immediately`);
      } finally { dom.window.close(); }
    } finally {
      release.resolve();
      await navigation;
      client.clear();
    }
  }
});
