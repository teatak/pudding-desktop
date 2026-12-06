import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import type { OAuthReturnPayload } from "../src/lib/desktopBridge.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "NodeFilter", "Event", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { ProviderSettings } = await server.ssrLoadModule("/src/components/settings/ProviderSettings.tsx");
const { ModelReasoningPicker } = await server.ssrLoadModule("/src/components/ModelReasoningPicker.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const profile = { id: "fixture", displayName: "Fixture provider", brand: "openrouter", protocol: "openai-compatible", baseURL: "http://localhost/v1", apiKeySet: true, models: [{ id: "fixture-model" }] };

test("a desktop picker restricted to Antigravity lets the user select its model alongside API profiles", async () => {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const client = new QueryClient();
  client.setQueryData(queryKeys.providers(), { providers: [profile] });
  client.setQueryData(queryKeys.localAgentCatalog(), {
    status: "ready", image: true, audio: false, embeddedContext: false,
    models: [{ id: "flash", displayName: "Flash", reasoningOptions: [], defaultReasoning: "" }],
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  let picked: { provider: string; model: string } | undefined;
  try {
    await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
      createElement(ModelReasoningPicker, { token: "", allowLocalAgents: "antigravity", reasoningValue: "",
        onChange: (selection: typeof picked) => { picked = selection; }, onReasoningChange() {} })))));
    await act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
    assert.ok(document.querySelector('[data-model-source="fixture"]'));
    assert.equal(document.querySelector('[data-model-source="local_agent:codex"]'), null);
    await act(() => document.querySelector<HTMLButtonElement>('[data-model-source="local_agent:antigravity"]')!.click());
    await act(() => document.querySelector<HTMLButtonElement>('[data-model-option="local_agent:antigravity:flash"]')!.click());
    assert.deepEqual(picked, { provider: "local_agent:antigravity", model: "flash" });
  } finally {
    await act(() => root.unmount());
    client.clear();
    container.remove();
  }
});

