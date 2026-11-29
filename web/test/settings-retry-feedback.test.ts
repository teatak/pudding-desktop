import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
async function waitForState(ready: () => boolean, message: string) {
  const deadline = Date.now() + 5000;
  while (!ready() && Date.now() < deadline) await act(async () => { await tick(); });
  assert.equal(ready(), true, message);
}

for (const [name, file, key, expand] of [
  ["providers", "ProviderSettings", queryKeys.providers(), false],
  ["skills", "SkillsSettings", queryKeys.skills(), false],
  ["connection bindings", "PluginConnectionBindings", queryKeys.pluginConnectionBindings("fixture"), false],
  ["built-in tools", "ToolsSettings", queryKeys.builtinTools(), false],
] as const) test(`${name}: failed-load retry shows progress, blocks duplicate clicks and becomes retryable after failure`, async () => {
  const { [file]: Component } = await server.ssrLoadModule(file === "PluginConnectionBindings" ? "/src/components/PluginConnectionBindings.tsx" : `/src/components/settings/${file}.tsx`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, refetchOnMount: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.providers(), { providers: [] });
  client.setQueryData(queryKeys.skills(), { skills: [] });
  client.setQueryData(queryKeys.builtinTools(), { tools: [] });
  client.setQueryData(queryKeys.browserMCPSessions(), { sessions: [] });
  client.setQueryData(queryKeys.pluginConnectionBindings("fixture"), { bindings: {} });
  // A failed refresh keeps earlier data visible, so the error action remains
  // mounted throughout another attempt instead of becoming a loading skeleton.
  await client.fetchQuery({ queryKey: key, staleTime: 0, queryFn: () => Promise.reject(Error("fixture unavailable")) }).catch(() => {});
  const previousFetch = globalThis.fetch;
  const requests: ((response: Response) => void)[] = [];
  globalThis.fetch = () => new Promise(resolve => requests.push(resolve));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
      createElement(Component, { token: "fixture", onDirtyChange() {}, plugin: { id: "fixture", connection: { selection: "single_active" } }, connections: [] })))); await tick(); });
    if (expand) await act(async () => { container.querySelector<HTMLButtonElement>('[data-slot="accordion-trigger"]')!.click(); await tick(); });
    const button = container.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    assert.ok(button);
    await act(async () => { button.click(); await tick(); });
    await waitForState(() => requests.length === 1 && button.disabled && button.getAttribute("aria-busy") === "true", "retry request must show its pending state");
    assert.equal(requests.length, 1);
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute("aria-busy"), "true");
    assert.ok(button.querySelector('[data-slot="spinner"]'));
    await act(async () => { button.click(); await tick(); });
    assert.equal(requests.length, 1);
    await act(async () => { requests[0](Response.json({ error: "unavailable" }, { status: 503 })); await tick(); });
    await waitForState(() => client.isFetching() === 0 && !button.disabled, "failed retry must become available after the query observer updates");
    assert.equal(button.disabled, false);
    assert.equal(Boolean(button.querySelector('[data-slot="spinner"]')), false);
    await act(async () => { button.click(); await tick(); });
    await waitForState(() => requests.length === 2 && button.disabled, "deliberate second retry must start a new request");
    assert.equal(requests.length, 2);
    await act(async () => { requests[1](Response.json({ error: "unavailable" }, { status: 503 })); await tick(); });
    await waitForState(() => client.isFetching() === 0 && !button.disabled, "second failure must leave retry available");
    assert.equal(button.disabled, false);
  } finally {
    await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = previousFetch;
  }
});

