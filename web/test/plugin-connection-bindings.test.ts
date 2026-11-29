import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "NodeFilter", "Event", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(globalThis, "self", { configurable: true, value: dom.window });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } = await import("@tanstack/react-router");
const server = await createTestViteServer();
const { PluginsPane } = await server.ssrLoadModule("/src/components/PluginsPane.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { pluginSourcesKey } = await server.ssrLoadModule("/src/lib/pluginSources.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 25));

async function setup(routeID = "web-search-fetch", id = "web-search-fetch", source = "builtin", options: { selection?: string; active?: string; unconfigured?: boolean } = {}) {
  setLocale("en");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  let plugin = { kind: "plugin", id, name: "Web Search & Fetch", source, requiredMode: "chat", enabled: true, canUninstall: false,
    auth: { required: true, methods: [{ id: "tavily", type: "bearer", label: "Tavily" }, { id: "deepseek", type: "bearer", label: "DeepSeek" }] },
    connection: { selection: options.selection || "single_active" }, tools: [{ name: "web.search", description: "Search webpages" }], skills: [{ name: "Research guidance", path: "research/SKILL.md", description: "Read and cite sources" }] };
  let connections = [
    { id: "tvly", pluginID: id, name: "Tavily personal", authType: "bearer", authMethodID: "tavily", tokenSet: true, token: "tvly-saved" },
    { id: "ds", pluginID: id, name: "DeepSeek work", authType: "bearer", authMethodID: "deepseek", tokenSet: !options.unconfigured, token: "ds-saved" },
  ];
  let bindings: Record<string, string> = { active: options.active ?? "tvly" };
  let bindingReads = 0;
  const patches: Record<string, string>[] = [];
  const saves: any[] = [];
  const enableChanges: any[] = [];
  let failSwitch = false;
  client.setQueryData(queryKeys.plugins(), { plugins: [plugin] });
  client.setQueryData(queryKeys.pluginConnections(), { connections });
  client.setQueryData(queryKeys.settings(), { settings: {} });
  client.setQueryData(pluginSourcesKey, { sources: [] });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = String(url);
    if (path.endsWith(`/plugins/${id}/connection-bindings`)) {
      bindingReads++;
      if (init?.method === "PATCH") {
        const update = JSON.parse(String(init.body)).bindings;
        patches.push(update);
        if (failSwitch) { failSwitch = false; return Response.json({ error: "unavailable" }, { status: 503 }); }
        bindings = { ...bindings, ...update };
      }
      return Response.json({ bindings });
    }
    if (path.endsWith(`/plugins/${id}/enabled`)) {
      const update = JSON.parse(String(init?.body));
      enableChanges.push(update); plugin = { ...plugin, ...update }; return Response.json(plugin);
    }
    if (path.endsWith("/plugins")) return Response.json({ plugins: [plugin] });
    if (path.endsWith("/plugin-connections")) return Response.json({ connections });
    const connectionID = path.split("/plugin-connections/")[1];
    if (connectionID) {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)); saves.push(body);
        const saved = { ...body, id: connectionID, tokenSet: true };
        connections = [...connections.filter(c => c.id !== connectionID), saved];
        return Response.json(saved);
      }
      if (init?.method === "DELETE") {
        connections = connections.filter(c => c.id !== connectionID);
        bindings = Object.fromEntries(Object.entries(bindings).filter(([, value]) => value !== connectionID));
        return new Response(null, { status: 204 });
      }
      return Response.json(connections.find(c => c.id === connectionID));
    }
    if (path.endsWith("/plugin-connections") || path.endsWith("/settings")) throw Error("unexpected request " + path);
    if (path.endsWith("/plugin-connections")) return Response.json({ connections });
    throw Error("unexpected request " + path);
  };
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const routeRoot = createRootRoute({ component: Outlet });
  const route = createRoute({ getParentRoute: () => routeRoot, path: "/", validateSearch: search => search, component: () => createElement(PluginsPane, { token: "fixture" }) });
  const router = createRouter({ routeTree: routeRoot.addChildren([route]), history: createMemoryHistory({ initialEntries: [`/?view=plugins&plugin=${routeID}`] }), isServer: false });
  await router.load();
  await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(RouterProvider, { router })))); await tick(); });
  await act(tick);
  const click = async (element: HTMLElement) => act(async () => { assert.ok(element); element.click(); await tick(); });
  const current = () => container.querySelector('[role="radio"][aria-checked="true"]')?.closest('[role="group"]')?.textContent || "";
  const select = async (_purpose: string, label: string) => click(container.querySelector<HTMLButtonElement>(`[role="radio"][aria-label="${label}"]`)!);
  const menuAction = async (label: string, action: string) => {
    await act(async () => {
      const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("plugins.connectionActions")} · ${label}"]`)!;
      assert.ok(trigger);
      trigger.focus();
      trigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await tick();
    });
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === action)!);
  };
  const change = async (element: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true })); await tick();
  });
  const switchButton = () => container.querySelector<HTMLButtonElement>('[role="switch"]')!;
  return { container, router, patches, saves, enableChanges, click, current, select, change, switchButton, menuAction, bindingReads: () => bindingReads,
    failNextSwitch: () => { failSwitch = true; },
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; },
  };
}

