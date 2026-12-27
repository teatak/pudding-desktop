import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useState } from "react";
import type { ExecutionModel } from "../contracts/api.ts";
import type { OAuthReturnPayload } from "../src/lib/desktopBridge.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "self", "document", "navigator", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "NodeFilter", "Event", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(dom.window, "matchMedia", { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
dom.window.HTMLCanvasElement.prototype.getContext = () => null;
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { ProviderSettings } = await server.ssrLoadModule("/src/components/settings/ProviderSettings.tsx");
const { ModelReasoningPicker } = await server.ssrLoadModule("/src/components/ModelReasoningPicker.tsx");
const { readACPCatalogCache, writeACPCatalogCache } = await server.ssrLoadModule("/src/lib/acpCatalogCache.ts");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const configuredAgents = { agents: [{ id: "local_agent:antigravity", displayName: "Antigravity", command: "agy", args: ["acp"], enabled: true }] };
const profile = { id: "fixture", displayName: "Fixture provider", brand: "openrouter", protocol: "openai-compatible", baseURL: "http://localhost/v1", apiKeySet: true, models: [{ id: "fixture-model" }] };

test("Agent presets probe without saving, then allow disabling and deleting the exact configured CLI", async (t) => {
  const { AgentSettings } = await server.ssrLoadModule("/src/components/settings/AgentSettings.tsx");
  const { useModelDisplayNameStore, resolveModelDisplayName } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
  const { byKey } = useModelDisplayNameStore.getState();
  t.after(() => {
    useModelDisplayNameStore.setState({ byKey });
    localStorage.removeItem("pudding.modelDisplayNames");
  });
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const id = "local_agent:qoder-cn";
  const modelName = () => resolveModelDisplayName(useModelDisplayNameStore.getState().byKey, id, "auto");
  t.after(() => writeACPCatalogCache(id));
  const input = { command: "qoderclicn", args: ["--acp"], displayName: "Qoder CN", enabled: true, env: { QODER_MCP_LAZY: "1" } };
  const catalog = { status: "ready", models: [{ id: "auto", displayName: "Auto", reasoningOptions: [], defaultReasoning: "", canPlan: true, canExecute: true }],
    image: true, audio: false, embeddedContext: true, currentModelId: "auto", sessionRestore: "resume" };
  const operations: string[] = [];
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    writeText: async (text: string) => { copied.push(text); },
  } });
  t.after(() => { Reflect.deleteProperty(navigator, "clipboard"); });
  let agents: (typeof input & { id: string })[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const path = decodeURIComponent(new URL(url, "http://localhost").pathname);
    const op = (init.method ?? "GET") + " " + path;
    if (op === "GET /desktop/codex/account") return Response.json({ installed: false, active: "", accounts: [], pending: false });
    if (op === "GET /desktop/agents") return Response.json({ agents });
    operations.push(op);
    const body = init.body && JSON.parse(String(init.body));
    if (op === "POST /desktop/agent-test") {
      assert.deepEqual(body, input);
      return Response.json(catalog);
    }
    if (op === "DELETE /desktop/agents/" + id) {
      agents = [];
      return new Response(null, { status: 204 });
    }
    assert.ok(op === "POST /desktop/agents" || op === "PATCH /desktop/agents/" + id, op);
    agents = [{ ...body, id }];
    return Response.json(agents[0]);
  });
  const click = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    assert.ok(button, selector);
    await act(async () => { button.click(); await tick(); });
  };
  const closeDialog = () => act(async () => {
    document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
  });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(AgentSettings, { token: "token" })))));
  await act(tick);
  for (const [command, brand] of Object.entries({
    agy: "antigravity", "claude-agent-acp": "claude", copilot: "copilot", grok: "grok-build",
    kimi: "moonshot", opencode: "opencode", qwen: "qwen", qodercli: "qoder", qoderclicn: "qoder-cn",
  })) {
    assert.ok(container.querySelector(`[data-agent-preset="${command}"] [data-brand-icon="${brand}"]`), command);
  }
  await click('[data-agent-preset="qwen"]');
  assert.equal(document.querySelector('[data-agent-action="guide"]')?.getAttribute("aria-expanded"), "true");
  assert.equal(document.querySelector<HTMLInputElement>('[data-agent-field="command"]')?.value, "qwen");
  assert.equal(document.querySelector<HTMLTextAreaElement>('[data-agent-field="args"]')?.value, "--acp");
  assert.ok(document.querySelector("[data-agent-dialog]")?.textContent?.includes(
    translate("agents.interactiveLogin", { command: "qwen", prompt: "/auth" })));
  for (const command of ["qwen", "/auth"]) {
    await click(`[data-agent-dialog] button[aria-label="${translate("agents.copyCommand", { command })}"]`);
  }
  assert.deepEqual(copied, ["qwen", "/auth"]);
  await closeDialog();
  await click('[data-agent-preset="qoderclicn"]');
  assert.equal(document.querySelector<HTMLInputElement>('[data-agent-field="command"]')?.value, input.command);
  assert.equal(document.querySelector<HTMLTextAreaElement>('[data-agent-field="args"]')?.value, "--acp");
  await click(`[data-agent-dialog] button[aria-label="${translate("agents.copyCommand", { command: "qoderclicn login" })}"]`);
  assert.deepEqual(copied, ["qwen", "/auth", "qoderclicn login"]);
  assert.ok(document.querySelector(`[data-agent-dialog] button[aria-label="${translate("common.copied")}"]`));
  assert.deepEqual(operations, []);
  assert.equal(document.getElementById("QODER_MCP_LAZY")?.getAttribute("aria-checked"), "false");
  assert.equal(document.querySelector('[data-agent-field="threshold"]'), null);
  await click("#QODER_MCP_LAZY");
  await click('[data-agent-action="test"]');
  assert.deepEqual(operations, ["POST /desktop/agent-test"]);
  assert.deepEqual(Array.from(document.querySelectorAll("[data-agent-capability]"), node => node.getAttribute("data-agent-capability")),
    ["text", "image", "embeddedContext", "plan", "execute", "resume"]);
  assert.deepEqual(agents, []);
  assert.equal(modelName(), undefined, "probing an unsaved agent does not publish names");
  await click('[data-agent-action="save"]');
  assert.deepEqual(agents, [{ ...input, id }]);
  assert.equal(modelName(), catalog.models[0].displayName);
  assert.deepEqual(client.getQueryData(queryKeys.acpCatalog(id)), catalog);
  assert.deepEqual(readACPCatalogCache(id).catalog, catalog);
  const preset = (command: string) => document.querySelector<HTMLButtonElement>(`[data-agent-preset="${command}"]`)!;
  const checkPresets = async () => {
    await click('[data-agent-action="add"]');
    assert.equal(preset("qoderclicn").disabled, true);
    assert.ok(preset("qoderclicn").textContent?.includes(translate("agents.added")));
    assert.equal(preset("qodercli").disabled, false);
    await closeDialog();
  };
  await checkPresets();
  await click(`[data-agent-id="${id}"] [role="switch"]`);
  assert.deepEqual(agents, [{ ...input, id, enabled: false }]);
  assert.equal(client.getQueryData(queryKeys.acpCatalog(id)), undefined);
  assert.equal(readACPCatalogCache(id), undefined);
  await checkPresets();
  await click('[data-agent-action="delete"]');
  assert.equal(agents.length, 1);
  await click('[data-agent-action="confirm-delete"]');
  assert.deepEqual(agents, []);
  assert.deepEqual(operations, ["POST /desktop/agent-test", "POST /desktop/agents",
    "PATCH /desktop/agents/" + id, "DELETE /desktop/agents/" + id]);
  assert.equal(preset("qoderclicn").disabled, false);
});