test("remote switches apply on click, keep relay drafts separate, and restore the saved switch on failure", async () => {
  const { RemoteAccessSettings } = await server.ssrLoadModule("/src/components/settings/RemoteAccessSettings.tsx");
  const status = {
    settings: { enabled: false, lan: { enabled: false, port: 18443 }, relay: { enabled: false, url: "", credentialConfigured: false } },
    desktopID: "desktop", lanHostname: "my-mac.local", detectedLANAddress: "192.168.1.10",
    lan: { state: "disabled" }, relay: { state: "disabled" }, devices: [], pairings: [],
  };
  type Input = Parameters<import("../src/lib/desktopBridge.ts").RemoteAccessBridge["saveSettings"]>[0];
  const writes: Input[] = [];
  let rejectSave = false;
  const previous = window.puddingElectronDesktop;
  Object.assign(window, { puddingElectronDesktop: { remoteAccess: {
    getStatus: async () => structuredClone(status),
    saveSettings: async (input: Input) => {
      writes.push(structuredClone(input));
      if (rejectSave) throw new Error("fixture save failed");
      status.settings = { ...input, relay: { enabled: input.relay.enabled, url: input.relay.url,
        credentialConfigured: Boolean(input.relay.credential) || status.settings.relay.credentialConfigured } };
      return structuredClone(status);
    },
  } } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const button = (id: string) => container.querySelector<HTMLButtonElement>(`#remote-${id}`)!;
  const input = (name: string) => container.querySelector<HTMLInputElement>(`[name="relay.${name}"]`)!;
  const change = async (name: string, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(name), value);
      input(name).dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  };
  const click = async (element: HTMLButtonElement) => {
    assert.ok(element && !element.disabled);
    await act(async () => { element.click(); await tick(); });
    await waitForState(() => client.isMutating() === 0, "switch or explicit relay save completed");
  };
  try {
    await act(async () => root.render(createElement(QueryClientProvider, { client },
      createElement(RemoteAccessSettings, { onDirtyChange() {} }))));
    await waitForState(() => !!button("enabled"), "remote settings loaded");
    assert.match(container.querySelector("[data-lan-address]")!.textContent!, /my-mac\.local:18443/);
    assert.match(container.querySelector("[data-remote-mode=lan]")!.textContent!, /192\.168\.1\.10/);
    assert.equal(container.querySelector("[data-remote-mode=lan] input"), null);
    await click(button("enabled"));
    assert.equal(status.settings.enabled, true);
    await click(button("relay-enabled"));
    assert.ok(input("url"));
    assert.ok(input("credential").required);
    assert.equal(writes.length, 1, "unconfigured relay waits for its own credentials");
    await change("url", "https://relay.example");
    await change("credential", "fixture");
    await click(button("lan-enabled"));
    assert.equal(status.settings.lan.enabled, true);
    assert.equal(writes.at(-1)!.relay.url, "");
    assert.equal(writes.at(-1)!.relay.credential, "");
    assert.equal(input("url").value, "https://relay.example");
    await click(container.querySelector<HTMLButtonElement>("[data-remote-mode=relay] button[type=submit]")!);
    assert.equal(status.settings.relay.enabled, true);
    assert.equal(status.settings.relay.url, "https://relay.example");
    assert.equal(input("credential").value, "");
    await change("url", "https://another-relay.example");
    assert.equal(input("credential").required, true);
    await change("url", "https://RELAY.example:443/");
    assert.equal(input("credential").required, false);
    await change("url", status.settings.relay.url);
    for (const enabled of [false, true]) {
      await click(button("relay-enabled"));
      assert.equal(status.settings.relay.enabled, enabled);
    }
    rejectSave = true;
    await click(button("lan-enabled"));
    await waitForState(() => !!container.querySelector('[role="alert"]'), "failed switch reports the error");
    assert.equal(button("lan-enabled").getAttribute("aria-checked"), "true");
    rejectSave = false;
    await click(button("lan-enabled"));
    assert.equal(status.settings.lan.enabled, false);
    await click(button("enabled"));
    assert.equal(status.settings.enabled, false);
    assert.equal(container.querySelector("[data-remote-mode=relay] button[type=submit]"), null);
  } finally {
    await act(async () => root.unmount()); client.clear(); container.remove(); window.puddingElectronDesktop = previous;
  }
});

test("a failed switch to IP pairing hides the revoked link and retries the chosen address", async () => {
  const { RemoteAccessSettings } = await server.ssrLoadModule("/src/components/settings/RemoteAccessSettings.tsx");
  const base = "http://test-mac.local:18443", ip = "http://192.168.1.10:18443";
  const expiresAt = new Date(Date.now() + 300000).toISOString();
  const requests: boolean[] = [], canceled: string[] = [];
  const pairings = new Map<string, { id: string; origin: string; expiresAt: string }>();
  const previous = window.puddingElectronDesktop;
  Object.assign(window, { puddingElectronDesktop: { remoteAccess: {
    getStatus: async () => ({
      settings: { enabled: true, lan: { enabled: true, port: 18443 }, relay: { enabled: false, url: "", credentialConfigured: false } },
      desktopID: "desktop", lanHostname: "test-mac.local", detectedLANAddress: "192.168.1.10",
      lan: { state: "connected", url: base, ipURL: ip }, relay: { state: "disabled" }, devices: [], pairings: [...pairings.values()],
    }),
    createPairing: async (_mode: string, useIP = false) => {
      requests.push(useIP);
      if (requests.length === 2) throw new Error("pairing failed");
      const origin = useIP ? ip : base, id = String(requests.length);
      pairings.set(id, { id, origin, expiresAt });
      return { id, expiresAt, url: origin + "/pair#code=" + id };
    },
    cancelPairing: async (id: string) => { canceled.push(id); pairings.delete(id); },
  } } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const link = () => dialog()?.querySelector<HTMLAnchorElement>("a[href]")?.origin;
  try {
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(RemoteAccessSettings, { onDirtyChange() {} }))));
    await waitForState(() => !!container.querySelector("#remote-lan-pair"), "LAN settings loaded");
    await act(async () => container.querySelector<HTMLButtonElement>("#remote-lan-pair")!.click());
    await waitForState(() => link() === base, "hostname pairing displayed");
    const ipTab = dialog()!.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="false"]')!;
    await act(async () => ipTab.focus());
    assert.deepEqual(requests, [false], "moving focus leaves the current pairing valid");
    await act(async () => ipTab.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await waitForState(() => dialog()?.querySelector('[role="alert"]')?.textContent === "pairing failed", "replacement failure visible in dialog");
    assert.equal(link(), undefined);
    const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
    const retry = [...dialog()!.querySelectorAll("button")].find(button => button.textContent === translate("common.retry"));
    assert.ok(retry);
    await act(async () => retry.click());
    await waitForState(() => link() === ip, "retry returns a new IP pairing");
    assert.deepEqual(requests, [false, true, true]);
    assert.deepEqual(canceled, ["1"]);
  } finally {
    await act(async () => root.unmount()); client.clear(); container.remove(); window.puddingElectronDesktop = previous;
  }
});
