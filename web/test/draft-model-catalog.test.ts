import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { providerModelCatalog, availableModelCatalog, localAgentModelCatalog, codexModelCatalog, resolveCatalogModel, agentCatalogIdentity } = await server.ssrLoadModule("/src/lib/modelCatalog.ts");
const { PROVIDER_PRESETS } = await server.ssrLoadModule("/src/provider/presets.ts");
const { canUseModelRole } = await server.ssrLoadModule("/src/lib/modelSelection.ts");
const { loadAvailableModels } = await server.ssrLoadModule("/src/hooks/useModelCatalog.ts");
const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
const { configureRemoteAPIBase, remoteMetadataURL } = await server.ssrLoadModule("/src/state/apiBase.ts");
const { DraftConversation, draftModelStatus, submitDraftConversation } = await server.ssrLoadModule("/src/components/DraftConversation.tsx");
const { ModelReasoningPicker } = await server.ssrLoadModule("/src/components/ModelReasoningPicker.tsx");
const { CodexAccountStatus } = await server.ssrLoadModule("/src/components/CodexAccountMenu.tsx");
const { ClientCapabilitiesContext, browserCapabilities, desktopCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { useDraftStore, defaultDraftKey } = await server.ssrLoadModule("/src/state/draftStore.ts");
const { useModelDisplayNameStore } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { bundledCatalog } = await server.ssrLoadModule("/src/lib/userMessages.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { buildDraftSubmitParts } = await server.ssrLoadModule("/src/lib/submitParts.ts");
setLocale("en");

const profile = {
  id: "mock", displayName: "Desktop model", protocol: "openai-compatible", baseURL: "https://provider.invalid", apiKeySet: true,
  models: [{ id: "mock", displayName: "Configured desktop model", capabilities: { tools: true, image: true, audio: true }, costMultiplier: 1, providerOptions: { openai: { reasoning_effort: "high" } } }],
};
const metadata = [{ provider: "mock", model: "mock", label: "Safe browser model", providerLabel: "Desktop model", providerBrand: "mock", providerProtocol: "openai-compatible", configuration: { id: "mock", contextWindow: 120000, providerOptions: { openai: { reasoning_effort: "high" } } } }];

test("a configured model alias takes precedence over the remote catalog label", () => {
  const [model] = metadata;
  const entry = (displayName: string) => availableModelCatalog([{
    ...model, configuration: { ...model.configuration, displayName },
  }])[0].models[0];
  assert.equal(entry("Custom").displayName, "Custom");
  assert.equal(entry(" ").displayName, model.label);
});

test("an Antigravity draft waits for its own catalog before clearing a remembered choice", () => {
  const selection = { provider: "local_agent:antigravity", model: "flash" };
  const configured = providerModelCatalog([profile]);
  const loading = { isSuccess: true, agentProfiles: { data: { agents: [{ id: selection.provider, enabled: true }] } }, profiles: configured, selectedACP: { isSuccess: false } };
  assert.equal(draftModelStatus(loading, selection), "pending");
  const ready = { ...loading, selectedACP: { isSuccess: true }, profiles: [
    ...configured, localAgentModelCatalog({ status: "ready", models: [{ id: "flash" }] }),
  ] };
  assert.equal(draftModelStatus(ready, selection), "available");
  assert.equal(draftModelStatus({ ...ready, isSuccess: false }, selection), "available");
  assert.equal(draftModelStatus({ ...ready, isSuccess: false }, { provider: "mock", model: "mock" }), "pending");
  assert.equal(draftModelStatus(ready, { ...selection, model: "removed" }), "unavailable");
});

test("Qoder waits for its own models and never inherits AGY capabilities or handoff roles", () => {
  const selection = { provider: "local_agent:qoder", model: "default" };
  const agy = localAgentModelCatalog({ status: "ready", audio: true, models: [{ id: selection.model, canPlan: true }] });
  const catalog = { isSuccess: true, agentProfiles: { data: { agents: [{ id: selection.provider, enabled: true }] } }, profiles: [agy], selectedACP: { isSuccess: false } };
  assert.equal(draftModelStatus(catalog, selection), "pending");
  assert.equal(draftModelStatus({ ...catalog, agentProfiles: { isPending: true } }, selection), "pending");
  assert.equal(draftModelStatus({ ...catalog, agentProfiles: { data: { agents: [] } } }, selection), "unavailable");
  const paired = { ...catalog, remoteAgents: true, agentProfiles: undefined, selectedACP: undefined };
  assert.equal(draftModelStatus({ ...paired, isSuccess: false }, selection), "pending");
  assert.equal(draftModelStatus(paired, selection), "unavailable");
  assert.equal(draftModelStatus({ ...paired, selectedACP: { isSuccess: false } }, selection), "pending");
  const qoder = localAgentModelCatalog({ status: "ready", audio: false, image: true,
    models: [{ id: selection.model, displayName: "", reasoningOptions: [], defaultReasoning: "" }] }, agentCatalogIdentity({ id: selection.provider, command: "qodercli", displayName: "Qoder" }));
  const ready = { ...catalog, profiles: [agy, qoder], selectedACP: { isSuccess: true } };
  assert.equal(draftModelStatus(ready, selection), "available");
  const refreshing = { ...ready, selectedACP: { isSuccess: true, isFetching: true } };
  assert.equal(draftModelStatus(refreshing, selection), "available");
  assert.equal(draftModelStatus(refreshing, { ...selection, model: "new" }), "pending");
  assert.equal(draftModelStatus(ready, { ...selection, model: "removed" }), "unavailable");
  const resolved = resolveCatalogModel(ready.profiles, selection);
  assert.equal(qoder.models[0].displayName, "Qoder");
  assert.equal(resolved.modelConfig.capabilities.audio, false);
  assert.equal(resolved.modelConfig.capabilities.image, true);
  for (const role of ["plan", "execute"]) assert.equal(canUseModelRole(resolved, role), false);
});

test("GPT-6.3 Astra keeps direct OpenAI voice capabilities separate from Codex", () => {
  const model = "gpt-6.3-astra";
  const openai = PROVIDER_PRESETS.find((preset) => preset.id === "openai");
  const responses = openai.variants.find((variant) => variant.protocol === "openai-responses");
  const codex = codexModelCatalog([{ id: model, displayName: "GPT-6.3 Astra", reasoningOptions: [], defaultReasoning: "" }]);
  const profiles = [...providerModelCatalog([{ ...responses, id: "direct", displayName: "OpenAI" }]), codex];
  const audio = (provider: string) => {
    const selected = resolveCatalogModel(profiles, { provider, model });
    assert.equal(selected?.model, model);
    return selected.modelConfig?.capabilities?.audio === true;
  };
  assert.equal(audio("direct"), true);
  assert.equal(audio(codex.id), false);
});

test("an active Codex account with an empty model list displays its empty state", () => {
  const active = { id: "account", signedIn: true, planEnabled: true };
  const catalog = {
    account: { data: { installed: true, accounts: [active] } }, active,
    models: { isSuccess: true, data: { models: [] } },
  };
  for (const manageAccounts of [false, true]) {
    const html = renderToString(React.createElement(CodexAccountStatus, { catalog, action: {}, manageAccounts }));
    assert.ok(html.includes(translate("picker.noAgentModels")));
    assert.ok(!html.includes(translate("picker.noModels")));
  }
});

test("safe catalog retains public reasoning metadata without exposing provider configuration", () => {
  const catalog = availableModelCatalog([...metadata, { ...metadata[0], provider: "second", model: "model", configuration: { id: "model" } }]);
  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].displayName, "Desktop model");
  assert.equal(catalog[0].configuration, undefined);
  const selected = resolveCatalogModel(catalog, { provider: "mock", model: "mock" });
  assert.equal(selected?.providerProtocol, "openai-compatible");
  assert.equal(selected?.modelConfig.providerOptions.openai.reasoning_effort, "high");
  assert.equal(resolveCatalogModel(catalog, { provider: "mock", model: "removed" }), null);
  assert.equal(resolveCatalogModel(catalog, {}), null);
});