test("Grok Build is available alongside a saved Cursor CLI and keeps their commands and guides separate", async (t) => {
  const { AgentDialog } = await server.ssrLoadModule("/src/components/settings/AgentSettings.tsx");
  const { agentCatalogIdentity } = await server.ssrLoadModule("/src/lib/modelCatalog.ts");
  const cursor = { id: "local_agent:cursor", command: "/opt/bin/cursor-agent", displayName: "My Cursor", args: ["acp", "--verbose"], enabled: true };
  const client = new QueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const render = (existing?: typeof cursor) => act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(AgentDialog, { key: existing?.id ?? "new", token: "token", agents: [cursor], existing, onClose() {} }))));
  const field = (name: string) => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-agent-field="${name}"]`)!.value;
  const open = t.mock.method(window, "open", () => null);
  const guide = () => document.querySelector<HTMLButtonElement>('[data-agent-action="guide"]')!;
  const install = () => document.querySelector<HTMLButtonElement>('[data-agent-action="install"]')!;

  await render();
  assert.equal(document.querySelector('[data-agent-preset="cursor-agent"]'), null);
  const grok = document.querySelector<HTMLButtonElement>('[data-agent-preset="grok"]')!;
  assert.equal(grok.disabled, false);
  await act(() => grok.click());
  assert.deepEqual(["name", "command", "args"].map(field), ["Grok Build", "grok", "agent\nstdio"]);
  assert.ok(document.querySelector("[data-agent-dialog]")?.textContent?.includes("grok login"));
  install().click();

  await render(cursor);
  assert.equal(agentCatalogIdentity(cursor).brand, "cursor");
  assert.deepEqual(["name", "command", "args"].map(field), [cursor.displayName, cursor.command, "acp\n--verbose"]);
  assert.equal(guide().getAttribute("aria-expanded"), "false");
  await act(() => guide().click());
  install().click();
  assert.deepEqual(open.mock.calls.map(call => call.arguments[0]), ["https://docs.grok.com/build/overview", "https://cursor.com/docs/cli/overview"]);
});

test("Windows Agent launchers keep their preset, settings and saved identity", async (t) => {
  const { AgentDialog } = await server.ssrLoadModule("/src/components/settings/AgentSettings.tsx");
  const { agentCatalogIdentity } = await server.ssrLoadModule("/src/lib/modelCatalog.ts");
  const shell = document.documentElement.dataset.shell;
  document.documentElement.dataset.shell = "electron-windows";
  t.after(() => {
    if (shell === undefined) delete document.documentElement.dataset.shell;
    else document.documentElement.dataset.shell = shell;
  });
  const saved = { id: "local_agent:acp_work", command: "C:\\用户\\Agent Tools\\QwEn.CmD", args: ["--acp"], displayName: "Work", enabled: true };
  const identity = agentCatalogIdentity(saved);
  assert.equal(identity.id, saved.id);
  assert.equal(identity.brand, "qwen");
  assert.deepEqual(identity.login, { command: "qwen", prompt: "/auth" });
  for (const [command, brand] of [["AGY.EXE", "antigravity"], ["QODERCLI.BAT", "qoder"], ["QoderCliCN", "qoder-cn"], ["copilot.cmd", "copilot"], ["qwen.cmd.exe", "Work"]]) {
    assert.equal(agentCatalogIdentity({ ...saved, command }).brand, brand, command);
  }
  const client = new QueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const render = (existing?: typeof saved) => act(async () => root.render(createElement(QueryClientProvider, { client },
    createElement(AgentDialog, { key: existing?.id ?? "new", token: "token", agents: [saved], existing, onClose() {} }))));
  await render();
  assert.equal(document.querySelector<HTMLButtonElement>('[data-agent-preset="qwen"]')?.disabled, true);
  await render(saved);
  assert.equal(document.querySelector<HTMLInputElement>('[data-agent-field="command"]')?.value, saved.command);
  assert.ok(document.querySelector('[data-agent-action="guide"]'));
  assert.ok(document.getElementById("QWEN_USAGE_STATISTICS_ENABLED"));
  document.documentElement.dataset.shell = "electron-mac";
  assert.equal(agentCatalogIdentity({ ...saved, command: "/usr/local/bin/QwEn" }).brand, saved.displayName);
});

test("an authentication failure reveals the saved Agent's login command without changing its launch settings", async (t) => {
  const { AgentDialog } = await server.ssrLoadModule("/src/components/settings/AgentSettings.tsx");
  const existing = { id: "local_agent:work", command: "/opt/bin/qoderclicn", args: ["--acp"], displayName: "Work", enabled: true };
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method + " " + new URL(url, "http://localhost").pathname);
    const body = JSON.parse(String(init.body));
    assert.equal(body.command, existing.command);
    assert.deepEqual(body.args, existing.args);
    return calls.length === 1
      ? Response.json({ error: "local_agent_auth_required" }, { status: 400 })
      : Response.json({ status: "ready", models: [{ id: "auto", displayName: "Auto", reasoningOptions: [], defaultReasoning: "" }],
          image: false, audio: false, embeddedContext: false });
  });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AgentDialog, {
    token: "token", agents: [existing], existing, onClose() {},
  }))));
  const expanded = () => document.querySelector('[data-agent-action="guide"]')?.getAttribute("aria-expanded");
  const verify = () => act(async () => {
    document.querySelector<HTMLButtonElement>('[data-agent-action="test"]')!.click();
    await tick();
  });
  assert.equal(expanded(), "false");
  await verify();
  assert.equal(expanded(), "true");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, translate("agents.login"));
  assert.ok(document.querySelector(`[data-agent-dialog] button[aria-label="${translate("agents.copyCommand", { command: "qoderclicn login" })}"]`));
  await verify();
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.ok(document.querySelector('[data-agent-capability="text"]'));
  assert.deepEqual(calls, ["POST /desktop/agent-test", "POST /desktop/agent-test"]);
});

test("adding an Agent preserves custom variables and selects the CLI current model even when listed second", async (t) => {
  const { AgentDialog } = await server.ssrLoadModule("/src/components/settings/AgentSettings.tsx");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const id = "local_agent:qoder-cn";
  t.after(() => writeACPCatalogCache(id));
  const initial = { command: "/opt/bin/qoderclicn", args: ["--acp"], displayName: "Qoder CN", enabled: true,
    env: { QODER_MCP_LAZY: "1", LANG: "en=x" } };
  const selected: string[][] = [];
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url, "http://localhost").pathname;
    calls.push(path);
    const body = JSON.parse(String(init.body));
    assert.deepEqual(body.env, { LANG: "en=x" });
    if (path === "/desktop/agents") return Response.json({ ...body, id });
    assert.equal(path, "/desktop/agent-test");
    return Response.json({ status: "ready", currentModelId: "second", sessionRestore: "history",
      models: ["first", "second"].map(id => ({ id, displayName: id, reasoningOptions: [], defaultReasoning: "" })),
      image: false, audio: false, embeddedContext: false });
  });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AgentDialog, {
    initial, agents: [], token: "token", onCreated: (...values: string[]) => selected.push(values), onClose() {},
  }))));
  assert.equal(document.getElementById("QODER_MCP_LAZY")?.getAttribute("aria-checked"), "true");
  assert.equal(document.querySelectorAll('[data-agent-field="env-key"]').length, 1);
  await act(() => document.getElementById("QODER_MCP_LAZY")!.click());
  for (const action of ["test", "save"]) {
    await act(async () => { document.querySelector<HTMLButtonElement>(`[data-agent-action="${action}"]`)!.click(); await tick(); });
    if (action === "test") assert.ok(document.querySelector('[data-agent-capability="history"]'));
  }
  assert.deepEqual(selected, [[id, "second"]]);
  assert.deepEqual(calls, ["/desktop/agent-test", "/desktop/agents"]);
});

test("Agent settings keep ACP separate and target the selected Codex registration even for matching emails", async (t) => {
  const { AgentSettings } = await server.ssrLoadModule("/src/components/settings/AgentSettings.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.agents(), configuredAgents);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const state = { installed: true, active: "personal", pending: false,
    accounts: ["personal", "work"].map(id => ({ id, email: "same@example.test", signedIn: true, planEnabled: true })) };
  const actions: [string, string | undefined][] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, "http://localhost").pathname;
    if (path === "/desktop/codex/account") return Response.json(state);
    assert.equal(init.method, "POST");
    assert.ok(path.startsWith("/desktop/codex/account/"), path);
    const name = path.split("/").at(-1)!;
    const { id } = JSON.parse(String(init.body));
    actions.push([name, id]);
    if (name === "select") state.active = id;
    if (name === "login") state.pending = true;
    if (name === "cancel") state.pending = false;
    if (name === "logout") state.accounts.find(row => row.id === id)!.signedIn = false;
    return Response.json({});
  });
  const click = async (action: string, id?: string) => {
    const selector = (id ? '[data-codex-id="' + id + '"] ' : "") + '[data-codex-action="' + action + '"]';
    const button = document.querySelector<HTMLButtonElement>(selector);
    assert.ok(button && !button.disabled, selector);
    await act(async () => { button.click(); await tick(); });
  };
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(AgentSettings, { token: "token" })))));
  await act(tick);
  assert.ok(container.querySelector('[data-agent-id="local_agent:antigravity"]'));
  const current = () => container.querySelector('[aria-current="true"]')?.closest("[data-codex-id]")?.getAttribute("data-codex-id");
  assert.equal(current(), "personal");
  assert.equal(container.querySelectorAll("[data-codex-id]").length, 2);
  await click("select", "work");
  assert.equal(current(), "work");
  await click("logout", "personal");
  assert.deepEqual(actions, [["select", "work"]]);
  await click("confirm-logout");
  assert.equal(current(), "work");
  await click("login", "personal");
  await click("cancel");
  const add = container.querySelector<HTMLButtonElement>('[data-codex-action="add"]')!;
  assert.equal(add.disabled, false);
  assert.equal(container.querySelector('[data-codex-action="cancel"]'), null);
  await click("add");
  assert.equal(add.getAttribute("aria-busy"), "true");
  assert.equal(add.disabled, true);
  assert.equal(container.querySelector('[role="status"]')?.textContent, translate("codex.waiting"));
  await click("cancel");
  assert.equal(add.getAttribute("aria-busy"), "false");
  assert.equal(add.disabled, false);
  assert.equal(container.querySelector('[data-codex-action="cancel"]'), null);
  assert.equal(current(), "work");
  assert.deepEqual(actions, [["select", "work"], ["logout", "personal"], ["login", "personal"],
    ["cancel", undefined], ["login", undefined], ["cancel", undefined]]);
  assert.deepEqual(client.getQueryData(queryKeys.agents()), configuredAgents);
});

test("the picker shows the right terminal or in-session login steps for each Agent", async (t) => {
  const { APIError } = await server.ssrLoadModule("/src/api/client.ts");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const client = new QueryClient();
  const qwen = { id: "local_agent:acp_qwen", displayName: "My Qwen", command: "/opt/bin/qwen", args: ["--acp"], enabled: true };
  const qoder = { ...qwen, id: "local_agent:qoder-cn", displayName: "Qoder CN", command: "qoderclicn" };
  client.setQueryData(queryKeys.agents(), { agents: [...configuredAgents.agents, qwen, qoder] });
  client.setQueryData(queryKeys.acpCatalog("local_agent:antigravity"), { status: "not_installed", models: [] });
  for (const agent of [qwen, qoder]) {
    await client.prefetchQuery({ queryKey: queryKeys.acpCatalog(agent.id), retry: false,
      queryFn: () => { throw new APIError(400, "local_agent_auth_required"); } });
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const open = t.mock.method(window, "open", () => null);
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(ModelReasoningPicker, { token: "", value: { provider: qwen.id }, reasoningValue: "", onReasoningChange() {} })))));
  await act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  const status = () => document.querySelector<HTMLElement>('[role="dialog"] [role="status"]')!;
  const select = (id: string) => act(() => document.querySelector<HTMLButtonElement>(`[data-model-source="${id}"]`)!.click());
  assert.ok(status().textContent?.includes(translate("agents.interactiveLogin", { command: "qwen", prompt: "/auth" })));
  await select(qoder.id);
  assert.ok(status().textContent?.includes(translate("picker.acpLogin", { agent: qoder.displayName, command: "qoderclicn login" })));
  await select(configuredAgents.agents[0].id);
  assert.ok(status().textContent?.includes("agy login"));
  status().querySelector("button")!.click();
  assert.equal(open.mock.calls[0].arguments[0], "https://antigravity.google/docs/getting-started/?tab=cli");
});

test("ACP model changes save immediately and discover effort options independently in the background", async t => {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useReasoningEffortPreferenceStore } = await server.ssrLoadModule("/src/state/reasoningEffortPreferenceStore.ts");
  const preferences = useReasoningEffortPreferenceStore.getState();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const provider = "local_agent:qoder-cn";
  t.after(() => writeACPCatalogCache(provider));
  const levels = ["high", "max", "low", "none"];
  const catalog = (currentModelId: string) => ({
    status: "ready", currentModelId, image: true, audio: false, embeddedContext: true,
    models: ["auto", "dfmodel", "fast", "offline"].map(id => ({
      id, displayName: id === "fast" ? "MiniMax-M4" : id, canPlan: true, canExecute: true, canSteer: true,
      defaultReasoning: ["dfmodel", "offline"].includes(id) && currentModelId === id ? "high" : "",
      reasoningOptions: ["dfmodel", "offline"].includes(id) && currentModelId === id ? levels.map(value => ({ value, name: value.toUpperCase() })) : [],
    })),
  });
  const agents = { agents: [{ id: provider, command: "qoderclicn", args: ["--acp"], displayName: "Qoder CN", enabled: true }] };
  client.setQueryData(queryKeys.agents(), agents);
  const updatedAt = Date.now() - 60_000;
  client.setQueryData(queryKeys.acpCatalog(provider), catalog("auto"), { updatedAt });
  client.setQueryData(queryKeys.providers(), { providers: [] });
  let slow = Promise.withResolvers<void>();
  let offline = true;
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const query = new URL(url, "http://localhost");
    if (query.pathname === "/desktop/codex/account") return Response.json({ installed: false, active: "", accounts: [], pending: false });
    assert.equal(query.pathname, "/desktop/acp-catalog");
    assert.equal(query.searchParams.get("provider"), provider);
    const model = query.searchParams.get("model")!;
    requests.push(model);
    if (model === "dfmodel") await slow.promise;
    if (model === "offline" && offline) return Response.json({ error: "local_agent_unavailable", detail: "probe failed" }, { status: 503 });
    return Response.json(catalog(model));
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear(); container.remove();
    for (const id of ["dfmodel", "fast", "offline"]) {
      const key = `${provider}:${id}`;
      preferences.setForModel(key, preferences.byModel[key] || "");
    }
    const executorKey = `execution:${provider}:offline`;
    preferences.setForModel(executorKey, preferences.byModel[executorKey] || "");
  });
  const changes: string[] = [];
  function Picker() {
    const [value, setValue] = useState({ provider, model: "auto" });
    const [effort, setEffort] = useState("");
    return createElement(ModelReasoningPicker, { token: "token", value, onChange: setValue, reasoningValue: effort,
      onReasoningChange: ({ model }: { model: string }, next: string) => {
        changes.push(`${model}:${next}`);
        setEffort(next);
        useReasoningEffortPreferenceStore.getState().setForModel(`${provider}:${model}`, next);
      },
    });
  }
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(Picker)))));
  const open = async () => {
    await act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
    await act(tick);
  };
  const option = (model: string) => document.querySelector<HTMLButtonElement>(`[data-model-option="${provider}:${model}"]`)!;
  const pick = async (model: string) => {
    assert.equal(option(model).disabled, false);
    await act(async () => { option(model).click(); });
    assert.equal(document.querySelector('[role="dialog"]'), null);
    await act(tick);
  };
  await open();
  assert.deepEqual(requests, []);
  assert.ok(option("fast").querySelector('[data-brand-icon="minimax"] svg'));
  assert.ok(option("auto").querySelector('[data-brand-icon="qoder-cn"] svg'));
  await pick("dfmodel");
  assert.deepEqual(changes, ["dfmodel:"]);
  assert.deepEqual(requests, ["dfmodel"]);
  const trigger = () => container.querySelector<HTMLElement>("[data-effort-trigger]");
  assert.equal(trigger(), null);
  await open();
  assert.equal(option("dfmodel").getAttribute("aria-current"), "true");
  assert.equal(option("dfmodel").getAttribute("aria-busy"), "true");
  await pick("fast");
  await act(async () => { slow.resolve(); await tick(); });
  assert.equal(trigger(), null);
  const snapshot = readACPCatalogCache(provider);
  assert.equal(snapshot.updatedAt, updatedAt, "looking up levels must not extend the lifetime of the model list");
  assert.deepEqual(snapshot.catalog.models, catalog("dfmodel").models);
  assert.ok(snapshot.catalog.checkedModels.includes("fast"));
  await open();
  assert.equal(option("fast").getAttribute("aria-current"), "true");
  await pick("dfmodel");
  assert.equal(trigger()?.dataset.effortLevel, "high");
  await act(() => trigger()!.click());
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button[aria-pressed]'));
  assert.deepEqual(buttons.map(b => b.textContent), ["none", "low", "high", "max"].map(value => translate(`provider.reasoningEffort.${value}`)));
  await act(() => buttons[0].click());
  assert.equal(trigger()?.dataset.effortLevel, "none");
  await open();
  await pick("fast");
  assert.equal(trigger(), null);
  await open();
  await pick("dfmodel");
  assert.deepEqual(requests, ["dfmodel", "fast"]);
  assert.deepEqual(changes, ["dfmodel:", "fast:", "dfmodel:high", "dfmodel:none", "fast:", "dfmodel:none"]);
  await open();
  await pick("offline");
  await open();
  assert.equal(option("offline").getAttribute("aria-current"), "true");
  assert.equal(document.querySelector('[role="dialog"] [role="status"]')?.textContent, "probe failed");
  assert.equal(trigger(), null);
  assert.equal(changes.at(-1), "offline:");
  offline = false;
  await act(async () => {
    document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.syncModels")}"]`)!.click();
    await tick();
  });
  assert.deepEqual(requests, ["dfmodel", "fast", "offline", "offline"]);
  assert.equal(document.querySelector('[role="dialog"] [role="status"]'), null);
  assert.equal(trigger()?.dataset.effortLevel, "high");
  await act(() => root.render(null));
  client.clear();
  client.setQueryData(queryKeys.agents(), agents);
  client.setQueryData(queryKeys.providers(), { providers: [] });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(Picker)))));
  await open();
  await pick("fast");
  assert.equal(trigger(), null);
  await open();
  await pick("dfmodel");
  assert.equal(trigger()?.dataset.effortLevel, "none");
  assert.equal(requests.length, 4, "restart restores both checked models, including the one without levels");

  // Reopening an existing conversation can hit a fresh provider cache for Auto.
  // The model must be immediately usable without clearing its saved effort.
  await act(() => root.render(null));
  const { useResolvedModelSelection } = await server.ssrLoadModule("/src/hooks/useResolvedModelSelection.ts");
  const { resolveReasoningEffortForSelection } = await server.ssrLoadModule("/src/lib/reasoningEffort.ts");
  const executionChanges: ExecutionModel[] = [];
  function SavedConversation() {
    const value = { provider, model: "dfmodel" };
    const { selection: model } = useResolvedModelSelection("token", value);
    const [executionValue, setExecutionValue] = useState<ExecutionModel>();
    return createElement(AppTooltipProvider, null,
      createElement("output", null, model && resolveReasoningEffortForSelection(model, "none")),
      createElement(ModelReasoningPicker, {
        token: "token", value, reasoningValue: "none", onReasoningChange() {},
        allowExecution: true, executionValue,
        onExecutionChange(next: ExecutionModel) { executionChanges.push(next); setExecutionValue(next); },
      }));
  }
  slow = Promise.withResolvers<void>();
  client.setQueryData(queryKeys.acpCatalog(provider), catalog("auto"));
  preferences.setForModel(`execution:${provider}:offline`, "low");
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(SavedConversation))));
  assert.equal(container.querySelector("output")?.textContent, "none");
  assert.equal(trigger(), null);
  await open();
  await act(() => document.querySelector<HTMLButtonElement>("[data-execution-picker]")!.click());
  await pick("offline");
  assert.deepEqual(executionChanges, [{ provider, model: "offline", reasoningEffort: "low" }]);
  assert.deepEqual(requests.slice(4), ["dfmodel", "offline"]);
  await act(async () => { slow.resolve(); await tick(); });
  assert.equal(container.querySelector("output")?.textContent, "none");
  assert.equal(trigger()?.dataset.effortLevel, "none");
  await open();
  assert.equal(document.querySelector("[data-execution-effort]")?.textContent, translate("provider.reasoningEffort.low"));
  assert.equal(executionChanges.length, 1);
});