test("standard Connections independently save credentials, select one active connection and enable the Chat plugin", async () => {
  const ui = await setup();
  try {
    assert.match(ui.current(), /Tavily personal/);
    assert.equal(ui.container.querySelectorAll('[role="radiogroup"]').length, 1);
    assert.equal(ui.container.querySelectorAll('[role="radio"]').length, 2);
    assert.equal(ui.container.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("aria-label"), "Tavily personal");
    assert.doesNotMatch(ui.container.textContent || "", /Bearer/);
    await ui.select("Active", "Tavily personal");
    assert.equal(ui.patches.length, 0, "clicking the selected radio cannot clear or re-save it");
    assert.equal(ui.container.querySelectorAll("[role=combobox]").length, 0);
    assert.ok(ui.container.textContent?.includes(translate("plugins.requiresMode", { mode: translate("mode.chat") })));
    await ui.click(ui.switchButton());
    assert.deepEqual(ui.enableChanges, [{ enabled: false }]);
    assert.equal(ui.patches.length, 0);
    await ui.select("Search", "DeepSeek work");
    assert.deepEqual(ui.patches, [{ active: "ds" }]);
    assert.equal(ui.switchButton().getAttribute("aria-checked"), "false");
    await ui.click([...ui.container.querySelectorAll<HTMLButtonElement>("button")].find(e => e.textContent?.trim() === translate("plugins.addConnection"))!);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    await ui.change(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, "new-secret");
    await ui.click([...dialog.querySelectorAll<HTMLButtonElement>("button")].find(e => e.textContent?.trim() === translate("plugins.connectionConnect"))!);
    assert.equal(ui.saves.length, 1);
    assert.equal(ui.saves[0].authMethodID, "tavily");
    assert.equal(ui.saves[0].token, "new-secret");
    assert.equal(ui.patches.length, 1, "saving must not bind the new connection");
    assert.match(ui.current(), /DeepSeek work/);
    assert.equal(ui.switchButton().getAttribute("aria-checked"), "false");
    await ui.click(ui.switchButton());
    assert.deepEqual(ui.enableChanges, [{ enabled: false }, { enabled: true }]);
    assert.equal(ui.patches.length, 1);
    assert.equal(ui.saves.length, 1);
  } finally { await ui.cleanup(); }
});

test("deleting the active connection clears only its bindings without using another saved account", async () => {
  const ui = await setup();
  try {
    await ui.select("Search", "DeepSeek work");
    await ui.menuAction("DeepSeek work", translate("common.delete"));
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(e => e.textContent?.trim() === translate("common.delete"))!;
    await ui.click(confirm);
    assert.equal(ui.current(), "");
    assert.equal(ui.container.querySelector('[role="status"]')?.textContent, translate("plugins.bindings.none"));
    assert.match(ui.container.textContent || "", /Tavily personal/);
    assert.equal(ui.switchButton().getAttribute("aria-checked"), "true");
    assert.equal(ui.patches.length, 1, "deleting must not select a fallback connection");
  } finally { await ui.cleanup(); }
});