test("desktop catalog retains the authoritative provider/model objects and full reasoning metadata", () => {
  const catalog = providerModelCatalog([profile]);
  assert.equal(catalog[0].configuration, profile);
  assert.equal(catalog[0].models[0].configuration, profile.models[0]);
  assert.deepEqual(resolveCatalogModel(catalog, { provider: "mock", model: "mock" }), {
    provider: profile.id, model: profile.models[0].id, providerBrand: profile.brand,
    providerProtocol: profile.protocol, modelConfig: profile.models[0],
  });
});

test("roles follow advertised capabilities independently of a local provider's name", () => {
  const selection = { provider: "local_agent:fixture", model: "model" };
  for (const canPlan of [true, false]) for (const canExecute of [true, false]) {
    const localAgent = { id: selection.model, canPlan, canExecute };
    const model = resolveCatalogModel([{
      id: selection.provider, displayName: "Fixture", localAgent: true,
      models: [{ id: selection.model, localAgent }],
    }], selection);
    assert.equal(canUseModelRole(model, "plan"), canPlan);
    assert.equal(canUseModelRole(model, "execute"), canExecute);
  }
  const api = resolveCatalogModel(providerModelCatalog([profile]), { provider: "mock", model: "mock" });
  for (const role of ["plan", "execute"]) {
    assert.equal(canUseModelRole(api, role), true);
    assert.equal(canUseModelRole({ ...api, modelConfig: { capabilities: { tools: false } } }, role), false);
    assert.equal(canUseModelRole(null, role), false);
  }
});