for (const remote of [false, true]) test(`${remote ? "paired" : "desktop"} Antigravity refresh preserves the selection and reports a failed refresh`, async (t) => {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { ClientCapabilitiesContext, remoteCapabilities, desktopCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
  const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
  const { configureRemoteAPIBase, initAPIBase } = await server.ssrLoadModule("/src/state/apiBase.ts");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  if (remote) {
    configureRemoteAPIBase("fixture");
    configureCookieAuthentication(true);
  } else {
    client.setQueryData(queryKeys.providers(), { providers: [] });
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear(); container.remove();
    if (remote) { configureCookieAuthentication(false); initAPIBase(); }
  });

  let finishProviders: (response: Response) => void;
  let finishRequest: (response: Response) => void;
  let catalogRequests = 0;
  t.mock.method(globalThis, "fetch", (url: string) => {
    const path = new URL(url, "http://localhost").pathname;
    if (remote && path === "/d/fixture/remote/models") return new Promise<Response>(resolve => { finishProviders = resolve; });
    assert.equal(path, remote ? "/d/fixture/api/remote/models/antigravity" : "/desktop/local-agent-catalog");
    catalogRequests++;
    return new Promise<Response>(resolve => { finishRequest = resolve; });
  });
  const reply = (response: Response) => act(async () => { finishRequest(response); await tick(); });
  const catalog = (...ids: string[]) => Response.json({
    status: "ready", image: true, audio: false, embeddedContext: false,
    models: ids.map(id => ({ id, displayName: id, reasoningOptions: [], defaultReasoning: "" })),
  });
  const option = (id: string) => document.querySelector<HTMLButtonElement>(`[data-model-option="local_agent:antigravity:${id}"]`);
  const status = () => document.querySelector('[role="dialog"] [role="status"]')?.textContent;
  const refresh = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.syncModels")}"]`)!;

  await act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(ClientCapabilitiesContext.Provider, { value: remote ? remoteCapabilities : desktopCapabilities }, createElement(AppTooltipProvider, null,
      createElement(ModelReasoningPicker, { token: remote ? "" : "test", allowLocalAgents: "antigravity",
        value: { provider: "local_agent:antigravity", model: "current" }, reasoningValue: "", onReasoningChange() {} }))))));
  await act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  assert.equal(status(), translate(remote ? "common.loading" : "picker.agentLoading"));
  await reply(catalog("current", "previous"));
  const current = option("current");
  assert.equal(current?.getAttribute("aria-current"), "true", "ready Agent models are visible even while API models are loading");
  if (remote) await act(async () => { finishProviders(Response.json({ models: [] })); await tick(); });

  await act(async () => { refresh().click(); refresh().click(); await tick(); });
  assert.equal(catalogRequests, 2, "the initial load and one refresh each issue one request");
  assert.equal(refresh().disabled, true);
  assert.equal(status(), undefined);
  assert.equal(option("current"), current);
  assert.equal(option("previous")?.disabled, false);

  await reply(Response.json(remote ? { error: "local_agent_unavailable" } : { error: "local_agent_unavailable", detail: "catalog unavailable" }, { status: 503 }));
  assert.equal(status(), remote ? translate("picker.modelsRefreshFailed") : "catalog unavailable");
  assert.equal(option("current"), current);
  await act(async () => { refresh().click(); await tick(); });
  assert.equal(option("previous")?.disabled, false);
  await reply(catalog("current", "new"));
  assert.equal(option("previous"), null);
  assert.ok(option("new"));
  assert.equal(option("current")?.getAttribute("aria-current"), "true");
  assert.equal(status(), undefined);
});

test("remote Antigravity quota opens the native popover over the remote API instead of window.open", async (t) => {
  const { AntigravityQuota } = await server.ssrLoadModule("/src/components/AntigravityQuota.tsx");
  const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
  const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
  const { configureRemoteAPIBase, initAPIBase } = await server.ssrLoadModule("/src/state/apiBase.ts");
  configureRemoteAPIBase("fixture");
  configureCookieAuthentication(true);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  let openedExternal = 0;
  const origOpen = window.open;
  window.open = () => { openedExternal++; return null; };
  t.after(async () => {
    window.open = origOpen;
    await act(() => root.unmount());
    client.clear(); container.remove();
    configureCookieAuthentication(false); initAPIBase();
  });

  const quotaPaths: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string) => {
    const parsed = new URL(url, "http://localhost");
    quotaPaths.push(parsed.pathname + parsed.search);
    return Promise.resolve(Response.json({
      groups: [{ name: "Gemini", windows: [{ window: "5h", remainingFraction: 0.8 }] }],
    }));
  });

  await act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(AppTooltipProvider, null,
      createElement(AntigravityQuota, { token: "", remote: true })))));
  const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.viewQuota")}"]`)!;
  assert.ok(trigger, "remote quota trigger should render a button, not an external link");
  await act(async () => { trigger.click(); await tick(); });
  assert.equal(openedExternal, 0, "remote quota must not open a blank external tab");
  assert.deepEqual(quotaPaths, ["/d/fixture/api/remote/quota/antigravity"]);
  const dialog = document.querySelector(`[aria-label="${translate("picker.quotaAccount")}"]`);
  assert.ok(dialog?.textContent?.includes("Gemini"));

  const refreshBtn = dialog!.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.quotaRefresh")}"]`)!;
  await act(async () => { refreshBtn.click(); await tick(); });
  assert.deepEqual(quotaPaths, ["/d/fixture/api/remote/quota/antigravity", "/d/fixture/api/remote/quota/antigravity?refresh=1"]);
});

test("connecting an Agent waits for the remembered model and creates the session with that model", async (t) => {
  const { NewAgentSessionButton } = await server.ssrLoadModule("/src/components/DraftConversation.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.providers(), { providers: [] });
  client.setQueryData(queryKeys.codexAccount(), { installed: false, active: "", accounts: [] });
  const model = { provider: "local_agent:antigravity", model: "flash" };
  const previous = useDraftStore.getState().model;
  useDraftStore.setState({ model });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear(); container.remove(); useDraftStore.setState({ model: previous });
  });
  let finishCatalog: (response: Response) => void;
  let created: string | undefined;
  const requests: Array<{ provider?: string; model?: string; externalAgent?: boolean }> = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const path = new URL(url, "http://localhost").pathname;
    if (path === "/desktop/local-agent-catalog") return new Promise<Response>(resolve => { finishCatalog = resolve; });
    assert.equal(path, "/sessions");
    assert.equal(init.method, "POST");
    requests.push(JSON.parse(String(init.body)));
    const now = new Date().toISOString();
    return Response.json({ id: "connected", title: "", ...model, activeMode: "chat", modeLease: "none", approvalMode: "auto",
      pinned: false, pinnedOrder: 0, running: false, backgroundProcessCount: 0, createdAt: now, updatedAt: now, lastActivityAt: now });
  });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(NewAgentSessionButton, { token: "test", approvalMode: "auto", onCreated: (id: string) => { created = id; } })))));
  const button = () => container.querySelector<HTMLButtonElement>('[data-draft-action="create-agent-session"]')!;
  assert.equal(button().disabled, true);
  await act(() => button().click());
  assert.equal(requests.length, 0);
  await act(async () => { finishCatalog(Response.json({ status: "ready", image: true, audio: false, embeddedContext: false,
    models: [{ id: model.model, displayName: "Flash", reasoningOptions: [], defaultReasoning: "" }] })); await tick(); });
  assert.equal(button().disabled, false);
  await act(async () => { button().click(); await tick(); });
  assert.equal(created, "connected");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].provider, model.provider);
  assert.equal(requests[0].model, model.model);
  assert.equal(requests[0].externalAgent, undefined);
});

type EditorHeader = { title: string; onBack: () => void };

async function setup(picker = false, locale = "en", onHeaderChange?: (header: EditorHeader | null) => void) {
  setLocale(locale);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { retry: 3, gcTime: Infinity } } });
  const state = { providers: [structuredClone(profile)] };
  client.setQueryData(["providers"], structuredClone(state));
  const requests: { path: string; method: string; resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
  const calls: string[] = [];
  const originalFetch = globalThis.fetch;
  let read = async () => Response.json(state);
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url), "http://localhost").pathname;
    const method = init?.method || "GET";
    calls.push(method + " " + path);
    if (method === "GET") return read();
    return new Promise((resolve, reject) => requests.push({ path, method, resolve, reject }));
  };
  const start = toast.getHistory().length;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const render = async (visible = true) => act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    visible ? picker ? createElement(ModelReasoningPicker, { token: "fixture", value: { provider: profile.id, model: "fixture-model" }, reasoningValue: "", onReasoningChange() {} })
    : createElement(ProviderSettings, { token: "fixture", onHeaderChange }) : null))));
  await render();
  const click = async (element: HTMLElement) => act(async () => { assert.ok(element); element.click(); await tick(); });
  const byText = (key: string, scope = "button") => Array.from(document.querySelectorAll<HTMLButtonElement>(scope)).find(b => b.textContent?.trim() === translate(key))!;
  const sync = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.syncModels")}"]`)!;
  const settled = async () => {
    const deadline = Date.now() + 5000;
    while ((client.isMutating() || client.isFetching()) && Date.now() < deadline) {
      await act(async () => { await tick(); });
    }
    assert.equal(client.isMutating(), 0, "mutation and canonical refresh must settle");
    assert.equal(client.isFetching(), 0, "canonical refresh must finish");
    // Flush observer notifications scheduled by the final mutation state change.
    await act(async () => { await tick(); });
  };
  return {
    client, state, requests, calls, render, click, byText, sync,
    manualSync: async () => {
      // React Query notifies observers on a later task. A fixed 20 ms sleep can
      // leave this button disabled when the full suite competes for the CPU.
      const deadline = Date.now() + 3000;
      while (sync()?.disabled && Date.now() < deadline) await act(async () => { await tick(); });
      assert.equal(sync()?.disabled, false, "previous sync must finish before an explicit retry");
      const before = requests.length;
      await click(sync());
      assert.equal(requests.length, before + 1, "manual sync must issue its own request");
    },
    read: (fn: typeof read) => { read = fn; },
    messages: () => toast.getHistory().slice(start).flatMap(item => "title" in item ? [String(item.title)] : []),
    openDelete: () => click(document.querySelector<HTMLButtonElement>(`[role="listitem"] button[aria-label="${translate("common.delete")}"]`)! ),
    confirmDelete: () => click(byText("common.delete", '[role="alertdialog"] button') || byText("common.retry", '[role="alertdialog"] button')),
    openPicker: async () => {
      await click(document.querySelector<HTMLButtonElement>('.pudding-composer-model-picker')!);
      const catalog = document.querySelector<HTMLElement>('[data-model-catalog-open]');
      if (catalog) await click(catalog);
    },
    fail: async (index: number, network = false) => {
      await act(async () => {
        if (network) requests[index].reject(new TypeError("offline fixture"));
        else requests[index].resolve(Response.json({ error: "unavailable" }, { status: 503 }));
        await tick();
      });
      await settled();
    },
    success: async (index: number, waitForRefresh = true) => {
      await act(async () => {
        const req = requests[index];
        if (req.method === "DELETE") { state.providers = []; req.resolve(new Response(null, { status: 204 })); }
        else { state.providers[0].models = [{ id: "current-model" }]; req.resolve(Response.json(state.providers[0])); }
        await tick();
      });
      if (waitForRefresh) await settled();
    },
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; toast.dismiss(); },
  };
}

