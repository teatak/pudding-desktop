import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, StrictMode } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLFormElement", "NodeFilter", "Element", "Node", "DocumentFragment", "Event", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(dom.window, "ResizeObserver", { configurable: true, value: globalThis.ResizeObserver });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const { createRoot } = await import("react-dom/client");
const { onlineManager, QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { ExternalAgentsDialog } = await server.ssrLoadModule("/src/components/session-rail/ExternalAgentsDialog.tsx");
const { BoundAgentIcons } = await server.ssrLoadModule("/src/components/session-rail/BoundAgentIcons.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate: t } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("zh-CN");
after(() => dom.window.close());

test("the composer shows its mask five minutes after the last local input", async context => {
  const { ExternalAgentComposerShell, useExternalAgentComposerMask } = await server.ssrLoadModule("/src/components/ExternalAgentComposerShell.tsx");
  const sessionID = "idle-composer";
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.externalAgents(sessionID), { bindings: [{ id: "bound-chat", name: "Gemini" }] });
  Object.assign(window, { puddingElectronDesktop: { widgetMCP: { config: async () => ({}) } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Fixture({ running }: { running: boolean }) {
    const mask = useExternalAgentComposerMask("fixture", sessionID, running, false);
    return createElement(ExternalAgentComposerShell, {
      maskedStatus: mask.maskedAgent?.name, onUnlock: mask.unlock, onActivity: mask.onActivity, micActive: false,
    }, createElement("textarea"));
  }
  const render = (running: boolean) => act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Fixture, { running }))));
  const enter = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("agent.inputInPudding")}"]`);
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const advance = (ms: number) => act(() => context.mock.timers.tick(ms));
  try {
    await render(false);
    assert.ok(enter());
    await act(() => enter()!.click());
    const editor = host.querySelector("textarea")!;
    await advance(4 * 60_000);
    await act(() => {
      editor.value = "unfinished draft";
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await advance(5 * 60_000 - 1);
    assert.equal(enter(), null);
    await advance(1);
    assert.ok(enter());
    await act(() => enter()!.click());
    assert.equal(host.querySelector("textarea")!.value, "unfinished draft");
    await render(true);
    await advance(5 * 60_000);
    assert.equal(enter(), null, "local turn controls stay available while running");
    await render(false);
    assert.ok(enter());
  } finally {
    await act(() => root.unmount());
    client.clear();
    host.remove();
    Reflect.deleteProperty(window, "puddingElectronDesktop");
  }
});

test("touch can open and use AI approval settings without switching approval mode", async context => {
  const { ApprovalModePicker } = await server.ssrLoadModule("/src/components/ProjectComposerControls.tsx");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const changeMode = context.mock.fn();
  const changeReviewer = context.mock.fn();
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const tap = (control: HTMLElement) => act(() => {
    for (const type of ["pointerover", "pointerdown", "pointerup", "click", "pointerout"]) {
      control.dispatchEvent(Object.assign(new dom.window.MouseEvent(type, { bubbles: true }), { pointerType: "touch" }));
    }
  });
  try {
    await act(() => root.render(createElement(ApprovalModePicker, {
      token: "fixture", value: "ask", onChange: changeMode, onApprovalModelChange: changeReviewer,
    })));
    await tap(host.querySelector<HTMLButtonElement>(`button[aria-label^="${t("composer.projectApproval")}:"]`)!);
    const settings = document.querySelector<HTMLButtonElement>(`button[aria-label="${t("composer.aiApproval")}"]`);
    assert.ok(settings);
    await tap(settings);
    await act(() => context.mock.timers.tick(500));
    const toggle = () => document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${t("composer.aiApproval")}"]`);
    assert.ok(toggle());
    const details = document.querySelector<HTMLDetailsElement>(`[role="dialog"][aria-label="${t("composer.projectApproval.auto")}"] details`)!;
    const summary = details.querySelector<HTMLElement>("summary")!;
    assert.equal(details.open, false);
    await tap(summary);
    assert.equal(details.open, true);
    assert.ok(details.textContent?.includes(t("composer.approvalModelDetails")));
    await tap(summary);
    assert.equal(details.open, false);
    assert.equal(changeReviewer.mock.callCount(), 0);
    await tap(toggle()!);
    await act(() => context.mock.timers.tick(500));
    assert.ok(toggle(), "lifting the finger does not dismiss the panel");
    assert.equal(changeMode.mock.callCount(), 0);
    assert.deepEqual(changeReviewer.mock.calls.map(call => call.arguments), [[{ enabled: true }]]);
  } finally {
    await act(() => root.unmount());
    host.remove();
  }
});

test("standard ACP uses the existing approval modes and can follow the conversation model", async () => {
  const { ApprovalModePicker } = await server.ssrLoadModule("/src/components/ProjectComposerControls.tsx");
  const { useModelDisplayNameStore } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
  const { byKey } = useModelDisplayNameStore.getState();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const provider = "local_agent:qoder-cn";
  client.setQueryData(queryKeys.agents(), { agents: [{ id: provider, displayName: "Qoder CN", command: "qoderclicn", args: ["--acp"], enabled: true }] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const modes: string[] = [];
  try {
    await act(() => root.render(createElement(QueryClientProvider, { client }, createElement(ApprovalModePicker, {
      token: "", provider, model: "auto", value: "auto", approvalModel: { enabled: true },
      onChange: (mode: string) => modes.push(mode),
    }))));
    await act(() => host.querySelector<HTMLButtonElement>(`button[aria-label^="${t("composer.projectApproval")}:"]`)!.click());
    const radios = document.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    assert.deepEqual([...radios].map(button => button.getAttribute("aria-label")),
      ["ask", "auto", "full"].map(mode => t(`composer.projectApproval.${mode}`)));
    await act(() => document.querySelector<HTMLButtonElement>(`button[aria-label="${t("composer.aiApproval")}"]`)!.click());
    assert.ok(document.body.textContent?.includes(t("composer.followConversationModel")));
    const { formatModelLabel } = await server.ssrLoadModule("/src/lib/model.ts");
    assert.ok(document.body.textContent?.includes(formatModelLabel("auto")));
    await act(() => useModelDisplayNameStore.setState({ byKey: {
      [provider + ":auto"]: "Qoder Smart Choice", "local_agent:custom:auto": "Other Agent",
    } }));
    assert.ok(document.body.textContent?.includes("Qoder Smart Choice"));
    assert.ok(!document.body.textContent?.includes("Other Agent"));
    await act(() => radios[2].click());
    assert.deepEqual(modes, ["full"]);
  } finally {
    await act(() => root.unmount());
    useModelDisplayNameStore.setState({ byKey });
    host.remove();
    client.clear();
  }
});

test("a paired Relay toolbar can switch all three session modes while child conversations inherit", async context => {
  const { ComposerToolbar } = await server.ssrLoadModule("/src/components/ComposerToolbar.tsx");
  const { ClientCapabilitiesContext, browserCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
  const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
  const { configureRemoteAPIBase, initAPIBase, remoteMetadataURL } = await server.ssrLoadModule("/src/state/apiBase.ts");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  configureRemoteAPIBase("paired");
  configureCookieAuthentication(true);
  context.after(async () => {
    await act(() => root.unmount());
    client.clear(); host.remove(); configureCookieAuthentication(false); initAPIBase();
  });
  const session = {
    id: "main", title: "", provider: "profile", model: "fixture", activeMode: "code", modeLease: "session",
    pinned: false, pinnedOrder: 0, createdAt: "", updatedAt: "", lastActivityAt: "", running: false,
    backgroundProcessCount: 0, approvalMode: "auto", approvalModel: { enabled: true },
  };
  client.setQueryData(queryKeys.sessions(), { sessions: [session] });
  client.setQueryData(queryKeys.sessionUsage(session.id), { contextUsedTokens: 0, contextWindow: 1000 });
  client.setQueryData(["remote-models", remoteMetadataURL("/models")], { models: [], agents: [] });
  const writes: unknown[] = [];
  context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    writes.push([init.method, url, init.credentials, body]);
    return Response.json({ ...session, ...body });
  });
  const render = (mode: "relay" | "lan", inheritsApprovalMode = false, canSetApprovalMode = mode === "relay") => act(() => root.render(
    createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
      createElement(ClientCapabilitiesContext.Provider, { value: browserCapabilities({ device: { mode }, canSetApprovalMode }, false) },
        createElement(ComposerToolbar, { token: "", session: client.getQueryData(queryKeys.session(session.id)) ?? session, inheritsApprovalMode }))))));
  const trigger = () => host.querySelector<HTMLButtonElement>(`button[aria-label^="${t("composer.projectApproval")}:"]`);
  await render("lan");
  assert.equal(trigger(), null);
  await render("relay", false, false);
  assert.equal(trigger(), null);
  await render("relay", true);
  assert.equal(trigger(), null);
  await render("relay");
  for (const approvalMode of ["full", "ask", "auto"]) {
    await act(() => trigger()!.click());
    assert.equal(document.querySelector(`button[aria-label="${t("composer.aiApproval")}"]`), null);
    const label = t(`composer.projectApproval.${approvalMode}`);
    await act(() => document.querySelector<HTMLButtonElement>(`[role="radio"][aria-label="${label}"]`)!.click());
    assert.deepEqual(writes.at(-1), ["PATCH", "/d/paired/api/sessions/main", "same-origin", { approvalMode }]);
    assert.deepEqual(client.getQueryData(queryKeys.sessions()), { sessions: [{ ...session, approvalMode }] });
    await render("relay");
    assert.equal(trigger()?.getAttribute("aria-label"), `${t("composer.projectApproval")}: ${label}`);
  }
  assert.equal(writes.length, 3);
});