test("available-model request uses only the configured metadata endpoint and cookie credentials", async () => {
  configureRemoteAPIBase("desktop 1");
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ models: [{ ...metadata[0], apiKey: "must not reach display", protocol: "anthropic" }],
      agents: [{ id: "local_agent:acp_test", displayName: "Sample", command: "/private/agent", env: { SECRET: "private" } }] }));
  };
  try {
    assert.deepEqual(await loadAvailableModels(remoteMetadataURL("/models")), {
      models: metadata, agents: [{ id: "local_agent:acp_test", displayName: "Sample" }],
    });
    assert.deepEqual(calls, [{ url: "/d/desktop%201/remote/models", init: { credentials: "same-origin" } }]);
  } finally { globalThis.fetch = original; }
});

test("expired metadata authentication dispatches the shared expiry event and never reads provider configuration", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const events: string[] = [], requests: string[] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: { dispatchEvent(event: Event) { events.push(event.type); } } });
  globalThis.fetch = async url => { requests.push(String(url)); return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }); };
  try {
    await assert.rejects(loadAvailableModels("/d/desktop/remote/models"), (error: { status: number }) => error.status === 401);
    assert.deepEqual(events, ["pudding-remote-auth-expired"]);
    assert.deepEqual(requests, ["/d/desktop/remote/models"]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window");
  }
});