test("the settings header settles after opening a provider and keeps the current unsaved-back action", async () => {
  const headers: (EditorHeader | null)[] = [];
  const ui = await setup(false, "en", header => headers.push(header));
  try {
    await ui.click(Array.from(document.querySelectorAll<HTMLButtonElement>('[role="listitem"] button')).find(button => button.textContent?.includes(profile.displayName))!);
    assert.equal(headers.at(-1)?.title, profile.displayName);
    const published = headers.length;
    await ui.render();
    assert.equal(headers.length, published, "a parent render must not publish the header again");

    const name = document.querySelector<HTMLInputElement>("#provider-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(name, "Edited");
      name.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    assert.equal(headers.at(-1)?.title, "Edited");
    await act(async () => headers.at(-1)!.onBack());
    assert.ok(document.querySelector('[role="alertdialog"]'));
    await ui.click(ui.byText("common.unsavedChanges.keepEditing", '[role="alertdialog"] button'));
    assert.equal(name.value, "Edited");
    await act(async () => headers.at(-1)!.onBack());
    await ui.click(ui.byText("common.unsavedChanges.discard", '[role="alertdialog"] button'));
    assert.equal(headers.at(-1), null);
    assert.equal(document.querySelector("#provider-name"), null);
  } finally { await ui.cleanup(); }
});

test("failed deletion keeps the confirmation, displays an error and refreshes actual state", async () => {
  const ui = await setup();
  try {
    await ui.openDelete(); await ui.confirmDelete(); await ui.fail(0);
    assert.ok(document.querySelector('[role="alertdialog"] [role="alert"]'));
    assert.ok(ui.calls.includes("GET /providers"));
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) for (const picker of [false, true]) for (const network of [false, true]) {
  test(`${locale}: ${picker ? "manual sync" : "delete"} ${network ? "network" : "API"} failure reports the action and supports explicit retry`, async () => {
    const ui = await setup(picker, locale);
    try {
      if (picker) { await ui.openPicker(); await ui.success(0); await ui.manualSync(); }
      else { await ui.openDelete(); await ui.confirmDelete(); }
      const index = ui.requests.length - 1;
      await ui.fail(index, network);
      assert.equal(ui.requests.length, index + 1, "mutations must not automatically retry");
      assert.deepEqual(ui.client.getQueryData(["providers"]), ui.state);
      if (picker) {
        assert.deepEqual(ui.messages(), [translate("provider.syncFailed")]);
        assert.equal(ui.sync().disabled, false); await ui.manualSync();
      } else {
        assert.equal(document.querySelector('[role="alertdialog"] [role="alert"]')?.textContent, translate("provider.deleteFailed"));
        assert.equal(ui.byText("common.retry").disabled, false); await ui.confirmDelete();
      }
      await ui.success(index + 1);
      assert.deepEqual(ui.client.getQueryData(["providers"]), ui.state);
      if (!picker) assert.equal(document.querySelector('[role="alertdialog"]'), null);
    } finally { await ui.cleanup(); }
  });
}

for (const picker of [false, true]) {
  test(`${picker ? "sync" : "delete"}: lost acknowledgement reconciles the committed state without repeating the write`, async () => {
    const ui = await setup(picker);
    try {
      if (picker) { await ui.openPicker(); await ui.success(0); await ui.manualSync(); ui.state.providers[0].models = [{ id: "committed-model" }]; }
      else { await ui.openDelete(); await ui.confirmDelete(); ui.state.providers = []; }
      const count = ui.requests.length;
      await ui.fail(count - 1, true);
      assert.equal(ui.requests.length, count);
      assert.deepEqual(ui.client.getQueryData(["providers"]), ui.state);
      if (picker) {
        assert.ok(document.querySelector('[data-model-option="fixture:committed-model"]'));
        assert.deepEqual(ui.messages(), [translate("provider.syncFailed")]);
      } else {
        assert.equal(document.querySelector('[role="alertdialog"]'), null);
        assert.equal(document.querySelector('[role="listitem"]'), null);
      }
    } finally { await ui.cleanup(); }
  });

  for (const writeFailed of [false, true]) {
    test(`${picker ? "sync" : "delete"}: failed read after ${writeFailed ? "failed" : "accepted"} write is visible and does not fabricate list data`, async () => {
      const ui = await setup(picker);
      try {
        if (picker) { await ui.openPicker(); await ui.success(0); await ui.manualSync(); }
        else { await ui.openDelete(); await ui.confirmDelete(); }
        const before = structuredClone(ui.client.getQueryData(["providers"]));
        ui.read(async () => { throw new TypeError("read unavailable"); });
        if (writeFailed) await ui.fail(ui.requests.length - 1); else await ui.success(ui.requests.length - 1);
        assert.deepEqual(ui.client.getQueryData(["providers"]), before);
        assert.equal(ui.messages().length, 1);
        assert.equal(ui.messages()[0], translate(picker && writeFailed ? "provider.syncFailed" : "provider.refreshFailed"));
        if (picker) assert.equal(ui.sync().disabled, false);
        else if (writeFailed) assert.ok(document.querySelector('[role="alertdialog"] [role="alert"]'));
        ui.read(async () => Response.json(ui.state));
        await act(async () => { await ui.client.invalidateQueries({ queryKey: ["providers"] }); });
        assert.deepEqual(ui.client.getQueryData(["providers"]), ui.state);
      } finally { await ui.cleanup(); }
    });
  }
}

test("automatic and manual sync share pending state through closing and remounting the picker", async () => {
  const ui = await setup(true);
  try {
    await ui.openPicker(); assert.equal(ui.sync().disabled, true);
    await ui.click(ui.sync()); assert.equal(ui.requests.length, 1);
    await ui.render(false); await ui.render(); await ui.openPicker();
    assert.equal(ui.sync().disabled, true); assert.equal(ui.requests.length, 1);
    await ui.fail(0); assert.equal(ui.sync().disabled, false); assert.deepEqual(ui.messages(), []);
    await act(async () => { ui.sync().click(); ui.sync().click(); await tick(); });
    assert.equal(ui.requests.length, 2, "same-tick repeated explicit sync is coalesced");
    await ui.success(1); assert.equal(ui.sync().disabled, false);
  } finally { await ui.cleanup(); }
});

test("delete waits for the canonical refresh and cannot dismiss or duplicate a pending request", async () => {
  const ui = await setup();
  let release!: (response: Response) => void;
  try {
    await ui.openDelete(); await ui.confirmDelete();
    await ui.confirmDelete(); assert.equal(ui.requests.length, 1);
    await ui.click(ui.byText("common.cancel", '[role="alertdialog"] button'));
    assert.ok(document.querySelector('[role="alertdialog"]'));
    ui.read(() => new Promise(resolve => { release = resolve; }));
    await ui.success(0, false);
    assert.ok(release); assert.equal(ui.byText("common.delete", '[role="alertdialog"] button').disabled, true);
    assert.ok(document.querySelector('[role="listitem"]'), "list stays canonical until refreshed");
    await act(async () => { release(Response.json(ui.state)); await tick(); });
    assert.equal(document.querySelector('[role="alertdialog"]'), null);
    assert.equal(document.querySelector('[role="listitem"]'), null);
  } finally { await ui.cleanup(); }
});

test("late sync response after navigation refreshes current catalog instead of restoring its POST snapshot", async () => {
  const ui = await setup(true);
  try {
    await ui.openPicker(); await ui.success(0); await ui.manualSync(); await ui.render(false);
    ui.state.providers[0].models = [{ id: "later-model" }];
    await act(async () => { ui.requests[1].resolve(Response.json(profile)); await tick(); });
    assert.deepEqual(ui.client.getQueryData(["providers"]), ui.state);
    assert.deepEqual(ui.messages(), []);
  } finally { await ui.cleanup(); }
});

test("manual synchronization failure is visible after a silent automatic failure", async () => {
  const ui = await setup(true);
  try {
    await ui.openPicker(); await ui.fail(0); assert.deepEqual(ui.messages(), []);
    await ui.manualSync(); await ui.fail(1);
    assert.equal(ui.messages().length, 1);
    assert.ok(ui.calls.includes("GET /providers"));
  } finally { await ui.cleanup(); }
});

test("returning to a closed Codex picker reports the latest login result and refreshes the connected account's models", async (t) => {
  const { OAuthReturnHandler } = await server.ssrLoadModule("/src/components/OAuthReturnHandler.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  const account = { id: "work", email: "work@example.test", signedIn: true, planEnabled: true };
  const state = { installed: true, active: account.id, accounts: [account], pending: false, notice: "connected" };
  const modelsKey = queryKeys.codexModels(account.id);
  client.setQueryData(queryKeys.codexAccount(), { ...state, active: "", accounts: [], pending: true });
  client.setQueryData(modelsKey, { models: [] });
  let accountStatus = 200;
  const read = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(new URL(url, "http://localhost").pathname, "/desktop/codex/account");
    return accountStatus === 200 ? Response.json(state) : Response.json({ error: "codex_unavailable" }, { status: accountStatus });
  });
  let returned!: (payload: OAuthReturnPayload) => void;
  const previous = window.puddingElectronDesktop;
  Object.assign(window, { puddingElectronDesktop: {
    onOAuthConnected(listener: typeof returned) { returned = listener; return () => {}; },
  } });
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(() => root.unmount());
    window.puddingElectronDesktop = previous;
    client.clear();
    toast.dismiss();
  });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(OAuthReturnHandler, { token: "test" }))));
  async function expectFeedback(type: string, key: string, email?: string) {
    const start = toast.getHistory().length;
    await act(async () => { returned({ kind: "codex" }); await tick(); });
    const messages = toast.getHistory().slice(start).map(({ type, title, description }) => [type, title, description]);
    assert.deepEqual(messages, [[type, translate(key), email]]);
  }

  await expectFeedback("success", "codex.connected", account.email);
  assert.deepEqual(client.getQueryData(queryKeys.codexAccount()), state);
  assert.equal(client.getQueryState(modelsKey)?.isInvalidated, true);
  account.planEnabled = false;
  await expectFeedback("info", "codex.planDisabled", account.email);
  account.planEnabled = true;
  state.notice = "cancelled";
  await expectFeedback("info", "codex.cancelled");
  state.notice = "login_failed";
  await expectFeedback("error", "codex.loginFailed");
  accountStatus = 503;
  await expectFeedback("error", "codex.unavailable");
  assert.equal(read.mock.callCount(), 5);
});