test("the connection menu edits credentials without switching the active connection", async () => {
  const ui = await setup();
  try {
    await ui.menuAction("DeepSeek work", translate("plugins.editConnection"));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    await ui.change(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, "replacement-key");
    await ui.click([...dialog.querySelectorAll<HTMLButtonElement>("button")].find(e => e.textContent?.trim() === translate("common.save"))!);
    assert.equal(ui.saves[0].token, "replacement-key");
    assert.match(ui.current(), /Tavily personal/);
    assert.deepEqual(ui.patches, []);
    assert.deepEqual(ui.enableChanges, []);
  } finally { await ui.cleanup(); }
});

test("an unselected plugin does not select saved credentials and unavailable connections cannot be chosen", async () => {
  const ui = await setup("web-search-fetch", "web-search-fetch", "builtin", { active: "", unconfigured: true });
  try {
    assert.equal(ui.current(), "");
    const unavailable = ui.container.querySelector<HTMLButtonElement>('[role="radio"][aria-label="DeepSeek work"]')!;
    assert.equal(unavailable.disabled, true);
    await ui.click(unavailable);
    assert.deepEqual(ui.patches, []);
    await ui.select("Active", "Tavily personal");
    assert.deepEqual(ui.patches, [{ active: "tvly" }]);
  } finally { await ui.cleanup(); }
});

test("account plugins keep selection in the chat and show their tools and skills without folding", async () => {
  const ui = await setup("github", "github", "installed", { selection: "user" });
  try {
    assert.equal(ui.container.querySelectorAll('[role="radio"]').length, 0);
    assert.equal(ui.bindingReads(), 0);
    assert.equal(ui.container.querySelectorAll('[data-slot="collapsible-trigger"]').length, 0);
    assert.match(ui.container.textContent || "", /Search webpages/);
    assert.match(ui.container.textContent || "", /Research guidance/);
    assert.deepEqual(ui.patches, []);
    assert.deepEqual(ui.enableChanges, []);
  } finally { await ui.cleanup(); }
});

test("failed binding changes retain the previous selection and can be retried", async () => {
  const ui = await setup();
  try {
    ui.failNextSwitch();
    await ui.select("Search", "DeepSeek work");
    assert.match(ui.current(), /Tavily personal/);
    await ui.select("Search", "DeepSeek work");
    assert.match(ui.current(), /DeepSeek work/);
  } finally { await ui.cleanup(); }
});

test("arrow keys switch the active connection without saving credentials or enabling the plugin", async () => {
  const ui = await setup();
  try {
    await act(async () => {
      const selected = ui.container.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')!;
      selected.focus();
      selected.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await tick();
    });
    await act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "ArrowDown", bubbles: true })); await tick(); });
    assert.match(ui.current(), /DeepSeek work/);
    assert.deepEqual(ui.patches, [{ active: "ds" }]);
    assert.deepEqual(ui.saves, []);
    assert.deepEqual(ui.enableChanges, []);
  } finally { await ui.cleanup(); }
});

for (const [routeID, id, source] of [["web", "web-search-fetch", "builtin"], ["binding-demo", "binding-demo", "installed"]]) {
  test(`declarative connection bindings work through ${routeID} without a Web-specific configuration UI`, async () => {
    const ui = await setup(routeID, id, source);
    try {
      assert.match(ui.current(), /Tavily personal/);
      await ui.select("Active", "DeepSeek work");
      assert.deepEqual(ui.patches, [{ active: "ds" }]);
      assert.match(ui.router.history.location.search, new RegExp(`plugin=${routeID}(?:&|$)`));
      assert.equal(ui.saves.length, 0);
      assert.equal(ui.enableChanges.length, 0);
    } finally { await ui.cleanup(); }
  });
}