async function draftHTML(remote: boolean, selectedModel = "mock", options: { relay?: boolean; profiles?: typeof profile[]; executionModel?: { provider: string; model: string; disabled?: true }; apiModelsPending?: boolean; widgetDraft?: string; userMessagesPending?: boolean; localAgent?: "antigravity" | "codex" | "acp_test"; codexCatalogError?: boolean; antigravityIconURL?: string } = {}) {
  configureRemoteAPIBase("desktop-test");
  configureCookieAuthentication(remote);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  // Deliberately seed private provider cache even in the remote case: the browser
  // must resolve only approved metadata, never reuse a configuration cache.
  if (remote || !options.apiModelsPending) client.setQueryData(queryKeys.providers(), { providers: options.profiles ?? [profile] });
  const metadataURL = remoteMetadataURL("/models");
  client.setQueryData(queryKeys.agents(), { agents: options.localAgent === "antigravity" ? [
    { id: "local_agent:antigravity", command: "agy", args: ["acp"], enabled: true, displayName: "Antigravity" },
  ] : [] });
  if (options.localAgent === "antigravity") client.setQueryData(remote ? ["remote-antigravity-models", metadataURL] : queryKeys.acpCatalog("local_agent:antigravity"), {
    status: "ready", image: true, audio: false, embeddedContext: true,
    models: [
      { id: "flash", displayName: "ACP Flash", reasoningOptions: [{ value: "low", name: "Low" }], defaultReasoning: "low" },
      { id: "gemini-4-neon", displayName: "Gemini 4 Neon", reasoningOptions: [{ value: "low", name: "Low" }], defaultReasoning: "low" },
    ],
  });
  if (options.localAgent === "codex") {
    const accountKey = remote ? queryKeys.remoteCodexAccount(metadataURL) : queryKeys.codexAccount();
    const modelsKey = remote ? queryKeys.remoteCodexModels(metadataURL, "account") : queryKeys.codexModels("account");
    client.setQueryData(accountKey, {
      installed: true, active: "account", pending: false, accounts: [{ id: "account", signedIn: true, planEnabled: true }],
    });
    client.setQueryData(modelsKey, {
      models: [{ id: "fixture-codex", displayName: "Fixture Codex", reasoningOptions: [], defaultReasoning: "" }],
    });
    if (options.codexCatalogError) {
      await assert.rejects(client.fetchQuery({
        queryKey: modelsKey, staleTime: 0, queryFn: async () => { throw new Error("codex_signed_out"); },
      }), /codex_signed_out/);
    }
  }
  if (options.antigravityIconURL) client.setQueryData(queryKeys.desktopApplicationIdentity("com.google.antigravity", "en"), {
    appID: "com.google.antigravity", name: "Antigravity", iconURL: options.antigravityIconURL,
  });
  const agents = options.localAgent === "acp_test" ? [{ id: "local_agent:acp_test", displayName: "Sample" }] : [];
  if (agents.length) {
    const model = { id: "remote", displayName: "Paired agent model", reasoningOptions: [], defaultReasoning: "" };
    client.setQueryData(queryKeys.acpCatalog(agents[0].id, metadataURL), { status: "ready", models: [model] });
    client.setQueryData(queryKeys.acpCatalog(agents[0].id), { status: "ready", models: [{ ...model, displayName: "Desktop only model" }] });
  }
  if (!options.apiModelsPending) client.setQueryData(["remote-models", metadataURL], { models: metadata, agents });
  if (!options.userMessagesPending) client.setQueryData(queryKeys.userMessages(), bundledCatalog);
  client.setQueryData(queryKeys.starterPrompts(), { version: 1, items: [] });
  useDraftStore.setState({ model: { provider: options.localAgent ? `local_agent:${options.localAgent}` : "mock", model: selectedModel }, drafts: { [defaultDraftKey]: { executionModel: options.executionModel, text: "Shared new conversation", attachments: [], localFolders: [], partOrder: [] } } });
  // Zustand's SSR snapshot normally uses module initialization state. Exercise
  // the supplied canonical fixture as the initial render, as a client does.
  const initialSnapshot = useDraftStore.getInitialState();
  const previousInitial = { model: initialSnapshot.model, drafts: initialSnapshot.drafts };
  Object.assign(initialSnapshot, { model: useDraftStore.getState().model, drafts: useDraftStore.getState().drafts });
  const root = createRootRoute({ component: Outlet });
  const route = createRoute({ getParentRoute: () => root, path: "/", component: () => React.createElement(DraftConversation, { token: remote ? "" : "desktop-token", projectID: "existing-project", widgetDraft: options.widgetDraft, approvalMode: "auto" }) });
  const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/?draft=1&project=existing-project"] }), isServer: true });
  try {
    await router.load();
    return renderToString(React.createElement(QueryClientProvider, { client },
      React.createElement(ClientCapabilitiesContext.Provider, { value: remote ? browserCapabilities({ device: { mode: options.relay ? "relay" : "lan" }, canSetApprovalMode: options.relay }, false) : desktopCapabilities },
        React.createElement(AppTooltipProvider, null, React.createElement(RouterProvider, { router })))));
  } finally {
    client.clear(); configureCookieAuthentication(false); Object.assign(initialSnapshot, previousInitial); useDraftStore.setState({ model: {}, drafts: {} });
  }
}

