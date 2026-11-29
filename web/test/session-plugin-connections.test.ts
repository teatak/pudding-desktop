import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "Event", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
 Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(globalThis, "self", { configurable: true, value: dom.window });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } = await import("@tanstack/react-router");
const server = await createTestViteServer();
const { SessionPluginsControl } = await server.ssrLoadModule("/src/components/SessionPluginsControl.tsx");
const { TurnParts, partsFromMessages } = await server.ssrLoadModule("/src/components/transcript/TurnParts.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 25));
async function waitFor(check: () => boolean, description: string) {
 const deadline = Date.now() + 5000;
 while (!check() && Date.now() < deadline) await act(tick);
 assert.ok(check(), description);
}

async function setup(transcript = false, loadedPluginIDs = ["gmail"]) {
 setLocale("en");
 const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
 client.setQueryData(queryKeys.plugins(), { plugins: [{ id: "gmail", name: "Gmail", source: "builtin", requiredMode: "work", enabled: true, endpoints: { gmail_rest: { kind: "rest", url: "https://gmail.googleapis.com/gmail/v1" } } }] });
 const requests: string[] = [];
 const originalFetch = globalThis.fetch;
 globalThis.fetch = async url => { requests.push(String(url)); throw Error("unexpected request " + String(url)); };
 const container = document.body.appendChild(document.createElement("div"));
 const root = createRoot(container);
 const parts = partsFromMessages([{ id: "reply", sessionID: "chat-one", turnID: "turn-one", role: "assistant", createdAt: "2026-10-24T00:00:00Z", parts: [
  { type: "tool_use", id: "load", name: "builtin_plugin_load", args: { plugin_id: "gmail" } },
  { type: "tool_result", id: "load", name: "builtin_plugin_load", ok: true, content: JSON.stringify({ pluginID: "gmail", connectionRequired: true }) },
  { type: "tool_use", id: "read", name: "builtin_rest_request", args: { endpoint: "gmail_rest", path: "/users/me/profile" } },
  { type: "tool_result", id: "read", name: "builtin_rest_request", ok: false, content: JSON.stringify({ pluginID: "gmail", reason: "connection_required" }) },
 ] }]);
 const routeRoot = createRootRoute({ component: Outlet });
 const route = createRoute({ getParentRoute: () => routeRoot, path: "/", component: () => createElement(AppTooltipProvider, null, transcript
  ? createElement(TurnParts, { token: "fixture", sessionID: "chat-one", parts, disclosureRootKey: "turn-one" })
  : createElement(SessionPluginsControl, { token: "fixture", session: { id: "chat-one", loadedPluginIDs } })) });
 const router = createRouter({ routeTree: routeRoot.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/"] }), isServer: false });
 await router.load();
 await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))); await tick(); });
 return { requests, cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; } };
}

test("individual plugin icons do not open a popover", async () => {
 const ui = await setup();
 try {
  await act(async () => { document.querySelector<HTMLElement>('.pudding-session-plugins-wide [aria-label="Gmail"]')!.click(); await tick(); });
  assert.equal(document.querySelector('[data-slot="popover-content"]'), null);
  assert.deepEqual(ui.requests, []);
 } finally { await ui.cleanup(); }
});

test("the compact plugin menu shows all loaded plugins and unload without a manual connection picker", async () => {
 const ui = await setup();
 try {
  await act(async () => { document.querySelector<HTMLButtonElement>('.pudding-session-plugins-compact')!.click(); await tick(); });
  await waitFor(() => Boolean(document.querySelector('[data-slot="popover-content"]')), "plugin menu opened");
  const menu = document.querySelector('[data-slot="popover-content"]')!;
  assert.match(menu.textContent || "", /Gmail/);
  assert.equal(menu.querySelectorAll("button").length, 1, "only the unload action remains");
  assert.equal(menu.querySelector("button")?.getAttribute("aria-label"), translate("plugins.sessionUnload", { name: "Gmail" }));
  assert.equal(menu.querySelector('[role="radiogroup"], [role="combobox"], select'), null, "no account selection controls");
  assert.deepEqual(ui.requests, [], "opening the menu does not query or modify account bindings");
 } finally { await ui.cleanup(); }
});

test("the overflow count lists only the folded plugins", async () => {
 const pluginIDs = ["gmail", "github", "calendar", "slack", "drive", "notion", "browser"];
 const ui = await setup(false, pluginIDs);
 try {
  const trigger = document.querySelector<HTMLButtonElement>('.pudding-session-plugins-wide button[aria-haspopup="dialog"]')!;
  assert.equal(trigger.textContent?.trim(), "+3");
  await act(async () => { trigger.click(); await tick(); });
  await waitFor(() => Boolean(document.querySelector('[data-slot="popover-content"]')), "overflow menu opened");
  const menu = document.querySelector('[role="dialog"]')!;
  const unloadLabels = Array.from(menu.querySelectorAll("button"), (button) => button.getAttribute("aria-label"));
  assert.deepEqual(unloadLabels, pluginIDs.slice(4).map(name => translate("plugins.sessionUnload", { name })));
  assert.deepEqual(ui.requests, []);
 } finally { await ui.cleanup(); }
});

test("connection-required tool results do not render a manual connection picker", async () => {
 const ui = await setup(true);
 try {
  assert.ok(document.body.textContent?.trim(), "tool results remain visible");
  assert.equal(document.querySelector('form, [role="radiogroup"], [role="combobox"], select, [role="dialog"]'), null, "tool results do not ask for account selection");
  assert.deepEqual(ui.requests, []);
 } finally { await ui.cleanup(); }
});


test("colored app icons fall back on image errors and recover with a new source", async () => {
 const { AppIcon } = await server.ssrLoadModule("/src/components/AppIcon.tsx");
 const container = document.body.appendChild(document.createElement("div"));
 const root = createRoot(container);
 const icon = { svg: "assets/icon.svg", color: { dark: "#ffffff" }, background: { light: "#2563eb" } };
 try {
  await act(async () => root.render(createElement(AppIcon, { icon, src: "/missing.svg" })));
  assert.equal(container.querySelector("svg"), null, "external icon is not inline SVG");
  const failed = container.querySelector("img")!;
  await act(async () => failed.dispatchEvent(new dom.window.Event("error")));
  assert.equal(container.querySelector("img"), null);
  assert.ok(container.querySelector("svg"), "missing artwork has a visible fallback");
  await act(async () => root.render(createElement(AppIcon, { icon, src: "/replacement.svg" })));
  assert.equal(container.querySelector("img")?.getAttribute("src"), "/replacement.svg");
  assert.equal(container.querySelector("svg"), null);
 } finally { await act(async () => root.unmount()); container.remove(); }
});