test("changing a generic ACP reviewer updates only the current session", async context => {
  const { SessionApprovalPicker } = await server.ssrLoadModule("/src/components/ProjectComposerControls.tsx");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const session = {
    id: "first", title: "", provider: "local_agent:acp_fixture", model: "auto", activeMode: "chat", modeLease: "none",
    pinned: false, pinnedOrder: 0, createdAt: "", updatedAt: "", lastActivityAt: "", running: false,
    backgroundProcessCount: 0, approvalMode: "auto", approvalModel: { enabled: true },
  };
  const other = { ...session, id: "second", approvalModel: undefined };
  client.setQueryData(queryKeys.sessions(), { sessions: [session, other] });
  client.setQueryData(queryKeys.providers(), { providers: [{ id: "api", displayName: "API", models: [{ id: "reviewer" }] }] });
  const custom = { id: "local_agent:acp_custom", displayName: "My ACP", command: "my-cli", args: ["acp"], enabled: true };
  const disabled = { ...custom, id: "local_agent:acp_disabled", enabled: false };
  const offline = { ...custom, id: "local_agent:acp_offline", displayName: "Offline CLI" };
  client.setQueryData(queryKeys.agents(), { agents: [custom, disabled, offline] });
  await client.prefetchQuery({ queryKey: queryKeys.acpCatalog(offline.id), queryFn: () => { throw new Error("offline"); } });
  for (const agent of [custom, disabled]) {
    client.setQueryData(queryKeys.acpCatalog(agent.id), {
      status: "ready", models: [{ id: "review", displayName: agent.enabled ? "Custom reviewer" : "Disabled reviewer", reasoningOptions: [] }],
    });
  }
  const requests: unknown[] = [];
  const firstSave = Promise.withResolvers<void>();
  context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const patch = JSON.parse(String(init.body));
    requests.push([init.method, new URL(url, "http://localhost").pathname, patch]);
    if (requests.length === 1) await firstSave.promise;
    return Response.json({ ...session, ...patch });
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (current: unknown) => act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(AppTooltipProvider, null, createElement(SessionApprovalPicker, { token: "", session: current })))));
  const trigger = () => host.querySelector<HTMLButtonElement>(`button[aria-label^="${t("composer.projectApproval")}:"]`)!;
  const openSettings = async () => {
    await act(() => trigger().click());
    await act(() => document.querySelector<HTMLButtonElement>(`button[aria-haspopup="dialog"][aria-label="${t("composer.aiApproval")}"]`)!.click());
  };
  const assertClosed = () => {
    assert.equal(trigger().getAttribute("aria-expanded"), "false");
    assert.equal(document.querySelector('[role="radiogroup"]'), null);
    assert.equal(document.querySelector('[role="listbox"]'), null);
  };
  try {
    await render(session);
    await openSettings();
    const option = (name: string) => document.querySelector<HTMLElement>(`[role="option"][aria-label="${name}"]`);
    assert.equal(option("Disabled reviewer"), null);
    assert.ok(document.body.textContent?.includes(offline.displayName));
    await act(async () => option("Reviewer")!.click());
    const reviewer = { enabled: true, provider: "api", model: "reviewer" };
    assert.deepEqual(requests, [["PATCH", "/sessions/first", { approvalModel: reviewer }]]);
    assertClosed();
    // Radix restores trigger focus on the next task, even with the save still in flight.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    assert.ok(document.activeElement === trigger());
    await act(() => trigger().click());
    assertClosed();
    await act(async () => { firstSave.resolve(); });
    assert.deepEqual(client.getQueryData(queryKeys.sessions()), { sessions: [{ ...session, approvalModel: reviewer }, other] });
    await render({ ...session, approvalModel: reviewer });
    await openSettings();
    await act(() => option("Reviewer")!.click());
    assertClosed();
    assert.equal(requests.length, 1, "choosing the current reviewer dismisses without another save");
    await openSettings();
    await act(async () => option("Custom reviewer")!.click());
    const chosen = { enabled: true, provider: custom.id, model: "review" };
    assert.deepEqual(requests.at(-1), ["PATCH", "/sessions/first", { approvalModel: chosen }]);
    await render({ ...session, approvalModel: chosen });
    await openSettings();
    await act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label="${t("composer.followConversationModel")}"]`)!.click());
    assertClosed();
    assert.deepEqual(requests.at(-1), ["PATCH", "/sessions/first", { approvalModel: { enabled: true } }]);
    assert.deepEqual(client.getQueryData(queryKeys.sessions()), { sessions: [session, other] });
    await render(other);
    await openSettings();
    assert.equal(document.querySelector('[role="switch"]')?.getAttribute("aria-checked"), "false");
    assert.equal(document.querySelector('[role="option"]'), null);
  } finally {
    await act(() => root.unmount());
    host.remove();
    client.clear();
  }
});

test("approval mode and background process controls stay active while idle-masked and during external execution", async () => {
  const { ExternalAgentComposerShell, useExternalAgentComposerMask } = await server.ssrLoadModule("/src/components/ExternalAgentComposerShell.tsx");
  const { ComposerToolbar } = await server.ssrLoadModule("/src/components/ComposerToolbar.tsx");
  const { ClientCapabilitiesContext, desktopCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
  const sessionID = "masked-toolbar";
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } });
  let currentSession = {
    id: sessionID,
    title: "Notes",
    provider: "profile",
    model: "fixture",
    activeMode: "code" as const,
    modeLease: "session" as const,
    pinned: false,
    pinnedOrder: 0,
    createdAt: "2026-10-13T00:00:00Z",
    updatedAt: "2026-10-13T00:00:00Z",
    lastActivityAt: "2026-10-13T00:00:00Z",
    running: false,
    approvalMode: "ask" as const,
    backgroundProcessCount: 1,
  };
  const runningProcess = {
    processID: "proc-1",
    command: "npm run dev",
    cwd: "/project",
    running: true,
    status: "running",
    startedAt: "2026-10-11T00:00:00Z",
    execution: "sandbox",
  };
  client.setQueryData(queryKeys.session(sessionID), currentSession);
  client.setQueryData(queryKeys.externalAgents(sessionID), { bindings: [{ id: "bound-chat", name: "Gemini" }] });
  client.setQueryData(queryKeys.backgroundProcesses(sessionID), { processes: [runningProcess] });
  client.setQueryData(queryKeys.backgroundProcess(sessionID, runningProcess.processID), { process: runningProcess, output: [], truncated: false });
  client.setQueryData(queryKeys.providers(), { providers: [] });
  client.setQueryData(queryKeys.sessionUsage(sessionID), {
    contextUsedTokens: 0,
    contextWindow: 1000,
    contextEstimatedTokens: 0,
    messageEstimatedTokens: 0,
    promptOverheadEstimatedTokens: 0,
  });

  const patchBodies: unknown[] = [];
  const reviewer = { enabled: true, provider: "local_agent:codex", model: "review", codexAccountID: "a" };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const { pathname: path, searchParams } = new URL(String(url), "http://localhost");
    if (init?.method === "PATCH" && path === `/sessions/${sessionID}`) {
      const body = JSON.parse(String(init.body || "{}"));
      patchBodies.push(body);
      currentSession = { ...currentSession, ...body };
      return Response.json(currentSession);
    }
    if (path === "/desktop/agents") return Response.json({ agents: [
      { id: "local_agent:antigravity", command: "agy", args: ["acp"], enabled: true, displayName: "Antigravity" },
    ] });
    if (path === "/desktop/acp-catalog" && searchParams.get("provider") === "local_agent:antigravity") return Response.json({
      status: "ready", image: false, audio: false, embeddedContext: false,
      models: [{ id: "flash", displayName: "Flash", reasoningOptions: [], defaultReasoning: "" }],
    });
    if (path === "/desktop/codex/account") return Response.json({
      installed: true, active: "a", pending: false, accounts: [{ id: "a", signedIn: true, planEnabled: true }],
    });
    if (path === "/desktop/codex/models") return Response.json({
      models: [{ id: reviewer.model, displayName: "Review", reasoningOptions: [], defaultReasoning: "" }],
    });
    if (path === `/sessions/${sessionID}/children`) return Response.json({ children: [] });
    if (path === `/sessions/${sessionID}/command-approvals`) return Response.json({ approvals: [] });
    return Response.json({});
  };

  Object.assign(window, { puddingElectronDesktop: { widgetMCP: { config: async () => ({}) } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const noop = () => {};

  function Fixture({ externalRunning, session }: { externalRunning: boolean; session: typeof currentSession }) {
    const mask = useExternalAgentComposerMask("fixture", sessionID, externalRunning, externalRunning);
    const inputDisabled = Boolean(externalRunning ? { id: "bound-chat", name: "Gemini" } : mask.maskedAgent);
    return createElement(ExternalAgentComposerShell, {
      maskedStatus: mask.maskedAgent?.name,
      onUnlock: mask.unlock,
      onActivity: mask.onActivity,
      micActive: false,
    }, createElement(ComposerToolbar, {
      addBusy: false,
      allowLocalAgents: false,
      audioInputDisabled: false,
      cancelPending: false,
      compacting: false,
      context: { id: "ctx-1", surface: "project", name: "README.md" },
      inheritsApprovalMode: false,
      inputDisabled,
      mentionMenuOpen: false,
      reasoningEffort: "",
      sendEnabled: false,
      session,
      showSendButton: !externalRunning,
      showStopButton: externalRunning,
      steering: false,
      stopEnabled: externalRunning,
      submitPending: false,
      token: "fixture",
      uiContextEnabled: true,
      onAddClick: noop,
      onCancel: noop,
      onModelPickerClose: noop,
      onReasoningChange: noop,
      onUIContextEnabledChange: noop,
    }));
  }

  const render = (externalRunning: boolean) => act(async () => {
    root.render(createElement(QueryClientProvider, { client },
      createElement(AppTooltipProvider, null,
        createElement(ClientCapabilitiesContext.Provider, { value: desktopCapabilities },
          createElement(Fixture, { externalRunning, session: currentSession })))));
    await new Promise(resolve => setTimeout(resolve, 10));
  });

  try {
    await render(false);
    const unlockButton = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("agent.inputInPudding")}"]`);
    const approvalTrigger = () => host.querySelector<HTMLButtonElement>(`button[aria-label^="${t("composer.projectApproval")}: "]`);
    const processTrigger = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("composer.backgroundProcessesCount").replace("{count}", "1")}"]`);
    const addTrigger = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("composer.addMenuTitle")}"]`);
    const uiContextTrigger = () => host.querySelector<HTMLButtonElement>("[data-ui-context]");
    const modelTrigger = () => host.querySelector<HTMLButtonElement>(`button[aria-label^="${t("session.model")}: "]`);

    assert.ok(unlockButton());
    assert.ok(approvalTrigger());
    assert.ok(processTrigger());
    assert.ok(addTrigger());
    assert.ok(uiContextTrigger());
    assert.ok(modelTrigger());
    assert.equal(approvalTrigger()?.closest("[inert]"), null);
    assert.equal(processTrigger()?.closest("[inert]"), null);
    assert.ok(addTrigger()?.closest("[inert]"));
    assert.ok(uiContextTrigger()?.closest("[inert]"));
    assert.ok(modelTrigger()?.closest("[inert]"));

    await act(async () => { approvalTrigger()!.click(); await new Promise(resolve => setTimeout(resolve, 10)); });
    const radioGroup = document.querySelector('[role="radiogroup"]');
    assert.ok(radioGroup, "approval picker popover opens while idle-masked");
    const autoOption = () => document.querySelector<HTMLButtonElement>(`button[role="radio"][aria-label="${t("composer.projectApproval.auto")}"]`)!;
    const toggle = () => document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${t("composer.aiApproval")}"]`);
    const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
    const hoverAuto = () => act(async () => {
      autoOption().dispatchEvent(new dom.window.MouseEvent("pointerover", { bubbles: true }));
    });
    assert.equal(toggle(), null);
    await hoverAuto();
    assert.equal(toggle()?.getAttribute("aria-checked"), "false");
    assert.equal(autoOption().getAttribute("aria-checked"), "false");
    assert.deepEqual(patchBodies, [], "opening auto settings does not change the mode");
    await act(async () => { autoOption().click(); await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.deepEqual(patchBodies, [{ approvalMode: "auto" }]);
    assert.ok(unlockButton(), "changing approval mode keeps composer masked");
    await render(false);

    await act(async () => approvalTrigger()!.click());
    assert.equal(toggle(), null);
    const arrow = document.querySelector<HTMLButtonElement>(`button[aria-haspopup="dialog"][aria-label="${t("composer.aiApproval")}"]`)!;
    await act(async () => { arrow.dispatchEvent(new dom.window.MouseEvent("pointerover", { bubbles: true })); });
    assert.ok(toggle(), "hovering the arrow directly opens the settings");
    await act(async () => arrow.click());
    assert.ok(toggle(), "clicking the hovered arrow keeps the settings open");
    assert.deepEqual(patchBodies, [{ approvalMode: "auto" }]);
    assert.equal(toggle()?.getAttribute("aria-checked"), "false");
    assert.equal(options().length, 0);
    const changeReviewer = async (control: HTMLElement, expected: object) => {
      await act(async () => control.click());
      assert.deepEqual(patchBodies.at(-1), { approvalModel: expected });
      await render(false);
    };
    await changeReviewer(toggle()!, { enabled: true });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.ok(options().some(option => option.textContent === "Flash"));
    const reviewOption = () => options().find(option => option.textContent === "Review")!;
    const reopenSettings = async () => {
      assert.equal(toggle(), null);
      assert.equal(approvalTrigger()?.getAttribute("aria-expanded"), "false");
      await act(() => approvalTrigger()!.click());
      await hoverAuto();
    };
    await changeReviewer(reviewOption(), reviewer);
    await reopenSettings();
    assert.equal(reviewOption().dataset.checked, "true");
    await changeReviewer(toggle()!, { ...reviewer, enabled: false });
    assert.equal(options().length, 0);
    await changeReviewer(toggle()!, reviewer);
    assert.equal(reviewOption().dataset.checked, "true");
    const follow = document.querySelector<HTMLButtonElement>(`button[aria-label="${t("composer.followConversationModel")}"]`);
    await changeReviewer(follow!, { enabled: true });
    await reopenSettings();
    assert.equal(reviewOption().dataset.checked, "false");
    await act(async () => autoOption().click());
    // Radix restores focus on the next task. Opening another popover before
    // then makes that focus change dismiss it immediately.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    assert.ok(document.activeElement === approvalTrigger(), "focus returns to the approval trigger");

    await act(async () => { processTrigger()!.click(); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.ok(document.body.textContent?.includes(runningProcess.command), "background process popover opens while idle-masked");

    await render(true);
    assert.equal(unlockButton(), null);
    const stopTrigger = host.querySelector<HTMLButtonElement>(`button[aria-label="${t("composer.stop")}"]`);
    assert.equal(approvalTrigger()?.closest("[inert]"), null);
    assert.equal(processTrigger()?.closest("[inert]"), null);
    assert.equal(stopTrigger?.closest("[inert]"), null);
    assert.ok(addTrigger()?.closest("[inert]"));
    assert.ok(uiContextTrigger()?.closest("[inert]"));
    assert.ok(modelTrigger()?.closest("[inert]"));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    globalThis.fetch = originalFetch;
    Reflect.deleteProperty(window, "puddingElectronDesktop");
  }
});

test("the dialog issues invitations on demand, copies the displayed text and explains each supported client", async () => {
  const sessionID = "session-a";
  const endpoint = "/sessions/session-a/mcp-agents";
  const bindings = [
    { id: "agent_111111", name: "first-client", title: "  Example   App  ", iconPNGBase64: "iVBORw0KGgo=" },
    { id: "agent_222222", name: "second-client", title: "example-app-mcp-client" },
    { id: "agent_333333", name: "gemini-pudding-dev-3c7f11-client" },
    { id: "agent_444444", name: "Custom Agent" },
  ];
  const config = { command: "/Applications/Pudding Test.app/bin/puddingd", args: ["mcp", "--home", "/Test Home"] };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } });
  client.setQueryData(queryKeys.session(sessionID), { id: sessionID, title: "Notes" });
  client.setQueryData(queryKeys.externalAgents(sessionID), { bindings: [...bindings] });
  let canCopy = false, invitations = 0, configReads = 0;
  const copied: string[] = [], revoked: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => {
    if (!canCopy) throw new Error("Clipboard unavailable");
    copied.push(value);
  } } });
  const redemptionListeners = new Map<string, () => void>();
  Object.assign(window, { puddingElectronDesktop: { widgetMCP: {
    config: async () => { configReads++; return config; },
    status: async () => ({ connectedCount: 0, hasBound: true }),
    onStatusChanged: () => () => {},
    onInviteRedeemed: (invite: string, listener: () => void) => {
      redemptionListeners.set(invite, listener);
      return () => redemptionListeners.delete(invite);
    },
  } } });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url), "http://localhost").pathname;
    if (init?.method === "POST" && path === endpoint) {
      invitations++;
      return Response.json({ invite: `test-${invitations}`, expiresAt: new Date(Date.now() + (invitations === 2 ? -1 : 600_000)).toISOString() });
    }
    if (init?.method === "DELETE") { revoked.push(path); return Response.json({ ok: true }); }
    assert.equal(path, endpoint);
    return Response.json({ bindings: bindings.filter(b => !revoked.includes(endpoint + "/" + b.id)) });
  };
  const button = (name: string) => {
    const found = Array.from(document.querySelectorAll("button")).find(el => (el.getAttribute("aria-label") ?? el.textContent.trim()) === name);
    assert.ok(found, name);
    return found;
  };
  const run = async (action: () => void) => {
    await act(async () => { action(); await new Promise(resolve => setTimeout(resolve, 10)); });
  };
  const wasOnline = onlineManager.isOnline();
  try {
    onlineManager.setOnline(false);
    await run(() => root.render(createElement(StrictMode, null, createElement(QueryClientProvider, { client },
      createElement(ExternalAgentsDialog, { token: "fixture", sessionID, onClose() {} })))));
    await run(() => {});
    assert.equal(invitations, 0);
    assert.deepEqual(copied, []);
    assert.equal(configReads, 0);
    const message = t("agent.invitation", { code: "test-1" });
    const dialog = document.querySelector('[role="dialog"]')!;
    assert.ok(!dialog.textContent.includes(message));
    assert.ok(dialog.textContent.includes(t("agent.manage")));
    await run(() => client.setQueryData(queryKeys.session(sessionID), {id: sessionID, title: "Notes", running: true}));
    assert.equal(button(t("agent.replace")).disabled, true);
    assert.ok(dialog.textContent.includes(t("agent.replaceBusy")));
    await run(() => client.setQueryData(queryKeys.session(sessionID), {id: sessionID, title: "Notes", running: false}));
    const items = () => Array.from(document.querySelectorAll("li [data-agent-label]"), el => el.textContent.trim());
    assert.deepEqual(items(), ["Example App · 111111", "Example App · 222222", "Gemini", "Custom Agent"]);
    const image = dialog.querySelector("li img");
    assert.equal(image?.getAttribute("src"), `data:image/png;base64,${bindings[0].iconPNGBase64}`);
    await run(() => image?.dispatchEvent(new Event("error")));
    assert.equal(dialog.querySelector("li img"), null);
    assert.ok(dialog.querySelector("li svg"));
    assert.equal(document.querySelectorAll("li [data-agent-label]")[1]?.getAttribute("title"), bindings[1].name);
    await run(() => button(t("agent.disconnectAgent", { name: "Example App · 222222" })).click());
    assert.deepEqual(revoked, [endpoint + "/agent_222222"]);
    assert.deepEqual(items(), ["Example App", "Gemini", "Custom Agent"]);

    await run(() => button(t("agent.replace")).click());
    assert.equal(document.querySelector('[role="alert"]')?.textContent, t("agent.manualCopy"));
    assert.ok(dialog.textContent.includes(message));
    canCopy = true;
    await run(() => button(t("agent.replace")).click());
    await run(() => button(t("common.copied")).click());
    assert.deepEqual(copied, [message, message]);
    assert.equal(invitations, 1);
    assert.equal(document.querySelector('[role="alert"]'), null);
    assert.deepEqual(items(), ["Example App", "Gemini", "Custom Agent"], "issuing an invitation preserves the current bindings");
    await run(() => {
      bindings.splice(0, bindings.length, { id: "agent_666666", name: "New agent" });
      redemptionListeners.get("test-1")!();
    });
    assert.ok(dialog.textContent.includes(t("agent.redeemed")));
    assert.deepEqual(items(), ["New agent"]);
    assert.ok(!dialog.textContent.includes(message));
    assert.equal(dialog.querySelector('button[aria-label="' + t("common.copied") + '"]'), null);
    assert.equal(dialog.querySelector('button[aria-label="' + t("agent.invite") + '"]'), null);
    await run(() => button(t("agent.newInvite")).click());
    await run(() => {});
    assert.ok(dialog.textContent.includes(t("agent.expired")));
    assert.ok(!dialog.textContent.includes("test-2"));
    await run(() => button(t("agent.newInvite")).click());
    assert.ok(dialog.textContent.includes(t("agent.invitation", { code: "test-3" })));
    const third = t("agent.invitation", { code: "test-3" });
    assert.deepEqual(copied, [message, message, third]);

    await run(() => button(t("agent.setup")).click());
    const commandDeadline = Date.now() + 2_000;
    while (!dialog.querySelector("code") && Date.now() < commandDeadline) {
      await run(() => {});
    }
    const command = dialog.querySelector("code");
    assert.ok(command, "the MCP command renders after its configuration loads");
    assert.equal(configReads, 1);
    assert.equal(command.textContent, '"/Applications/Pudding Test.app/bin/puddingd" mcp --home "/Test Home"');
    const selection = dom.window.getSelection()!;
    selection.selectAllChildren(command);
    assert.equal(selection.toString(), command.textContent);
    assert.equal(dialog.querySelectorAll('[role="tab"]').length, 3);
    await run(() => button(t("agent.copyCommand")).click());
    assert.deepEqual(copied, [message, message, third, command.textContent]);
    const selectClient = async (name: string) => {
      const tab = Array.from(dialog.querySelectorAll<HTMLElement>('[role="tab"]')).find(el => el.textContent === name);
      assert.ok(tab, name);
      await run(() => tab.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 })));
      return dialog.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')!;
    };
    const codex = await selectClient("Codex");
    assert.equal(codex.querySelector("code")?.textContent, `[mcp_servers.pudding]\ncommand = ${JSON.stringify(config.command)}\nargs = ${JSON.stringify(config.args)}`);
    const agy = await selectClient("Antigravity");
    assert.deepEqual(JSON.parse(agy.querySelector("code")!.textContent), { mcpServers: { pudding: config } });

    await run(() => agy.querySelector<HTMLButtonElement>("button")!.click());
    assert.deepEqual(JSON.parse(copied.at(-1)!), { mcpServers: { pudding: config } });

    let opened = 0;
    await run(() => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
      createElement(BoundAgentIcons, { sessionID, token: "fixture", onOpen: () => { opened++; } })))));
    const badge = host.querySelector('button[aria-haspopup="dialog"]')!;
    assert.equal(redemptionListeners.size, 0);
    assert.equal(badge.getAttribute("aria-label"), t("agent.linkedNames", { names: "New agent" }));
    assert.equal(badge.querySelectorAll("img, svg").length, 1);
    const app = { name: "antigravity-client", title: "Antigravity", iconPNGBase64: "iVBORw0KGgo=" };
    await run(() => client.setQueryData(queryKeys.externalAgents(sessionID), { bindings: [
      { id: "agent-a", ...app }, { id: "agent-b", ...app },
    ] }));
    const badges = host.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    assert.equal(badges.length, 2);
    for (const button of badges) {
      assert.equal(button.getAttribute("aria-label"), t("agent.linkedNames", { names: app.title }));
      assert.equal(button.querySelector("img")?.getAttribute("src"), `data:image/png;base64,${app.iconPNGBase64}`);
      await run(() => button.click());
    }
    assert.equal(opened, 2);
    await run(() => client.setQueryData(queryKeys.externalAgents(sessionID), { bindings: [] }));
    assert.equal(host.querySelector("button"), null);

    await run(() => root.render(createElement(QueryClientProvider, { client },
      createElement(ExternalAgentsDialog, { token: "fixture", sessionID, onClose() {} }))));
    assert.equal(button(t("agent.setup")).getAttribute("aria-expanded"), "false");
    assert.equal(invitations, 3, "opening setup does not spend an invitation");
  } finally {
    await act(async () => root.unmount());
    onlineManager.setOnline(wasOnline);
    client.clear();
    host.remove();
    globalThis.fetch = originalFetch;
    Reflect.deleteProperty(window, "puddingElectronDesktop");
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("first-time setup wizard advances automatically on MCP connection and exits permanently after one binding", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } });
  const bindingsBySession = new Map<string, Array<{ id: string; name: string }>>([
    ["session-first", []],
    ["session-fresh", []],
    ["session-next", []],
  ]);
  for (const sid of bindingsBySession.keys()) {
    client.setQueryData(queryKeys.session(sid), { id: sid, title: sid });
    client.setQueryData(queryKeys.externalAgents(sid), { bindings: bindingsBySession.get(sid) });
  }
  const config = { command: "/Applications/Pudding Test.app/bin/puddingd", args: ["mcp", "--home", "/Test Home"] };
  let connectedCount = 0;
  let hasBound = false;
  let invitations = 0;
  const statusListeners = new Set<() => void>();
  const redemptionListeners = new Map<string, () => void>();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
  Object.assign(window, { puddingElectronDesktop: { widgetMCP: {
    config: async () => config,
    status: async () => ({ connectedCount, hasBound }),
    onStatusChanged: (listener: () => void) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    onInviteRedeemed: (invite: string, listener: () => void) => {
      redemptionListeners.set(invite, listener);
      return () => redemptionListeners.delete(invite);
    },
  } } });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url), "http://localhost").pathname;
    const match = path.match(/^\/sessions\/([^/]+)\/mcp-agents$/);
    assert.ok(match, path);
    const sid = match[1];
    if (init?.method === "POST") {
      invitations++;
      return Response.json({ invite: `wiz-${invitations}`, expiresAt: new Date(Date.now() + 600_000).toISOString() });
    }
    return Response.json({ bindings: bindingsBySession.get(sid) ?? [] });
  };
  const button = (name: string) => {
    const found = Array.from(document.querySelectorAll("button")).find(el => (el.getAttribute("aria-label") ?? el.textContent.trim()) === name);
    assert.ok(found, name);
    return found;
  };
  const optionalButton = (name: string) =>
    Array.from(document.querySelectorAll("button")).find(el => (el.getAttribute("aria-label") ?? el.textContent.trim()) === name);
  const run = async (action: () => void) => {
    await act(async () => { action(); await new Promise(resolve => setTimeout(resolve, 15)); });
  };
  const currentStepText = () => document.querySelector('[role="dialog"] ol [aria-current="step"]')?.textContent ?? "";
  const wasOnline = onlineManager.isOnline();
  try {
    onlineManager.setOnline(false);
    await run(() => root.render(createElement(StrictMode, null, createElement(QueryClientProvider, { client },
      createElement(ExternalAgentsDialog, { token: "fixture", sessionID: "session-first", onClose() {} })))));
    await run(() => {});

    const dialog = () => document.querySelector('[role="dialog"]')!;
    assert.ok(dialog().querySelector(`ol[aria-label="${t("agent.setupSteps")}"]`));
    assert.ok(currentStepText().includes(t("agent.stepSetup")));
    assert.equal(dialog().querySelectorAll('[role="tab"]').length, 3);
    assert.ok(dialog().textContent.includes(t("agent.waitingMCP")));
    assert.equal(optionalButton(t("agent.invite")), undefined);

    await run(() => button(t("agent.nextStep")).click());
    assert.ok(currentStepText().includes(t("agent.stepInvite")));
    assert.ok(optionalButton(t("agent.invite")));
    assert.ok(!dialog().textContent.includes(t("agent.mcpConnectedHint")));

    await run(() => button(t("agent.backToSetup")).click());
    assert.ok(currentStepText().includes(t("agent.stepSetup")));
    assert.equal(optionalButton(t("agent.invite")), undefined);

    // Connecting MCP while on step 1 automatically advances to step 2.
    connectedCount = 1;
    await run(() => { for (const listener of statusListeners) listener(); });
    await run(() => {});
    assert.ok(currentStepText().includes(t("agent.stepInvite")));
    assert.ok(dialog().textContent.includes(t("agent.mcpConnectedHint")));
    assert.ok(optionalButton(t("agent.invite")));

    // Going back lets the user review setup without being bounced back to step 2.
    await run(() => button(t("agent.backToSetup")).click());
    await run(() => {});
    assert.ok(currentStepText().includes(t("agent.stepSetup")));
    assert.ok(dialog().textContent.includes(t("agent.mcpConnected")));
    assert.equal(optionalButton(t("agent.invite")), undefined);

    // Unbound close & reopen still enters first-time mode; if MCP is already online, lands on step 2 directly.
    await run(() => root.render(createElement(StrictMode, null, createElement(QueryClientProvider, { client },
      createElement(ExternalAgentsDialog, { token: "fixture", sessionID: "session-fresh", onClose() {} })))));
    await run(() => {});
    assert.ok(currentStepText().includes(t("agent.stepInvite")));
    assert.ok(dialog().textContent.includes(t("agent.mcpConnectedHint")));
    assert.ok(optionalButton(t("agent.backToSetup")));

    // Redeeming the first invite preserves confirmation state and permanently exits first-time mode.
    await run(() => button(t("agent.invite")).click());
    await run(() => {
      bindingsBySession.set("session-fresh", [{ id: "agent_first1", name: "antigravity-client", title: "Antigravity" }]);
      hasBound = true;
      redemptionListeners.get("wiz-1")!();
      for (const listener of statusListeners) listener();
    });
    await run(() => {});
    assert.ok(dialog().textContent.includes(t("agent.redeemed")));
    assert.equal(dialog().querySelector("ol"), null);
    assert.ok(dialog().textContent.includes(t("agent.manage")));
    assert.ok(dialog().textContent.includes("Antigravity"));
    assert.equal(button(t("agent.setup")).getAttribute("aria-expanded"), "false");

    // A later unbound conversation starts straight in the regular panel without repeating the wizard.
    await run(() => root.render(createElement(StrictMode, null, createElement(QueryClientProvider, { client },
      createElement(ExternalAgentsDialog, { token: "fixture", sessionID: "session-next", onClose() {} })))));
    await run(() => {});
    assert.equal(dialog().querySelector("ol"), null);
    assert.ok(dialog().textContent.includes(t("agent.connect")));
    assert.ok(optionalButton(t("agent.invite")));
    assert.equal(optionalButton(t("agent.nextStep")), undefined);
    assert.equal(button(t("agent.setup")).getAttribute("aria-expanded"), "false");
  } finally {
    await act(async () => root.unmount());
    onlineManager.setOnline(wasOnline);
    client.clear();
    host.remove();
    globalThis.fetch = originalFetch;
    Reflect.deleteProperty(window, "puddingElectronDesktop");
    Reflect.deleteProperty(navigator, "clipboard");
  }
});