test("only the current project's explicit draft selection enables orchestration", async () => {
  const options = { executionModel: { provider: "mock", model: "mock" } };
  for (const remote of [false, true]) {
    assert.match(await draftHTML(remote, "mock", options), /data-orchestration/);
    assert.doesNotMatch(await draftHTML(remote), /data-orchestration/);
    assert.doesNotMatch(await draftHTML(remote, "mock", { executionModel: { ...options.executionModel, disabled: true } }), /data-orchestration/);
    assert.doesNotMatch(await draftHTML(remote, "mock", { ...options, widgetDraft: "new" }), /data-orchestration/);
    assert.doesNotMatch(await draftHTML(remote, "flash", { localAgent: "antigravity" }), /data-orchestration/);
  }
});

test("LAN drafts show safe model selection and submit, Relay also offers the default approval mode", async () => {
  const html = await draftHTML(true);
  assert.doesNotMatch(html, /data-draft-action="add-local-agent"/);
  assert.match(html, /pudding-draft-stage/);
  assert.match(html, /Safe browser model/);
  assert.doesNotMatch(html, /Configured desktop model|pudding-composer-approval-control|voice-controls/);
  const send = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0];
  assert.ok(send);
  assert.doesNotMatch(send, /\sdisabled(?:=|\s|>)/);
  const relay = await draftHTML(true, "mock", { relay: true });
  assert.ok(relay.includes(`aria-label="${translate("composer.projectApproval")}: ${translate("composer.projectApproval.auto")}"`));
  assert.doesNotMatch(relay, /Configured desktop model|voice-controls/);
});

test("a draft's previously selected model cannot enable submit when absent from safe metadata", async () => {
  const html = await draftHTML(true, "removed");
  assert.ok(html.includes(translate("picker.selectModel")));
  assert.match(html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] || "", /\sdisabled(?:=|\s|>)/);
});

test("paired browsers can use authorized desktop Agents alongside ordinary model metadata", async () => {
  for (const [localAgent, model, label] of [["antigravity", "flash", "ACP Flash"], ["codex", "fixture-codex", "Fixture Codex"], ["acp_test", "remote", "Paired agent model"]] as const) {
    const html = await draftHTML(true, model, { localAgent });
    const send = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0];
    assert.ok(send);
    assert.doesNotMatch(send, /\sdisabled(?:=|\s|>)/);
    assert.ok(html.includes(label));
  }
});

test("a draft can use its selected Agent while the API model list is loading", async () => {
  for (const remote of [false, true]) {
    for (const [localAgent, model, label] of [["antigravity", "flash", "ACP Flash"], ["codex", "fixture-codex", "Fixture Codex"]] as const) {
      const html = await draftHTML(remote, model, { localAgent, apiModelsPending: true });
      const send = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0];
      assert.ok(send, `${localAgent} draft must render while waiting for API models`);
      assert.doesNotMatch(send, /\sdisabled(?:=|\s|>)/);
      assert.ok(html.includes(label));
    }
  }
});

test("desktop draft retains configured model label, reasoning control, audio and project approval", async () => {
  const html = await draftHTML(false);
  assert.match(html, /Configured desktop model/);
  const reasoningControl = html.match(/<span\b[^>]*data-effort-level="high"[^>]*>High<\/span>/)?.[0];
  assert.ok(reasoningControl);
  assert.match(reasoningControl, /\bpudding-composer-reasoning-detail\b/);
  assert.match(html, /title="Configured desktop model · High"/);
  assert.match(html, /pudding-composer-approval-control/);
  assert.match(html, /voice/i);
  assert.doesNotMatch(html, /data-slot="mascot-scene-v1"|pudding-draft-mascot/);
});