test("a paired touch browser loads the ACP agent, effort and quota without refocusing the composer or using desktop configuration", async t => {
  const { ClientCapabilitiesContext, remoteCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
  const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
  const { configureRemoteAPIBase, initAPIBase } = await server.ssrLoadModule("/src/state/apiBase.ts");
  const provider = "local_agent:qoder-cn";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  configureRemoteAPIBase("fixture");
  configureCookieAuthentication(true);
  const empty = { status: "ready", image: true, audio: false, embeddedContext: false };
  const model = { id: "auto", displayName: "Private desktop model", reasoningOptions: [], defaultReasoning: "" };
  writeACPCatalogCache(provider, { ...empty, models: [model] });
  t.after(async () => {
    await act(() => root.unmount());
    client.clear(); container.remove(); writeACPCatalogCache(provider);
    configureCookieAuthentication(false); initAPIBase();
  });
  const lookups: string[] = [];
  const unexpected: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    assert.equal(init.credentials, "same-origin");
    if (pathname === "/d/fixture/remote/models") return Response.json({ models: [], agents: [{ id: provider, displayName: "Qoder CN" }] });
    if (pathname === "/d/fixture/api/remote/models/antigravity") return Response.json({ ...empty, status: "not_installed", models: [] });
    if (pathname === "/d/fixture/api/remote/models/acp" && searchParams.get("provider") === provider) {
      const currentModelId = searchParams.get("model") || "auto";
      lookups.push(currentModelId);
      return Response.json({ ...empty, currentModelId, models: [
        { ...model, displayName: "Auto" },
        { ...model, id: "flash", displayName: "Flash", defaultReasoning: currentModelId === "flash" ? "high" : "",
          reasoningOptions: currentModelId === "flash" ? ["low", "high"].map(value => ({ value, name: value })) : [] },
      ] });
    }
    if (pathname === "/d/fixture/api/remote/quota/acp" && searchParams.get("provider") === provider) {
      return Response.json({ credits: [{ kind: "plan", remaining: 5, total: 10 }] });
    }
    unexpected.push(url);
    return Response.json({}, { status: 403 });
  });
  const focusComposer = t.mock.fn();
  function Picker() {
    const [value, setValue] = useState({});
    return createElement(ModelReasoningPicker, { token: "", allowLocalAgents: "acp", value, onChange: setValue, onAfterClose: focusComposer, onReasoningChange() {} });
  }
  const waitFor = async (selector: string) => {
    const end = Date.now() + 3000;
    while (!document.querySelector(selector) && Date.now() < end) await act(tick);
    const item = document.querySelector<HTMLElement>(selector);
    assert.ok(item, selector);
    return item;
  };
  await act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(ClientCapabilitiesContext.Provider, { value: { ...remoteCapabilities, autoFocusComposer: false } }, createElement(AppTooltipProvider, null, createElement(Picker))))));
  await act(tick);
  assert.deepEqual(lookups, []);
  const open = () => act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  await open();
  const option = await waitFor(`[data-model-option="${provider}:flash"]`);
  await act(() => option.click());
  await waitFor("[data-effort-trigger]");
  await waitFor('button[aria-haspopup="dialog"][aria-expanded="false"]:focus');
  assert.equal(focusComposer.mock.callCount(), 0);
  assert.deepEqual(lookups, ["auto", "flash"]);
  assert.equal(readACPCatalogCache(provider).catalog.models[0].displayName, "Private desktop model");
  await open();
  const quota = await waitFor(`button[aria-label="${translate("picker.viewQuota")}"]`);
  await act(() => quota.click());
  const meter = await waitFor('[role="meter"]');
  assert.equal(meter.getAttribute("aria-valuenow"), "0.5");
  assert.deepEqual(unexpected, []);
});