test("the paired Codex picker follows desktop login and reports a failed switch only once", async () => {
  const { ClientCapabilitiesContext, remoteCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
  const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
  const { configureRemoteAPIBase, initAPIBase } = await server.ssrLoadModule("/src/state/apiBase.ts");
  const personal = { id: "personal", email: "me@example.test", signedIn: true, planEnabled: true };
  const work = { ...personal, id: "work", email: "work@example.test" };
  const state = { installed: true, active: personal.id, pending: true, accounts: [personal, work] };
  const model = { id: "fixture", displayName: "Fixture", reasoningOptions: [], defaultReasoning: "" };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const originalFetch = globalThis.fetch;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const start = toast.getHistory().length;
  const messages = () => toast.getHistory().slice(start).flatMap(item => "title" in item ? [item.title] : []);
  const picker = () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
  const refresh = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.syncModels")}"]`)!;
  const status = () => document.querySelector('[role="dialog"] [role="status"]')?.textContent;
  const waitFor = async (condition: () => boolean, label: string) => {
    const deadline = Date.now() + 3000;
    while (!condition() && Date.now() < deadline) await act(tick);
    assert.ok(condition(), label);
  };
  let modelReads = 0;
  configureRemoteAPIBase("fixture");
  configureCookieAuthentication(true);
  globalThis.fetch = async (url, init) => {
    switch (new URL(String(url), "http://localhost").pathname) {
      case "/d/fixture/remote/models": return Response.json({ models: [] });
      case "/d/fixture/api/remote/models/antigravity": return Response.json({ status: "not_installed", models: [], audio: false, image: false, embeddedContext: false });
      case "/d/fixture/api/remote/codex/account": return Response.json(state);
      case "/d/fixture/api/remote/models/codex": modelReads++; return Response.json({ models: [model] });
      case "/d/fixture/api/remote/codex/account/select":
        assert.equal(init?.method, "POST");
        assert.deepEqual(JSON.parse(String(init?.body)), { id: work.id });
        state.accounts = [personal];
        return Response.json({ error: "codex_signed_out" }, { status: 409 });
      default: throw new Error("Unexpected request: " + url);
    }
  };
  try {
    const renderPicker = (allowLocalAgents: boolean) => act(async () => root.render(createElement(QueryClientProvider, { client },
      createElement(ClientCapabilitiesContext.Provider, { value: remoteCapabilities }, createElement(AppTooltipProvider, null,
        createElement(ModelReasoningPicker, { token: "", value: { provider: "local_agent:codex", model: model.id }, allowLocalAgents, reasoningValue: "", onReasoningChange() {} }))))));
    await renderPicker(false);
    assert.match(picker().getAttribute("aria-label") ?? "", /fixture/i, "a delegated model stays visible when local choices are hidden");
    await renderPicker(true);
    await act(() => picker().click());
    await waitFor(() => status() === translate("codex.waiting"), "waiting for desktop login");
    assert.equal(document.querySelector<HTMLButtonElement>("[data-codex-account-trigger]")?.disabled, true);
    assert.equal(document.querySelector("[data-codex-account] button"), null);
    await act(async () => { refresh().click(); await tick(); });
    assert.equal(modelReads, 0);

    state.pending = false;
    await act(() => refresh().click());
    const option = () => document.querySelector('[data-model-option="local_agent:codex:fixture"]');
    await waitFor(() => Boolean(option()), "models available after desktop login");
    await act(() => {
      document.querySelector("[data-codex-account-trigger]")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const workItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find(item => item.textContent === work.email);
    assert.ok(workItem);
    await act(() => workItem.click());
    await waitFor(() => document.querySelector("[data-codex-account-label]")?.textContent === personal.email, "refresh leaves the valid account selected");
    assert.ok(option());
    assert.equal(status(), undefined);
    await act(() => picker().click());
    assert.equal(document.querySelector('[role="dialog"]'), null);
    await act(() => picker().click());
    await waitFor(() => Boolean(option()), "reopening shows the active account's model");
    assert.equal(status(), undefined);
    assert.deepEqual(messages(), [translate("codex.reconnect")]);
  } finally {
    await act(async () => root.unmount());
    client.clear(); container.remove(); globalThis.fetch = originalFetch; toast.dismiss();
    configureCookieAuthentication(false); initAPIBase();
  }
});