test("a failed Codex catalog refresh disables sending with the stale models", async () => {
  for (const remote of [false, true]) {
    const html = await draftHTML(remote, "fixture-codex", { localAgent: "codex", codexCatalogError: true });
    assert.ok(html.includes(translate("picker.selectModel")));
    assert.match(html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] || "", /\sdisabled(?:=|\s|>)/);
  }
});

test("desktop without configured models shows the presets and an editable draft with sending disabled", async () => {
  for (const profiles of [[], [{ ...profile, models: [] }]]) {
    const html = await draftHTML(false, "mock", { profiles });
    assert.ok(html.includes(translate("draft.setupTitle")));
    assert.match(html, /data-draft-action="add-local-agent"/);
    assert.ok(html.includes(translate("draft.setupDescription")));
    assert.match(html, /pudding-draft-preset-grid/);
    const editor = html.match(/<textarea\b[^>]*>/)?.[0];
    assert.ok(editor);
    assert.doesNotMatch(editor, /\s(?:disabled|readOnly)(?:=|\s|>)/i);
    assert.match(html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] || "", /\sdisabled(?:=|\s|>)/);
    assert.ok(html.includes(translate("picker.selectModel")), "model picker remains available without API profiles");
    assert.doesNotMatch(html, /pudding-draft-mascot|data-file-drop-target|data-user-message-id/);
  }
});

test("a ready local Agent enables the first desktop draft without any API profiles", async () => {
  const html = await draftHTML(false, "flash", { profiles: [], localAgent: "antigravity" });
  assert.match(html, /ACP Flash/);
  assert.doesNotMatch(html, /data-draft-action="add-local-agent"/);
  assert.doesNotMatch(html, /pudding-draft-preset-grid/);
  assert.doesNotMatch(html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] || "", /\sdisabled(?:=|\s|>)/);
  assert.match(html, /Antigravity/);
  assert.match(html, /data-brand-icon="antigravity"[^>]*><svg\b/, "Antigravity uses the bundled SVG mark without a system App icon");

  const systemIconURL = "data:image/png;base64,system-antigravity-icon";
  const withSystemIcon = await draftHTML(false, "flash", { profiles: [], localAgent: "antigravity", antigravityIconURL: systemIconURL });
  assert.match(withSystemIcon, /data-brand-icon="antigravity"[^>]*><svg\b/, "Antigravity also uses the bundled SVG mark when a system App icon is cached");
  assert.ok(!withSystemIcon.includes(`src="${systemIconURL}"`));

  const withGeminiModel = await draftHTML(false, "gemini-4-neon", { profiles: [], localAgent: "antigravity" });
  assert.match(withGeminiModel, /data-brand-icon="gemini"[^>]*><svg\b/, "Local agent trigger shows the specific model brand mark");

  configureRemoteAPIBase("desktop-test");
  configureCookieAuthentication(false);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.providers(), { providers: [profile] });
  const initialDisplayNames = useModelDisplayNameStore.getInitialState();
  const previousDisplayNames = { byKey: initialDisplayNames.byKey };
  const remembered = { "local_agent:antigravity:gemini-pro-orchestrator-neon": "Orchestrator (Neon)" };
  useModelDisplayNameStore.setState({ byKey: remembered });
  Object.assign(initialDisplayNames, { byKey: remembered });
  try {
    const pickerHTML = renderToString(React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(
        ClientCapabilitiesContext.Provider,
        { value: desktopCapabilities },
        React.createElement(
          AppTooltipProvider,
          null,
          React.createElement(ModelReasoningPicker, {
            token: "desktop-token",
            session: {
              id: "session-orchestrator",
              title: "",
              provider: "local_agent:antigravity",
              model: "gemini-pro-orchestrator-neon",
              activeMode: "code",
              modeLease: "session",
              pinned: false,
              pinnedOrder: 0,
              createdAt: "2026-10-06T00:00:00Z",
              updatedAt: "2026-10-06T00:00:00Z",
              lastActivityAt: "2026-10-06T00:00:00Z",
              running: false,
              approvalMode: "auto",
              backgroundProcessCount: 0,
            },
            reasoningValue: "",
            onReasoningChange: () => {},
          }),
        ),
      ),
    ));
    assert.ok(pickerHTML.includes("Orchestrator (Neon)"));
    assert.ok(!pickerHTML.includes("Gemini Pro Orchestrator Neon"));
  } finally {
    client.clear();
    Object.assign(initialDisplayNames, previousDisplayNames);
    useModelDisplayNameStore.setState({ byKey: {} });
  }
});