test("ACP catalog shows stale levels immediately and refreshes only the reported model's levels", async t => {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const provider = "local_agent:fixture";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.agents(), { agents: [{ id: provider, command: "fixture", args: [], displayName: "Fixture", enabled: true }] });
  client.setQueryData(queryKeys.providers(), { providers: [] });
  const model = (id: string, level = "") => ({
    id, displayName: id, defaultReasoning: level, reasoningOptions: level ? [{ value: level, name: level }] : [],
  });
  const catalog = { status: "ready", currentModelId: "one", image: true, audio: false, embeddedContext: false };
  writeACPCatalogCache(provider, {
    ...catalog, currentModelId: "two", models: [model("one", "low"), model("two", "high"), model("removed")],
  }, Date.now() - 6 * 60_000);
  const pending = Promise.withResolvers<void>();
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const query = new URL(url, "http://localhost");
    if (query.pathname === "/desktop/codex/account") return Response.json({ installed: false, active: "", accounts: [], pending: false });
    assert.equal(query.pathname, "/desktop/acp-catalog");
    assert.equal(query.searchParams.get("provider"), provider);
    requests.push(query.searchParams.get("model")!);
    await pending.promise;
    if (requests.length === 2) return Response.json({ error: "local_agent_unavailable", detail: "offline" }, { status: 503 });
    return Response.json({ ...catalog, models: [model("one", requests.length === 1 ? "high" : ""), model("two"), model("new")] });
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear(); container.remove();
    writeACPCatalogCache(provider);
  });
  const effort = () => container.querySelector<HTMLElement>("[data-effort-trigger]")?.dataset.effortLevel;
  const refresh = () => act(async () => {
    document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.syncModels")}"]`)!.click();
    await tick();
  });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(ModelReasoningPicker, { token: "token", value: { provider, model: "one" }, reasoningValue: "", onReasoningChange() {} })))));
  await act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  assert.equal(effort(), "low");
  assert.deepEqual(requests, ["one"]);
  assert.ok(document.querySelector(`[data-model-option="${provider}:removed"]`));
  await act(async () => { pending.resolve(); await tick(); });
  assert.equal(effort(), "high");
  assert.equal(document.querySelector(`[data-model-option="${provider}:removed"]`), null);
  assert.ok(document.querySelector(`[data-model-option="${provider}:new"]`));
  const saved = readACPCatalogCache(provider);
  assert.deepEqual(saved.catalog.models, [model("one", "high"), model("two", "high"), model("new")]);
  await refresh();
  assert.equal(effort(), "high");
  assert.deepEqual(readACPCatalogCache(provider), saved, "a failed manual refresh must preserve the last good snapshot");
  await refresh();
  assert.deepEqual(requests, ["one", "one", "one"]);
  assert.equal(effort(), undefined);
  assert.deepEqual(readACPCatalogCache(provider).catalog.models, [model("one"), model("two", "high"), model("new")]);
});

test("a desktop picker restricted to Antigravity lets the user select its model alongside API profiles", async () => {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const client = new QueryClient();
  client.setQueryData(queryKeys.providers(), { providers: [profile] });
  client.setQueryData(queryKeys.agents(), configuredAgents);
  client.setQueryData(queryKeys.acpCatalog("local_agent:antigravity"), {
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

test("unsupported planning models let users pause an active handoff and preserve the paused executor", async (t) => {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useReasoningEffortPreferenceStore } = await server.ssrLoadModule("/src/state/reasoningEffortPreferenceStore.ts");
  const preferences = useReasoningEffortPreferenceStore.getState().byModel;
  const client = new QueryClient();
  const provider = "local_agent:antigravity";
  const flash = { id: "flash", displayName: "Flash", reasoningOptions: [], defaultReasoning: "", canPlan: true };
  const orchestrator = { id: "gemini-pro-orchestrator-neon", displayName: "Orchestrator (Neon)", reasoningOptions: [], defaultReasoning: "" };
  const pausedExecutor = { provider: profile.id, model: profile.models[0].id, reasoningEffort: "high", disabled: true as const };
  const changeExecution = t.mock.fn();
  client.setQueryData(queryKeys.providers(), { providers: [{ ...profile, models: [
    ...profile.models, { id: "text-only", capabilities: { tools: false } }, { id: "retired", unavailable: true },
  ] }] });
  client.setQueryData(queryKeys.agents(), configuredAgents);
  client.setQueryData(queryKeys.acpCatalog("local_agent:antigravity"), {
    status: "ready", image: true, audio: false, embeddedContext: false, models: [flash, orchestrator],
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
    container.remove();
    useReasoningEffortPreferenceStore.setState({ byModel: preferences });
  });

  function Fixture() {
    const [value, onChange] = useState({ provider, model: flash.id });
    const [executionValue, setExecutionValue] = useState<ExecutionModel>(pausedExecutor);
    return createElement(ModelReasoningPicker, {
      token: "", allowLocalAgents: "antigravity", allowExecution: true, value, onChange,
      executionValue, onExecutionChange(next: ExecutionModel) { changeExecution(next); setExecutionValue(next); },
      reasoningValue: "", onReasoningChange() {},
    });
  }

  const openPicker = () => act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  const pick = async (id: string) => {
    const option = document.querySelector<HTMLButtonElement>(`[data-model-option="${provider}:${id}"]`);
    assert.equal(option?.disabled, false);
    await act(() => option!.click());
    await openPicker();
  };
  const footer = () => document.querySelector("[data-execution-actions]")!;
  const executionPicker = () => footer().querySelector<HTMLButtonElement>("[data-execution-picker]");
  const toggle = () => footer().querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${translate("picker.executor")}"]`);

  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(Fixture)))));
  await openPicker();
  assert.equal(executionPicker()?.disabled, false);
  assert.equal(toggle()?.getAttribute("aria-checked"), "false");

  await pick(orchestrator.id);
  assert.equal(footer().querySelector('[role="status"]')?.textContent, translate("picker.handoffUnsupported"));
  assert.equal(footer().querySelector("button, [tabindex]"), null);
  assert.equal(changeExecution.mock.callCount(), 0);

  await pick(flash.id);
  assert.equal(footer().querySelector('[role="status"]'), null);
  assert.equal(executionPicker()?.disabled, false);
  assert.equal(toggle()?.disabled, false);
  assert.equal(toggle()?.getAttribute("aria-checked"), "false");
  await act(() => toggle()!.click());
  assert.deepEqual(changeExecution.mock.calls.map(call => call.arguments), [[{ ...pausedExecutor, disabled: undefined }]]);
  assert.ok(document.querySelector(`[data-model-option="${provider}:${flash.id}"]`));
  assert.equal(document.querySelector(`[data-model-option="${provider}:${orchestrator.id}"]`), null);

  await act(() => executionPicker()!.click());
  assert.ok(document.querySelector('[data-model-option="fixture:fixture-model"]'));
  assert.equal(document.querySelector('[data-model-option="fixture:text-only"]'), null);
  const retired = document.querySelector<HTMLButtonElement>('[data-model-option="fixture:retired"]');
  assert.equal(retired?.disabled, true);
  assert.ok(retired?.textContent?.includes(translate("models.unavailable")));
  await act(() => footer().querySelector<HTMLButtonElement>("[data-execution-back]")!.click());

  // A catalog refresh can revoke the current planner's capability mid-conversation.
  await act(async () => {
    client.setQueryData(queryKeys.acpCatalog("local_agent:antigravity"), {
      status: "ready", image: true, audio: false, embeddedContext: false, models: [{ ...flash, canPlan: false }, orchestrator],
    });
    await tick();
  });
  assert.equal(footer().querySelector('[role="status"]')?.textContent, translate("picker.handoffUnsupported"));
  assert.equal(document.querySelector("[data-model-option]"), null);
  assert.equal(document.querySelector('[role="dialog"] [role="status"]')?.textContent, translate("picker.orchestrationPairs"));
  assert.equal(executionPicker(), null);
  assert.equal(toggle()?.getAttribute("aria-checked"), "true");
  await act(() => toggle()!.click());
  assert.deepEqual(changeExecution.mock.calls[1].arguments, [pausedExecutor]);
  assert.equal(toggle(), null);
  await pick(orchestrator.id);
  await act(async () => {
    client.setQueryData(queryKeys.acpCatalog(provider), {
      status: "ready", image: true, audio: false, embeddedContext: false, models: [flash],
    });
    await tick();
  });
  assert.equal(footer().querySelector('[role="status"]')?.textContent,
    `${translate("picker.planner")} · ${translate("models.unavailable")}`);
});

test("the executor effort is visible and editable while handoff is off", async (t) => {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useReasoningEffortPreferenceStore } = await server.ssrLoadModule("/src/state/reasoningEffortPreferenceStore.ts");
  const preferences = useReasoningEffortPreferenceStore.getState();
  const executor = { provider: profile.id, model: "fixture-executor", reasoningEffort: "max" };
  const preferenceKey = `execution:${executor.provider}:${executor.model}`;
  const changeExecution = t.mock.fn<(next: ExecutionModel) => void>();
  const changePlanningEffort = t.mock.fn();
  const client = new QueryClient();
  client.setQueryData(queryKeys.providers(), { providers: [{ ...profile, models: [...profile.models, { id: executor.model }] }] });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
    container.remove();
    preferences.setForModel(preferenceKey, preferences.byModel[preferenceKey] || "");
  });

  function Fixture() {
    const [executionValue, setExecutionValue] = useState<ExecutionModel>(executor);
    return createElement(ModelReasoningPicker, {
      token: "", allowLocalAgents: false, allowExecution: true,
      value: { provider: profile.id, model: profile.models[0].id },
      reasoningValue: "low", onReasoningChange: changePlanningEffort,
      executionValue, onExecutionChange(next: ExecutionModel) {
        changeExecution(next);
        setExecutionValue(next);
      },
    });
  }

  const toggle = () => document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${translate("picker.executor")}"]`)!;
  const effortLabel = (effort: string) => translate(`provider.reasoningEffort.${effort}`);
  const button = (name: string) => document.querySelector<HTMLButtonElement>(`[role="dialog"] button[aria-label="${name}"]`)!;
  const effortButton = (effort: string) => button(`${translate("picker.executor")} · ${translate("provider.reasoningEffort")} · ${effortLabel(effort)}`);
  const back = () => act(() => document.querySelector<HTMLButtonElement>("[data-execution-back]")!.click());
  const assertFooter = (effort: string, enabled: boolean) => {
    assert.equal(document.querySelector("[data-execution-picker]")?.textContent, `${translate("picker.executor")}Fixture Executor`);
    assert.equal(effortButton(effort)?.textContent, effortLabel(effort));
    assert.equal(toggle()?.getAttribute("aria-checked"), String(enabled));
  };

  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(Fixture)))));
  await act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  assertFooter("max", true);
  await act(() => toggle().click());
  assertFooter("max", false);

  await act(() => effortButton("max").click());
  await act(() => button(effortLabel("high")).click());
  await back();
  assertFooter("high", false);

  await act(() => effortButton("high").click());
  await act(() => button(translate("provider.reasoningEffort.reset")).click());
  await back();
  assertFooter("medium", false);
  await act(() => toggle().click());
  assertFooter("medium", true);

  assert.deepEqual(changeExecution.mock.calls.map(call => call.arguments[0]), [
    { ...executor, disabled: true },
    { ...executor, disabled: true, reasoningEffort: "high" },
    { ...executor, disabled: true, reasoningEffort: "medium" },
    { ...executor, disabled: undefined, reasoningEffort: "medium" },
  ]);
  assert.equal(changePlanningEffort.mock.callCount(), 0);
});

const antigravityPreview = {
  status: "ready", image: true, audio: true, embeddedContext: false,
  models: [{ id: "current", displayName: "Gemini Neon", defaultReasoning: "low", canSteer: true,
    reasoningOptions: ["low", "high", "xhigh"].map(value => ({ value, name: value })) }],
};