test("model setup does not wait for greeting content or show a Studio creation title", async () => {
  const html = await draftHTML(false, "mock", { profiles: [], widgetDraft: "new", userMessagesPending: true });
  assert.ok(html.includes(translate("draft.setupTitle")));
  assert.doesNotMatch(html, /aria-busy="true"|<textarea|data-slot="skeleton"/);
});

test("desktop with configured models but no valid selection keeps the draft composer", async () => {
  const html = await draftHTML(false, "removed");
  assert.match(html, /<textarea/);
  assert.ok(html.includes(translate("picker.selectModel")));
  assert.doesNotMatch(html, /data-effort-bar/);
  assert.match(html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] || "", /\sdisabled(?:=|\s|>)/);
  assert.doesNotMatch(html, /pudding-draft-preset-grid/);
  assert.ok(!html.includes(translate("draft.setupTitle")));
});

async function submitFixture(remote: boolean, outcome: "rejected" | "disconnected" | "accepted") {
  configureRemoteAPIBase("desktop-test"); configureCookieAuthentication(remote);
  const originalFetch = globalThis.fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const attachment = { id: "file", name: "note.txt", attachmentKey: "draft-note", url: "/sessions/draft/attachments/file/note.txt", mime: "text/plain", size: 4 };
  const draft = { text: "Retain this first message", attachments: [{id:"upload",name:attachment.name,size:4,status:"uploaded",attachment}],localFolders:[],partOrder:[{type:"attachment",id:"upload"}] };
  useDraftStore.setState({ drafts: { [defaultDraftKey]: draft }, model: {provider:"mock",model:"mock"} });
  const timestamp = "2026-10-06T00:00:00Z";
  const created = { id:"created-session", title:"", provider:"mock", model:"mock", projectID:"existing-project", activeMode:"chat",modeLease:"none",pinned:false,pinnedOrder:0,createdAt:timestamp,updatedAt:timestamp,lastActivityAt:timestamp,running:false,approvalMode: "auto", backgroundProcessCount: 0 };
  const canonical = new Map<string, unknown>();
  const requests: Array<{method:string;path:string;body:unknown;authorization:string|null}> = [];
  let location = { draft:"1", project:"existing-project" } as Record<string,string>;
  const locations: Array<Record<string,string>> = [];
  globalThis.fetch = async (url, init) => {
    const pathname = String(url), method = init?.method || "GET";
    requests.push({method,path:pathname,body:init?.body ? JSON.parse(String(init.body)) : undefined,authorization:new Headers(init?.headers).get("authorization")});
    if (method === "POST" && pathname.endsWith("/api/sessions")) { canonical.set(created.id,created); return Response.json(created); }
    if (method === "POST" && pathname.endsWith("/submit")) {
      if (outcome === "disconnected") throw new TypeError("Network disconnected after submission");
      return outcome === "rejected" ? Response.json({error:"provider_config",detail:"Provider was removed before submit"},{status:400}) : Response.json({queued:true,status:"queued",clientMessageID:"first-message"});
    }
    if (method === "DELETE" && pathname.endsWith(`/sessions/${created.id}`)) { canonical.delete(created.id); return Response.json(null); }
    throw Error(`Unexpected business request ${method} ${pathname}`);
  };
  let failure: unknown;
  const submission = useDraftStore.getState().prepareSubmission(defaultDraftKey, {text:draft.text,parts:buildDraftSubmitParts(draft.text,draft.attachments,[],draft.partOrder),provider:"mock",model:"mock",projectID:"existing-project",title:"",reasoningEffort:""});
  try {
    await submitDraftConversation({
      draftKey:defaultDraftKey,submission,
      token:remote ? "" : "desktop-token",queryClient:client,
      navigate:async (options: {search:(previous:Record<string,string>)=>Record<string,string>}) => {location=options.search(location);locations.push(location);},
    });
  } catch (error) { failure=error; }
  const result = {submission,requests,locations,canonical:[...canonical.keys()],failure,draft:useDraftStore.getState().drafts[defaultDraftKey],cachedSessions:client.getQueryData(queryKeys.sessions()),pending:useOverlayStore.getState().pendingUsers[created.id] || []};
  globalThis.fetch=originalFetch;client.clear();configureCookieAuthentication(false);useDraftStore.setState({model:{},drafts:{}});useOverlayStore.getState().clearSession(created.id);
  return result;
}

test("cookie draft rejection preserves the canonical created session, message and upload, opens the session with a retry on the message and sends no DELETE", async () => {
  const result = await submitFixture(true,"rejected");
  assert.match(String(result.pending[0].failure.cause),/Provider was removed before submit/);
  assert.deepEqual(result.requests.map(request=>request.method),["POST","POST"]);
  assert.ok(result.requests.every(request=>request.authorization===null));
  assert.deepEqual(result.canonical,["created-session"]);
  assert.equal((result.cachedSessions as {sessions:Array<{id:string}>}).sessions[0].id,"created-session");
  assert.equal(result.draft.text,"");
  assert.equal(result.pending[0].text,"Retain this first message");
  assert.equal(result.pending[0].parts.find(part => part.type === "attachment").attachmentKey,"draft-note");
  assert.equal(result.locations.at(-1)?.session,"created-session");
  assert.ok(result.pending[0].delivery);
});

test("desktop rejected first submit preserves its session for retry and bearer transport", async () => {
  const result = await submitFixture(false,"rejected");
  assert.deepEqual(result.requests.map(request=>request.method),["POST","POST"]);
  assert.ok(result.requests.every(request=>request.authorization==="Bearer desktop-token"));
  assert.deepEqual(result.canonical,["created-session"]);
  assert.equal((result.cachedSessions as {sessions:unknown[]}).sessions.length,1);
  assert.equal(result.locations.at(-1)?.session,"created-session");
  assert.equal(result.draft.text,"");
  assert.equal(result.pending[0].text,"Retain this first message");
});

test("uncertain cookie submission retains the canonical session and retry payload without pretending rejection", async () => {
  const result=await submitFixture(true,"disconnected");
  assert.match(String(result.pending[0].failure.cause),/Network disconnected/);
  assert.deepEqual(result.requests.map(request=>request.method),["POST","POST"]);
  assert.equal(result.locations.at(-1)?.session,"created-session");
  assert.deepEqual(result.canonical,["created-session"]);
  assert.equal(result.draft.text,"");
  assert.equal(result.pending[0].text,"Retain this first message");
});

test("accepted cookie first submit keeps its explicit model/project/attachment/clientMessageID and clears the local text", async () => {
  const result=await submitFixture(true,"accepted");
  assert.equal(result.failure,undefined);
  assert.deepEqual(result.requests[0].body,{clientRequestID:result.submission.clientRequestID,title:"",provider:"mock",model:"mock",projectID:"existing-project"});
  const submitted=result.requests[1].body as {clientMessageID:string;text:string;parts:Array<{type:string}>};
  assert.equal(submitted.clientMessageID,result.submission.clientMessageID);
  assert.equal(submitted.text,"Retain this first message");
  assert.ok(submitted.parts.some(part=>part.type==="attachment"));
  assert.deepEqual(result.canonical,["created-session"]);
  assert.equal(result.draft.text,"");
});