for (const remote of [false, true]) test(`${remote ? "paired" : "desktop"} Antigravity refresh preserves the selection and reports a failed refresh`, async (t) => {
  const provider = configuredAgents.agents[0].id;
  writeACPCatalogCache(provider, antigravityPreview);
  t.after(() => writeACPCatalogCache(provider));
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { ClientCapabilitiesContext, remoteCapabilities, desktopCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
  const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
  const { configureRemoteAPIBase, initAPIBase } = await server.ssrLoadModule("/src/state/apiBase.ts");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  if (remote) {
    configureRemoteAPIBase("fixture");
    configureCookieAuthentication(true);
  } else {
    client.setQueryData(queryKeys.agents(), configuredAgents);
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
    const { pathname: path, searchParams } = new URL(url, "http://localhost");
    if (remote && path === "/d/fixture/remote/models") return new Promise<Response>(resolve => { finishProviders = resolve; });
    assert.equal(path, remote ? "/d/fixture/api/remote/models/antigravity" : "/desktop/acp-catalog");
    if (!remote) assert.deepEqual([...searchParams], [["provider", "local_agent:antigravity"]]);
    catalogRequests++;
    return new Promise<Response>(resolve => { finishRequest = resolve; });
  });
  const reply = (response: Response) => act(async () => { finishRequest(response); await tick(); });
  const catalog = (...ids: string[]) => Response.json({
    status: "ready", image: true, audio: false, embeddedContext: false, sessionRestore: "resume",
    models: ids.map(id => ({ id, displayName: id, reasoningOptions: [], defaultReasoning: "" })),
  });
  const option = (id: string) => document.querySelector<HTMLButtonElement>(`[data-model-option="local_agent:antigravity:${id}"]`);
  const status = () => document.querySelector('[role="dialog"] [role="status"]')?.textContent;
  const refresh = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.syncModels")}"]`)!;

  await act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(ClientCapabilitiesContext.Provider, { value: remote ? remoteCapabilities : desktopCapabilities }, createElement(AppTooltipProvider, null,
      createElement(ModelReasoningPicker, { token: remote ? "" : "test", allowLocalAgents: "antigravity",
        value: { provider: "local_agent:antigravity", model: "current" }, reasoningValue: "", onReasoningChange() {} }))))));
  const effort = () => container.querySelector<HTMLElement>("[data-effort-trigger]")?.dataset.effortLevel;
  assert.equal(effort(), remote ? undefined : "low");
  assert.equal(catalogRequests, 1, "a fresh desktop snapshot must not suppress discovery");
  await act(() => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  assert.equal(status(), translate(remote ? "common.loading" : "picker.agentLoading"));
  await reply(catalog("current", "previous"));
  assert.equal(effort(), undefined);
  assert.equal(readACPCatalogCache(provider).catalog.audio, remote, "only desktop discovery can update the desktop snapshot");
  const current = option("current");
  assert.equal(current?.getAttribute("aria-current"), "true", "ready Agent models are visible even while API models are loading");
  if (remote) await act(async () => { finishProviders(Response.json({ models: [] })); await tick(); });
  assert.ok(!document.querySelector(`[data-model-profile-header] button[aria-label="${translate("agents.capabilities")}"]`));

  await act(async () => { refresh().click(); refresh().click(); await tick(); });
  assert.equal(catalogRequests, 2, "the initial load and one refresh each issue one request");
  assert.equal(refresh().disabled, true);
  assert.equal(status(), undefined);
  assert.ok(option("current") === current, "refresh keeps the selected model mounted");
  assert.equal(option("previous")?.disabled, false);

  await reply(Response.json(remote ? { error: "local_agent_unavailable" } : { error: "local_agent_unavailable", detail: "catalog unavailable" }, { status: 503 }));
  assert.equal(status(), remote ? translate("picker.modelsRefreshFailed") : "catalog unavailable");
  assert.ok(option("current") === current, "a failed refresh keeps the selected model mounted");
  await act(async () => { refresh().click(); await tick(); });
  assert.equal(option("previous")?.disabled, false);
  await reply(catalog("current", "new"));
  assert.ok(!option("previous"));
  assert.ok(option("new"));
  assert.equal(option("current")?.getAttribute("aria-current"), "true");
  assert.equal(status(), undefined);
});

test("Qoder shows exact empty and full balances only at the endpoints", async (t) => {
  const { AgentQuota } = await server.ssrLoadModule("/src/components/AgentQuota.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const provider = "local_agent:qoder-cn";
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const update = (remaining: number) => client.setQueryData(queryKeys.localAgentQuota(provider), {
    credits: [{ kind: "plan", remaining, total: 3000 }],
  });
  update(0);
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(AgentQuota, { token: "test", provider, remote: false })))));
  await act(() => container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.viewQuota")}"]`)!.click());
  for (const [remaining, percent] of [[0, "0%"], [1, "<0.1%"], [3, "0.1%"], [2997, "99.9%"], [2999, ">99.9%"], [3000, "100%"]] as const) {
    await act(async () => { update(remaining); await tick(); });
    const meter = document.querySelector(`[role="meter"][aria-label="${translate("picker.quotaPlan")}"]`)!;
    assert.equal(meter.getAttribute("aria-valuetext"), translate("picker.quotaRemaining", { percent }));
    assert.equal(Number(meter.getAttribute("aria-valuenow")), remaining / 3000);
  }
});

test("retrying a failed quota request replaces the error with progress and then the balance", async t => {
  const { AgentQuota } = await server.ssrLoadModule("/src/components/AgentQuota.tsx");
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  const retry = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (url: string) => new URL(url, "http://localhost").searchParams.has("refresh")
    ? retry.promise : Response.json({ error: "local_agent_quota_unavailable" }, { status: 503 }));
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(AgentQuota, { token: "test", provider: "local_agent:antigravity", remote: false })))));
  const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.viewQuota")}"]`)!;
  await act(async () => { trigger.click(); await tick(); });
  const dialog = document.querySelector(`[role="dialog"][aria-label="${translate("picker.quotaAccount")}"]`)!;
  assert.ok(dialog.querySelector('[role="alert"]'));
  const refresh = dialog.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.quotaRefresh")}"]`)!;
  await act(async () => { refresh.click(); await tick(); });
  assert.equal(refresh.disabled, true);
  assert.ok(dialog.querySelector('[role="status"]'));
  assert.equal(dialog.querySelector('[role="alert"]'), null);
  await act(async () => {
    retry.resolve(Response.json({ groups: [{ name: "Gemini", windows: [{ window: "5h", remainingFraction: 0.5 }] }] }));
    await tick();
  });
  assert.equal(dialog.querySelector('[role="meter"]')?.getAttribute("aria-valuenow"), "0.5");
  assert.equal(dialog.querySelector('[role="alert"], [role="status"]'), null);
  assert.equal(refresh.disabled, false);
});

test("remote Antigravity quota opens the native popover over the remote API instead of window.open", async (t) => {
  const { AgentQuota } = await server.ssrLoadModule("/src/components/AgentQuota.tsx");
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
      groups: [{ name: "Gemini", windows: [{ window: "5h", remainingFraction: 0.8 }, { window: "weekly", remainingFraction: 0.001 }] }],
    }));
  });

  await act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(AppTooltipProvider, null,
      createElement(AgentQuota, { token: "", provider: "local_agent:antigravity", remote: true })))));
  const trigger = container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.viewQuota")}"]`)!;
  assert.ok(trigger, "remote quota trigger should render a button, not an external link");
  await act(async () => { trigger.click(); await tick(); });
  assert.equal(openedExternal, 0, "remote quota must not open a blank external tab");
  assert.deepEqual(quotaPaths, ["/d/fixture/api/remote/quota/antigravity"]);
  const dialog = document.querySelector(`[aria-label="${translate("picker.quotaAccount")}"]`);
  assert.ok(dialog?.textContent?.includes("Gemini"));
  assert.ok(dialog?.textContent?.includes(translate("picker.quotaRemaining", { percent: "<1%" })));

  const refreshBtn = dialog!.querySelector<HTMLButtonElement>(`button[aria-label="${translate("picker.quotaRefresh")}"]`)!;
  await act(async () => { refreshBtn.click(); await tick(); });
  assert.deepEqual(quotaPaths, ["/d/fixture/api/remote/quota/antigravity", "/d/fixture/api/remote/quota/antigravity?refresh=1"]);
});

async function setupVoiceDraft(t: TestContext, { codex = false, waitForCreation, waitForApproval, waitForCatalog }: {
  codex?: boolean; waitForCreation?: Promise<void>; waitForApproval?: Promise<void>; waitForCatalog?: Promise<void>;
} = {}) {
  const { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } = await import("@tanstack/react-router");
  const { ChatPane } = await server.ssrLoadModule("/src/components/ChatPane.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useDraftStore, defaultDraftKey, emptyDraftContent } = await server.ssrLoadModule("/src/state/draftStore.ts");
  const { useReasoningEffortPreferenceStore } = await server.ssrLoadModule("/src/state/reasoningEffortPreferenceStore.ts");
  const previous = useDraftStore.getState();
  const preferences = useReasoningEffortPreferenceStore.getState();
  const model = codex ? { provider: "local_agent:codex", model: "fixture" } : { provider: profile.id, model: profile.models[0].id };
  const executionModel = codex ? undefined : { ...model, disabled: true };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  if (codex) {
    const account = { id: "personal", email: "me@example.test", signedIn: true, planEnabled: true };
    client.setQueryData(queryKeys.codexAccount(), { installed: true, active: account.id, accounts: [account] });
    client.setQueryData(queryKeys.codexModels(account.id), { models: [{ id: model.model, displayName: "Fixture", reasoningOptions: [], defaultReasoning: "", canPlan: true, canExecute: true }] });
  }
  client.setQueryData(queryKeys.agents(), { agents: [] });
  client.setQueryData(queryKeys.providers(), { providers: [profile] });
  client.setQueryData(queryKeys.starterPrompts(), { items: [] });
  client.setQueryData(queryKeys.userMessages(), { items: [] });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear(); container.remove(); toast.dismiss();
    useDraftStore.setState(previous);
    useReasoningEffortPreferenceStore.setState(preferences);
  });
  useDraftStore.setState({ model, drafts: { [defaultDraftKey]: { ...emptyDraftContent, text: "unsent", executionModel } } });
  const now = new Date().toISOString();
  const session = { id: "voice", title: "", ...model, executionModel, activeMode: "code", modeLease: "session", approvalMode: "auto",
    pinned: false, pinnedOrder: 0, running: false, backgroundProcessCount: 0, createdAt: now, updatedAt: now, lastActivityAt: now };
  const runtime = Promise.withResolvers<void>();
  let bindings = { inputOwner: "", inputMode: "" };
  const audio = { failStart: false, failEffort: false, bindingReads: 0 };
  const projects: string[] = [];
  const executors: (ExecutionModel | undefined)[] = [];
  const approvalModes: string[] = [];
  const changes: boolean[] = [];
  const deleted: string[] = [];
  const patches: { path: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url, "http://localhost").pathname;
    if (path === "/desktop/codex/models" && waitForCatalog) {
      assert.equal(new URL(url, "http://localhost").searchParams.get("account"), "work");
      await waitForCatalog;
      return Response.json(client.getQueryData(queryKeys.codexModels("personal")));
    }
    if (path === "/settings/audio/runtime") {
      await runtime.promise;
      return Response.json({ ok: true, installed: true, running: false, state: "ready", release: "", profile: "", platformKey: "", required: [], missing: [] });
    }
    if (path === "/sessions") {
      const { projectID, executionModel, approvalMode } = JSON.parse(String(init.body));
      projects.push(projectID);
      executors.push(executionModel);
      approvalModes.push(approvalMode);
      await waitForCreation;
      session.id = `voice-${projectID}`;
      return Response.json({ ...session, projectID, executionModel, approvalMode });
    }
    const sessionPath = `/sessions/${session.id}`;
    if (path === sessionPath && init.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patches.push({ path, body });
      if (body.reasoningEffort && audio.failEffort) return Response.json({ error: "unavailable" }, { status: 503 });
      const response = Response.json({ ...session, ...body });
      if (body.approvalMode || body.approvalModel) await waitForApproval;
      return response;
    }
    if (path === sessionPath && init.method === "DELETE") {
      deleted.push(path);
      bindings = { inputOwner: "", inputMode: "" };
      return new Response(null, { status: 204 });
    }
    if (path === `${sessionPath}/audio/input`) {
      const { enabled, mode } = JSON.parse(String(init.body));
      changes.push(enabled);
      if (enabled && audio.failStart) return Response.json({ error: "audio_binding_failed" }, { status: 500 });
      bindings = enabled ? { inputOwner: session.id, inputMode: mode } : { inputOwner: "", inputMode: "" };
      return Response.json({ ok: true, bindings });
    }
    assert.equal(path, `${sessionPath}/audio/bindings`);
    audio.bindingReads++;
    return Response.json({ bindings });
  });
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/"] }) });
  const renderContent = (content: React.ReactNode) => act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(RouterContextProvider, { router }, content)))));
  const render = (projectID?: string) => renderContent(projectID ? createElement(ChatPane, {
    token: "", role: "primary", draftActive: true, draftProjectID: projectID,
  }) : null);
  await render("a");
  const picker = () => container.querySelector<HTMLButtonElement>(`button[aria-label^="${translate("session.model")}:"]`)!;
  const microphone = (active: boolean) => container.querySelector<HTMLButtonElement>(`button[aria-label="${translate(active ? "voice.inputASROn" : "voice.inputASROff")}"]`)!;
  return { client, router, session, container, render, renderContent, picker, microphone, runtime, audio, projects, executors, approvalModes, changes, deleted, patches };
}

for (const codex of [true, false]) {
  test(`the first ${codex ? "Codex" : "delegated"} voice turn keeps unsent text and leaves the next project in single-model mode`, async (t) => {
    const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
    const { useDraftStore, defaultDraftKey } = await server.ssrLoadModule("/src/state/draftStore.ts");
    const { container, render, router, microphone, runtime, deleted, executors, projects } = await setupVoiceDraft(t, { codex });
    t.after(() => useOverlayStore.getState().clearSession("voice-a"));
    const executor = codex ? undefined : { provider: profile.id, model: profile.models[0].id };
    if (executor) await act(() => useDraftStore.getState().setExecutionModel(defaultDraftKey, executor));
    runtime.resolve();
    await act(async () => { microphone(false).click(); await tick(); });
    await act(async () => {
      useOverlayStore.getState().applyEvent({ kind: "turn.started", seq: 1, sessionID: "voice-a", turnID: "first", clientMessageID: "spoken", text: "hello" });
      await tick();
    });
    assert.equal(new URLSearchParams(router.history.location.search).get("session"), "voice-a");
    await render();
    await render("b");
    assert.deepEqual(deleted, []);
    assert.equal(container.querySelector("textarea")?.value, "unsent");
    await act(async () => { microphone(false).click(); await tick(); });
    assert.deepEqual(projects, ["a", "b"]);
    assert.deepEqual(executors, [executor, undefined]);
  });
}

for (const { name, project, localExecutor } of [
  { name: "a project conversation after a Puddy task", project: true, localExecutor: false },
  { name: "a non-project conversation with a local planner", project: false, localExecutor: false },
  { name: "a non-project conversation with a local executor", project: false, localExecutor: true },
]) {
  test(`${name} can view and re-enable its executor`, async (t) => {
    const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
    const { session, picker, renderContent, patches } = await setupVoiceDraft(t, { codex: true });
    const api = { provider: profile.id, model: profile.models[0].id };
    const executor = localExecutor ? { provider: session.provider, model: session.model } : api;
    const target = {
      ...session,
      ...(project && { projectID: "a", assistantSessionID: "puddy", assistantTaskActive: false }),
      ...(localExecutor && { ...api, reasoningModelKey: `${api.provider}:${api.model}`, reasoningEffort: "medium" }),
    };
    const render = (disabled: boolean, parentSessionID?: string) => renderContent(createElement(Composer, {
      token: "", session: { ...target, executionModel: { ...executor, disabled } }, parentSessionID,
    }));
    await render(false);
    assert.ok(picker().querySelector("[data-orchestration]"));
    await render(true);
    assert.equal(picker().querySelector("[data-orchestration]"), null);
    await act(() => picker().click());
    const toggle = document.querySelector<HTMLButtonElement>('[data-execution-actions] [role="switch"]');
    assert.equal(toggle?.getAttribute("aria-checked"), "false");
    await act(async () => { toggle!.click(); await tick(); });
    const expectedExecutor = localExecutor ? { ...executor, codexAccountID: "personal" } : executor;
    assert.deepEqual(patches, [{ path: `/sessions/${session.id}`, body: { executionModel: expectedExecutor } }]);
    await render(false, "parent");
    assert.equal(picker().querySelector("[data-orchestration]"), null);
  });
}

test("the composer offers queued guidance only to capable ACP agents and retains AGY and Codex guidance", async (t) => {
  const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const { client, session, renderContent, container } = await setupVoiceDraft(t, { codex: true });
  const sessionID = session.id;
  const provider = "local_agent:acp_custom";
  const agy = "local_agent:antigravity";
  client.setQueryData(queryKeys.agents(), { agents: [provider, agy].map(id => ({
    id, displayName: id, command: "fixture", args: ["acp"], enabled: true,
  })) });
  client.setQueryData(queryKeys.queuedInputs(sessionID), { queuedInputs: [
    { sessionID, clientMessageID: "next", text: "Next step", status: "queued" },
  ] });
  useOverlayStore.getState().applyEvent({ kind: "turn.started", seq: 1, sessionID, turnID: "active", clientMessageID: "first" });
  t.after(() => useOverlayStore.getState().clearSession(sessionID));
  const render = (id: string) => renderContent(createElement(Composer, { token: "", session: { ...session, provider: id, running: true } }));
  const guide = () => container.querySelector(`button[aria-label="${translate("transcript.guideQueued")}"]`);
  await render(provider);
  assert.ok(container.querySelector('[data-queued-input="next"]'));
  assert.equal(guide(), null);
  for (const canSteer of [true, false]) {
    await act(async () => {
      client.setQueryData(queryKeys.acpCatalog(provider), { status: "ready", models: [
        { id: session.model, displayName: "Fixture", reasoningOptions: [], defaultReasoning: "", canSteer },
      ] });
      await tick();
    });
    assert.equal(Boolean(guide()), canSteer);
  }
  for (const id of [agy, "local_agent:codex"]) {
    await render(id);
    assert.ok(guide(), id);
  }
});

test("Antigravity previews effort and audio during both startup queries without enabling unverified actions", async t => {
  const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
  const { useReasoningEffortPreferenceStore } = await server.ssrLoadModule("/src/state/reasoningEffortPreferenceStore.ts");
  const { client, session, container, render, renderContent, patches, changes } = await setupVoiceDraft(t);
  const provider = configuredAgents.agents[0].id;
  const model = antigravityPreview.models[0].id;
  const key = `${provider}:${model}`;
  writeACPCatalogCache(provider, antigravityPreview);
  t.after(() => writeACPCatalogCache(provider));
  await render();
  useDraftStore.getState().setModel({ provider, model });
  useReasoningEffortPreferenceStore.setState({ byModel: { [key]: "high" } });
  const raw = () => container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("voice.inputRawOff")}"]`);
  const effort = () => container.querySelector<HTMLElement>("[data-effort-trigger]");
  for (const existing of [false, true]) {
    client.removeQueries({ queryKey: queryKeys.agents() });
    client.removeQueries({ queryKey: queryKeys.acpCatalog(provider) });
    if (existing) await renderContent(createElement(Composer, { token: "", session: {
      ...session, provider, model, reasoningModelKey: key, reasoningEffort: "xhigh",
    } }));
    else await render("a");
    const preview = raw();
    assert.equal(preview?.disabled, true);
    assert.equal(effort()?.dataset.effortLevel, existing ? "xhigh" : "high");
    assert.equal(effort()?.getAttribute("role"), null);
    await act(async () => { client.setQueryData(queryKeys.agents(), configuredAgents); await tick(); });
    assert.ok(raw() === preview);
    assert.equal(raw()?.disabled, true);
    assert.equal(effort()?.dataset.effortLevel, existing ? "xhigh" : "high");
    await act(async () => { client.setQueryData(queryKeys.acpCatalog(provider), antigravityPreview); await tick(); });
    assert.ok(raw() === preview);
    assert.equal(raw()?.disabled, false);
    assert.equal(effort()?.getAttribute("role"), "button");
    await render();
  }
  assert.deepEqual(patches, []);
  assert.deepEqual(changes, []);
});

test("Windows drafts and conversations offer dictation alongside text input", async t => {
  const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
  const shell = document.documentElement.dataset.shell;
  document.documentElement.dataset.shell = "electron-windows";
  t.after(() => {
    if (shell === undefined) delete document.documentElement.dataset.shell;
    else document.documentElement.dataset.shell = shell;
  });
  const { audio, session, container, renderContent, microphone } = await setupVoiceDraft(t);
  const checkInput = () => {
    assert.ok(container.querySelector("textarea"));
    assert.ok(container.querySelector(`[aria-label="${translate("voice.controls")}"]`));
    assert.ok(microphone(false));
  };
  checkInput();
  await renderContent(createElement(Composer, { token: "fixture", session }));
  checkInput();
  assert.equal(audio.bindingReads, 1);
});

test("drafts and conversations keep raw audio next to dictation and separate from send", async t => {
  const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useSessionDraftStore } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
  const { client, container, session, renderContent, runtime, changes, microphone } = await setupVoiceDraft(t);
  const { drafts, setAttachments, setProjectReferences } = useSessionDraftStore.getState();
  t.after(() => useSessionDraftStore.setState({ drafts }));
  const button = (key: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${translate(key)}"]`);
  const type = (text: string) => act(() => {
    const input = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await act(async () => {
    client.setQueryData(queryKeys.providers(), { providers: [{ ...profile, models: [{ ...profile.models[0], capabilities: { audio: true } }] }] });
    await tick();
  });
  runtime.resolve();
  const renderSession = (running = false) => renderContent(createElement(Composer, { token: "", session: {
    ...session, running, reasoningModelKey: `${session.provider}:${session.model}`, reasoningEffort: "medium",
  } }));
  for (const existing of [false, true]) {
    if (existing) await renderSession();
    await type(" ");
    assert.ok(microphone(false));
    assert.equal(button("voice.inputRawOff")?.type, "button");
    const group = microphone(false).closest('[role="group"]');
    assert.ok(group?.contains(button("voice.inputRawOff")));
    assert.equal(button("composer.send")?.type, "submit");
    assert.equal(group.contains(button("composer.send")), false);
    await act(async () => { button("voice.inputRawOff")!.click(); await tick(); });
    assert.equal(client.getQueryData(queryKeys.audioBindings())?.bindings.inputMode, "raw");
    assert.ok(button("voice.inputRawOn"));
    await type("keep this draft");
    assert.equal(button("composer.send")?.type, "submit");
    assert.ok(group.contains(microphone(false)));
    assert.ok(group.contains(button("voice.inputRawOn")));
    assert.equal(button("voice.inputRawOn")?.getAttribute("aria-pressed"), "true");
    await act(async () => { button("voice.inputRawOn")!.click(); await tick(); });
    assert.equal(container.querySelector("textarea")!.value, "keep this draft");
    assert.ok(microphone(false));
    assert.ok(button("voice.inputRawOff"));
    assert.equal(button("composer.send")?.disabled, false);
    await type("");
    assert.ok(button("voice.inputRawOff"));
  }
  assert.deepEqual(changes, [true, false, true, false]);
  await act(() => setAttachments(session.id, [{ id: "upload", status: "uploading", name: "file.txt", size: 1 }]));
  assert.ok(button("voice.inputRawOff"));
  assert.equal(button("composer.send")?.disabled, true);
  await act(() => {
    setAttachments(session.id, []);
    setProjectReferences(session.id, [{ id: "ref", rootID: "root", path: "README.md", name: "README.md", kind: "file" }]);
  });
  assert.ok(button("voice.inputRawOff"));
  assert.equal(button("composer.send")?.disabled, false);
  await act(() => setProjectReferences(session.id, []));
  await renderSession(true);
  assert.ok(button("composer.stop"));
  assert.ok(button("voice.inputRawOff"));
  assert.ok(microphone(false));
});

test("a Codex conversation can stop its microphone and start it again", async (t) => {
  const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { client, session, renderContent, microphone, runtime, changes } = await setupVoiceDraft(t, { codex: true });
  client.setQueryData(queryKeys.audioBindings(), { bindings: { inputOwner: session.id, inputMode: "transcribe" } });
  await renderContent(createElement(Composer, { token: "", session }));
  await act(async () => { microphone(true).click(); await tick(); });
  assert.deepEqual(changes, [false]);
  assert.equal(microphone(false).disabled, false);
  runtime.resolve();
  await act(async () => { microphone(false).click(); await tick(); });
  assert.deepEqual(changes, [false, true]);
});

test("Codex handles text-only rename and clear locally through Enter and the send button", async (t) => {
  const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
  const { useSessionDraftStore } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
  const { session, container, renderContent, router, patches } = await setupVoiceDraft(t, { codex: true });
  const { drafts } = useSessionDraftStore.getState();
  t.after(() => useSessionDraftStore.setState({ drafts }));
  const onSubmitStart = t.mock.fn();
  await renderContent(createElement(Composer, { token: "", session, onSubmitStart }));

  const input = container.querySelector<HTMLTextAreaElement>("textarea")!;
  const send = () => container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("composer.send")}"]`)!;
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!;
  const type = (text: string) => act(() => {
    input.focus();
    setValue.call(input, text);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  const enter = () => act(async () => {
    input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
  });
  const click = () => act(async () => { send().click(); await tick(); });

  await type("/cl");
  assert.ok(container.querySelector('[role="listbox"] [role="option"]'));
  const reference = { id: "ref", rootID: "root", path: "README.md", name: "README.md", kind: "file" };
  await act(() => useSessionDraftStore.getState().setProjectReferences(session.id, [reference]));
  assert.equal(container.querySelector('[role="listbox"]'), null);
  assert.equal(input.value, "/cl");
  assert.deepEqual(useSessionDraftStore.getState().drafts[session.id]?.projectReferences, [reference]);
  await act(() => useSessionDraftStore.getState().setProjectReferences(session.id, []));

  const routeSearch = () => router.options.parseSearch(router.history.location.search);
  for (const [title, submit] of [["Keyboard review", enter], ["Button review", click]] as const) {
    await type(`/rename ${title}`);
    assert.equal(send().disabled, false);
    await submit();
    assert.equal(input.value, "");

    await act(() => router.navigate({ to: "/", search: { session: session.id } }));
    assert.equal(routeSearch().session, session.id);
    await type("/clear");
    assert.equal(send().disabled, false);
    await submit();
    assert.equal(input.value, "");
    const search = routeSearch();
    assert.equal(search.draft, "1");
    assert.equal(Object.hasOwn(search, "session"), false);
  }
  assert.equal(onSubmitStart.mock.callCount(), 0);
  assert.deepEqual(patches, ["Keyboard review", "Button review"].map(title => ({ path: `/sessions/${session.id}`, body: { title } })));
});

async function setupCodexAccounts(t: TestContext, waitForCatalog?: Promise<void>) {
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const ui = await setupVoiceDraft(t, { codex: true, waitForCatalog });
  const { client } = ui;
  const accounts = ["personal", "work"].map(id => ({ id, email: id + "@example.test", signedIn: true, planEnabled: true }));
  await act(async () => {
    client.setQueryData(queryKeys.codexAccount(), { installed: true, active: "personal", accounts, pending: false });
    if (!waitForCatalog) client.setQueryData(queryKeys.codexModels("work"), client.getQueryData(queryKeys.codexModels("personal")));
    await tick();
  });
  const chooseWork = async () => {
    await act(() => {
      document.querySelector("[data-codex-account-trigger]")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(item => item.textContent === accounts[1].email);
    assert.ok(entry);
    await act(async () => { entry.click(); await tick(); });
  };
  return { ...ui, chooseWork };
}

for (const kind of ["draft", "session"]) test(`a ${kind} waits for its selected Codex account before allowing send`, async t => {
  const catalog = Promise.withResolvers<void>();
  const { useDraftStore, defaultDraftKey } = await server.ssrLoadModule("/src/state/draftStore.ts");
  const { container, picker, chooseWork, renderContent, session, patches } = await setupCodexAccounts(t, catalog.promise);
  if (kind === "session") {
    const { Composer } = await server.ssrLoadModule("/src/components/Composer.tsx");
    const { useSessionDraftStore } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
    const { drafts } = useSessionDraftStore.getState();
    t.after(() => useSessionDraftStore.setState({ drafts }));
    useSessionDraftStore.getState().setText(session.id, "unsent");
    await renderContent(createElement(Composer, { token: "", session: { ...session, codexAccountID: "personal" } }));
  }
  const send = () => container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("composer.send")}"]`)!;
  assert.equal(send().disabled, false);
  await act(() => picker().click());
  try {
    await chooseWork();
    assert.equal(send().disabled, true);
  } finally {
    await act(async () => { catalog.resolve(); await tick(); });
  }
  if (kind === "draft") assert.equal(useDraftStore.getState().drafts[defaultDraftKey].codexModel?.codexAccountID, "work");
  else assert.deepEqual(patches.at(-1)?.body, { provider: session.provider, model: session.model, codexAccountID: "work", reasoningEffort: "" });
  assert.equal(send().disabled, false);
});

test("resuming a legacy Codex executor keeps the account displayed for that role", async t => {
  const { session, renderContent, picker, patches } = await setupCodexAccounts(t);
  const worker = { provider: session.provider, model: session.model };
  const target = { ...session, codexAccountID: "work", executionModel: { ...worker, disabled: true } };
  await renderContent(createElement(ModelReasoningPicker, { token: "", session: target, allowExecution: true, reasoningValue: "", onReasoningChange() {} }));
  await act(() => picker().click());
  const toggle = document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${translate("picker.executor")}"]`)!;
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  await act(async () => { toggle.click(); await tick(); });
  assert.deepEqual(patches.at(-1)?.body, { executionModel: { ...worker, codexAccountID: "work" } });
});

test("Codex selections with the same model change only the requested account and role", async t => {
  const { SessionApprovalPicker } = await server.ssrLoadModule("/src/components/ProjectComposerControls.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { session, client, container, renderContent, picker, patches, chooseWork } = await setupCodexAccounts(t);
  const selection = { provider: session.provider, model: session.model, codexAccountID: "personal" };
  const work = { ...selection, codexAccountID: "work" };
  const target = { ...session, ...selection, executionModel: selection, approvalModel: { ...selection, enabled: true } };
  await renderContent(createElement(ModelReasoningPicker, { token: "", session: target, allowExecution: true, reasoningValue: "", onReasoningChange() {} }));
  const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
  const draftModel = { provider: profile.id, model: profile.models[0].id };
  useDraftStore.setState({ model: draftModel });
  await act(() => picker().click());
  await chooseWork();
  assert.deepEqual(patches.at(-1), { path: "/sessions/voice", body: { ...work, reasoningEffort: "" } });
  assert.deepEqual(useDraftStore.getState().model, draftModel);
  await act(() => document.querySelector<HTMLButtonElement>("[data-execution-picker]")!.click());
  await chooseWork();
  assert.deepEqual(patches.at(-1), { path: "/sessions/voice", body: { executionModel: work } });
  await renderContent(createElement(SessionApprovalPicker, { token: "", session: target }));
  await act(() => container.querySelector<HTMLButtonElement>(`button[aria-label^="${translate("composer.projectApproval")}:"]`)!.click());
  await act(() => document.querySelector<HTMLButtonElement>(`button[aria-haspopup="dialog"][aria-label="${translate("composer.aiApproval")}"]`)!.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')].filter(item => item.dataset.value?.includes(session.provider));
  assert.deepEqual(options.map(item => item.dataset.checked), ["true", "false"]);
  await act(async () => { options[1].click(); await tick(); });
  assert.deepEqual(patches.at(-1), { path: "/sessions/voice", body: { approvalModel: { enabled: true, ...work } } });
  assert.equal(patches.length, 3);
  assert.equal(client.getQueryData(queryKeys.codexAccount()).active, "personal");
});

test("following the conversation in a new draft shows the selected model before a session exists", async t => {
  const { client, container, projects } = await setupVoiceDraft(t);
  const { useModelDisplayNameStore } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
  t.after(() => useModelDisplayNameStore.getState().rememberProfiles([profile]));
  await act(async () => {
    client.setQueryData(["providers"], { providers: [{ ...profile, models: [{ id: "fixture-model", displayName: "Draft reviewer" }] }] });
    await tick();
  });
  await act(() => container.querySelector<HTMLButtonElement>(`button[aria-label^="${translate("composer.projectApproval")}:"]`)!.click());
  const approval = translate("composer.aiApproval");
  await act(() => document.querySelector<HTMLButtonElement>(`button[aria-haspopup="dialog"][aria-label="${approval}"]`)!.click());
  await act(() => document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${approval}"]`)!.click());
  assert.ok(document.body.textContent?.includes(translate("composer.followConversationModel") + "Draft reviewer"));
  assert.deepEqual(projects, []);
});

test("a voice draft locks approvals during setup and model choices until its microphone session stops", async (t) => {
  const creation = Promise.withResolvers<void>();
  const { container, picker, microphone, runtime, audio, changes, deleted, projects, patches, approvalModes } = await setupVoiceDraft(t, { waitForCreation: creation.promise });
  const approval = () => container.querySelector<HTMLButtonElement>(`button[aria-label^="${translate("composer.projectApproval")}:"]`)!;
  assert.equal(picker().disabled, false);
  assert.ok(picker().querySelector("[data-effort-trigger]"));
  assert.equal(approval().disabled, false);
  await act(() => microphone(false).click());
  assert.equal(picker().disabled, true);
  assert.equal(approval().disabled, true);
  await act(async () => { runtime.resolve(); await tick(); });
  assert.deepEqual(projects, ["a"]);
  assert.equal(approval().disabled, true);
  await act(async () => { creation.resolve(); await tick(); });
  assert.equal(microphone(true).getAttribute("aria-pressed"), "true");
  assert.equal(approval().disabled, false);
  await act(() => approval().click());
  await act(async () => {
    document.querySelector<HTMLButtonElement>(`[role="radio"][aria-label="${translate("composer.projectApproval.ask")}"]`)!.click();
    await tick();
  });
  assert.deepEqual(patches.at(-1), { path: "/sessions/voice-a", body: { approvalMode: "ask" } });
  assert.equal(picker().disabled, true);
  assert.equal(picker().querySelector('[role="button"][tabindex="0"]'), null);
  await act(() => picker().click());
  assert.equal(document.querySelector("[data-execution-actions]"), null);
  await act(async () => { microphone(true).click(); await tick(); });
  assert.deepEqual(changes, [true, false]);
  assert.equal(picker().disabled, false);

  audio.failStart = true;
  await act(async () => { microphone(false).click(); await tick(); });
  assert.deepEqual(approvalModes, ["auto", "ask"]);
  assert.deepEqual(deleted, ["/sessions/voice-a"]);
  assert.equal(picker().disabled, true);
  const stop = container.querySelector<HTMLButtonElement>(`button[aria-label="${translate("voice.stopInput")}"]`)!;
  await act(async () => { stop.click(); await tick(); });
  assert.deepEqual(deleted, ["/sessions/voice-a", "/sessions/voice-a"]);
  assert.deepEqual(changes, [true, false, true]);
  assert.equal(picker().disabled, false);
  await act(() => picker().click());
  assert.equal(document.querySelector(`[role="switch"][aria-label="${translate("picker.executor")}"]`)?.getAttribute("aria-checked"), "false");
});

test("a failed effort update removes the unbound voice session before retrying", async (t) => {
  const { container, microphone, runtime, audio, changes, deleted, patches } = await setupVoiceDraft(t);
  runtime.resolve();
  audio.failEffort = true;
  await act(async () => { microphone(false).click(); await tick(); });
  assert.equal(patches[0]?.path, "/sessions/voice-a");
  assert.deepEqual(changes, []);
  assert.deepEqual(deleted, ["/sessions/voice-a"]);
  assert.equal(container.querySelector("textarea")?.value, "unsent");

  audio.failEffort = false;
  await act(async () => { microphone(false).click(); await tick(); });
  assert.deepEqual(changes, [true]);
  assert.equal(microphone(true).getAttribute("aria-pressed"), "true");
});

test("switching draft projects releases the unused microphone and preserves the draft", async (t) => {
  const { container, render, microphone, runtime, projects, executors, deleted } = await setupVoiceDraft(t);
  runtime.resolve();
  await act(async () => { microphone(false).click(); await tick(); });
  assert.equal(microphone(true).getAttribute("aria-pressed"), "true");
  await render("b");
  assert.deepEqual(deleted, ["/sessions/voice-a"]);
  assert.equal(microphone(false).getAttribute("aria-pressed"), "false");
  assert.equal(container.querySelector("textarea")?.value, "unsent");
  await act(async () => { microphone(false).click(); await tick(); });
  assert.deepEqual(projects, ["a", "b"]);
  assert.ok(executors[0]);
  assert.deepEqual(executors[1], executors[0]);
  assert.equal(microphone(true).getAttribute("aria-pressed"), "true");
});

test("leaving a draft during session creation discards the late session without starting audio", async (t) => {
  const creation = Promise.withResolvers<void>();
  const { render, microphone, runtime, projects, changes, deleted } = await setupVoiceDraft(t, { waitForCreation: creation.promise });
  runtime.resolve();
  await act(async () => { microphone(false).click(); await tick(); });
  assert.deepEqual(projects, ["a"]);
  await render();
  await act(async () => { creation.resolve(); await tick(); });
  assert.deepEqual(changes, []);
  assert.deepEqual(deleted, ["/sessions/voice-a"]);
});

test("a late voice approval response cannot grant full access to another project's draft", async (t) => {
  const saved = Promise.withResolvers<void>();
  const { container, render, microphone, runtime, patches, projects, approvalModes } = await setupVoiceDraft(t, { waitForApproval: saved.promise });
  runtime.resolve();
  await act(async () => { microphone(false).click(); await tick(); });
  await act(() => container.querySelector<HTMLButtonElement>(`button[aria-label^="${translate("composer.projectApproval")}:"]`)!.click());
  await act(() => document.querySelector<HTMLButtonElement>(`[role="radio"][aria-label="${translate("composer.projectApproval.full")}"]`)!.click());
  assert.deepEqual(patches.at(-1), { path: "/sessions/voice-a", body: { approvalMode: "full" } });
  await render("b");
  await act(async () => { saved.resolve(); await tick(); });
  await act(async () => { microphone(false).click(); await tick(); });
  assert.deepEqual(projects, ["a", "b"]);
  assert.deepEqual(approvalModes, ["auto", "auto"]);
});

test("connecting an Agent waits for the remembered model and creates a session only when copying an invite", async (t) => {
  const { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } = await import("@tanstack/react-router");
  const { DraftConversation } = await server.ssrLoadModule("/src/components/DraftConversation.tsx");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { studioKeys } = await server.ssrLoadModule("/src/studio/client.ts");
  const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.agents(), configuredAgents);
  client.setQueryData(queryKeys.starterPrompts(), { items: [] });
  client.setQueryData(queryKeys.userMessages(), { items: [] });
  client.setQueryData(queryKeys.plugins(), { plugins: [] });
  client.setQueryData(queryKeys.skills(), { skills: [] });
  client.setQueryData(studioKeys.all, { items: [] });
  client.setQueryData(queryKeys.providers(), { providers: [] });
  client.setQueryData(queryKeys.codexAccount(), { installed: false, active: "", accounts: [] });
  const model = { provider: "local_agent:antigravity", model: "flash" };
  const previous = useDraftStore.getState();
  useDraftStore.setState({ model });
  const previousBridge = window.puddingElectronDesktop;
  Object.assign(window, { puddingElectronDesktop: { widgetMCP: {
    config: async () => ({ command: "puddingd", args: ["mcp"] }),
    status: async () => ({ connectedCount: 0, hasBound: true }),
    onInviteRedeemed: () => () => {},
  } } });
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => copied.push(text) } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear(); container.remove(); useDraftStore.setState(previous);
    window.puddingElectronDesktop = previousBridge;
    Reflect.deleteProperty(navigator, "clipboard");
  });
  let finishCatalog: (response: Response) => void;
  let created: string | undefined;
  const approvalModel = { enabled: true, ...model };
  const requests: Array<{ provider?: string; model?: string; externalAgent?: boolean; projectID?: string; approvalMode?: string; approvalModel?: typeof approvalModel }> = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const { pathname: path, searchParams } = new URL(url, "http://localhost");
    if (path === "/desktop/acp-catalog" && searchParams.get("provider") === "local_agent:antigravity") return new Promise<Response>(resolve => { finishCatalog = resolve; });
    if (path === "/projects") return Response.json({ projects: [] });
    if (path === "/sessions" && init.method !== "POST") return Response.json({ sessions: [] });
    if (path === "/sessions/connected/mcp-agents") return Response.json(init.method === "POST"
      ? { invite: "fixture", expiresAt: new Date(Date.now() + 600_000).toISOString() }
      : { bindings: [] });
    assert.equal(path, "/sessions");
    assert.equal(init.method, "POST");
    requests.push(JSON.parse(String(init.body)));
    const now = new Date().toISOString();
    return Response.json({ id: "connected", title: "", ...model, activeMode: "chat", modeLease: "none", approvalMode: "auto",
      pinned: false, pinnedOrder: 0, running: false, backgroundProcessCount: 0, createdAt: now, updatedAt: now, lastActivityAt: now });
  });
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/"] }) });
  await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
    createElement(RouterContextProvider, { router }, createElement(DraftConversation, {
      token: "test", projectID: "project-a", approvalMode: "auto", approvalModel, onAgentSessionCreated: (id: string) => { created = id; },
    }))))));
  const button = () => container.querySelector<HTMLButtonElement>('[data-draft-action="create-agent-session"]')!;
  const close = () => document.querySelector<HTMLButtonElement>('[role="dialog"] [data-slot="dialog-close"]')!.click();
  assert.equal(button().disabled, true);
  await act(() => button().click());
  assert.equal(requests.length, 0);
  await act(async () => { finishCatalog(Response.json({ status: "ready", image: true, audio: false, embeddedContext: false,
    models: [{ id: model.model, displayName: "Flash", reasoningOptions: [], defaultReasoning: "" }] })); await tick(); });
  assert.equal(button().disabled, false);
  await act(async () => { button().click(); await tick(); });
  assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes(translate("agent.newSessionAccess")));
  await act(close);
  assert.equal(created, undefined);
  assert.equal(requests.length, 0);
  await act(() => button().click());
  await act(async () => {
    document.querySelector<HTMLButtonElement>(`[role="dialog"] button[aria-label="${translate("agent.invite")}"]`)!.click();
    await tick();
  });
  assert.deepEqual(copied, [translate("agent.invitation", { code: "fixture" })]);
  await act(close);
  assert.equal(created, "connected");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].projectID, "project-a");
  assert.equal(requests[0].approvalMode, "auto");
  assert.deepEqual(requests[0].approvalModel, approvalModel);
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

test("provider settings publish renames and cleared aliases even when no picker is open", async () => {
  const { useModelDisplayNameStore, resolveModelDisplayName } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
  const ui = await setup();
  const model = profile.models[0].id;
  const name = () => resolveModelDisplayName(useModelDisplayNameStore.getState().byKey, profile.id, model);
  const refresh = (displayName?: string) => act(async () => {
    ui.client.setQueryData(["providers"], { providers: [{ ...profile, models: [{ id: model, displayName }] }] });
    await tick();
  });
  try {
    await refresh("Work: Gemini Neon");
    assert.equal(name(), "Work: Gemini Neon");
    await refresh();
    assert.equal(name(), undefined);
  } finally { await ui.cleanup(); }
});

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
  client.setQueryData(queryKeys.agents(), { agents: [] });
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
      case "/d/fixture/api/remote/models/codex": {
        modelReads++;
        const id = new URL(String(url), "http://localhost").searchParams.get("account");
        if (id === personal.id) return Response.json({ models: [model] });
        assert.equal(id, work.id);
        assert.equal(init?.method ?? "GET", "GET");
        state.accounts = [personal];
        return Response.json({ error: "codex_signed_out" }, { status: 409 });
      }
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
