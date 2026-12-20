import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLTextAreaElement", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
dom.window.HTMLElement.prototype.scrollTo ??= () => {};
Object.defineProperty(dom.window, "matchMedia", { configurable: true, value: (media: string) => ({
  media, matches: false, addEventListener() {}, removeEventListener() {},
}) });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { GeneralSettings } = await server.ssrLoadModule("/src/components/settings/GeneralSettings.tsx");
const { CommandApprovalsDialog } = await server.ssrLoadModule("/src/components/session-rail/CommandApprovalsDialog.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const key = "developer_approval_diagnostics";
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
after(() => dom.window.close());

async function mount(Component: typeof GeneralSettings, props: Record<string, unknown>, settings: Record<string, string> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnMount: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.settings(), { settings });
  client.setQueryData(queryKeys.commandApprovals("session"), {
    diagnosticsEnabled: true, projectDirs: [], grantCount: 1, reusedCount: 7,
    approvalReasons: { ask_mode: 2 }, reuseMissReasons: { arguments_changed: 1 },
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
        createElement(Component, { token: "fixture", ...props }))));
      await tick();
    });
  } catch (error) {
    await act(async () => root.unmount()); client.clear(); container.remove();
    if (error instanceof AggregateError) throw new Error(error.errors.map(String).join("\n"), { cause: error });
    throw error;
  }
  return { client, container, cleanup: async () => {
    await act(async () => root.unmount()); client.clear(); container.remove();
  } };
}

test("Antigravity startup environment defaults to 80%, saves independently and allows explicit inheritance", async (t) => {
  setLocale("zh-CN");
  const { AgentSettings } = await server.ssrLoadModule("/src/components/settings/AgentSettings.tsx");
  const settings = { compact_auto_threshold_percent: "65" };
  const general = await mount(GeneralSettings, { view: "advanced", onDirtyChange() {} }, settings);
  try {
    assert.equal(general.container.querySelector<HTMLInputElement>("#pudding-auto-compact-threshold")!.value, "65");
    assert.equal(general.container.querySelector("#pudding-agy-auto-compact-override"), null);
  } finally { await general.cleanup(); }
  const key = "AGY_CLI_AUTO_COMPACT_OVERRIDE";
  const writes: Record<string, string>[] = [];
  let agents: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const path = decodeURIComponent(new URL(url, "http://localhost").pathname);
    if (path === "/desktop/codex/account") return Response.json({ installed: false, accounts: [], active: "", pending: false });
    if (path === "/desktop/agents" && init.method !== "POST") return Response.json({ agents });
    assert.equal(path, init.method === "POST" ? "/desktop/agents" : "/desktop/agents/local_agent:antigravity");
    const input = JSON.parse(String(init.body));
    const env = input.env ?? {};
    if (env[key] === "101%") return Response.json({ error: "agent_invalid_threshold" }, { status: 400 });
    if (env[key]) env[key] = env[key].trim().toUpperCase();
    writes.push(env);
    agents = [{ ...input, id: "local_agent:antigravity", env }];
    return Response.json(agents[0]);
  });
  const ui = await mount(AgentSettings, {}, settings);
  const click = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    assert.ok(button, selector);
    await act(async () => { button.click(); await tick(); });
  };
  const field = (name: string, index = 0) => document.querySelectorAll<HTMLInputElement>(`[data-agent-field="${name}"]`)[index];
  const edit = async (name: string, text: string, index = 0) => {
    const control = field(name, index);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(control, text);
      control.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  };
  const save = () => click('[data-agent-action="save"]');
  try {
    await act(tick);
    await click('[data-agent-preset="agy"]');
    assert.equal(document.querySelector('[data-agent-threshold="80%"]')?.getAttribute("aria-pressed"), "true");
    assert.equal(field("env-key"), undefined);
    await click('[data-agent-threshold="90%"]');
    assert.equal(document.querySelector('[data-agent-threshold="90%"]')?.getAttribute("aria-pressed"), "true");
    await click('[data-agent-threshold="custom"]');
    assert.equal(field("threshold").value, "90%");
    await edit("threshold", " 800k ");
    await click('[data-agent-action="add-env"]');
    await edit("env-key", "LANG");
    await edit("env-value", "en=x");
    await save();
    await click('[data-agent-action="edit"]');
    assert.equal(field("threshold").value, "800K");
    assert.equal(field("env-key").value, "LANG");
    assert.equal(field("env-value").value, "en=x");
    await edit("threshold", "101%");
    await save();
    assert.equal(document.querySelector('[data-agent-dialog] [role="alert"]')?.textContent, translate("agents.agyAutoThresholdInvalid"));
    assert.deepEqual(agents[0].env, { [key]: "800K", LANG: "en=x" }, "a rejected override must not overwrite the last saved value");
    await click('[data-agent-threshold="80%"]');
    await click('[data-agent-action="add-env"]');
    await edit("env-key", "LANG", 1);
    await edit("env-value", "zh", 1);
    await save();
    assert.equal(document.querySelector('[data-agent-dialog] [role="alert"]')?.textContent, translate("agents.invalidEnv"));
    await edit("env-key", key, 1);
    await save();
    assert.equal(document.querySelector('[data-agent-dialog] [role="alert"]')?.textContent, translate("agents.invalidEnv"));
    await click('[data-agent-action="remove-env"]');
    await click('[data-agent-action="remove-env"]');
    await click('[data-agent-threshold=""]');
    await save();
    assert.deepEqual(writes, [{ [key]: "800K", LANG: "en=x" }, {}]);
    assert.deepEqual(ui.client.getQueryData<any>(queryKeys.settings()).settings, settings);
    await click('[data-agent-action="edit"]');
    assert.equal(document.querySelector('[data-agent-threshold=""]')?.getAttribute("aria-pressed"), "true");
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  test(`${locale}: tool result text belongs to conversation display, defaults on and saves opt-out`, async () => {
    setLocale(locale);
    const originalFetch = globalThis.fetch;
    const writes: Record<string, string>[] = [];
    const textKey = "tool_output_text_enabled";
    globalThis.fetch = async (_input, init) => {
      assert.equal(init?.method, "PUT");
      writes.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    };
    let ui = await mount(GeneralSettings, { view: "advanced", onDirtyChange() {} });
    try {
      const toggle = ui.container.querySelector<HTMLButtonElement>("#pudding-tool-output-text")!;
      assert.ok(toggle);
      assert.equal(toggle.getAttribute("aria-checked"), "true");
      const section = toggle.closest("section")!;
      assert.equal(section.querySelector("h3")?.textContent, translate("settings.general.display", locale));
      assert.equal(section.querySelector("#pudding-approval-diagnostics"), null);
      await act(async () => { toggle.click(); await tick(); });
      const deadline = Date.now() + 3000;
      while (ui.client.isMutating() && Date.now() < deadline) await act(async () => { await tick(); });
      assert.equal(ui.client.isMutating(), 0);
      assert.deepEqual(writes, [{ [textKey]: "false" }]);
      assert.equal(toggle.getAttribute("aria-checked"), "false");
      assert.equal(ui.client.getQueryData<any>(queryKeys.settings()).settings[textKey], "false");
      await ui.cleanup();
      ui = await mount(GeneralSettings, { view: "advanced", onDirtyChange() {} }, writes[0]);
      assert.equal(ui.container.querySelector("#pudding-tool-output-text")?.getAttribute("aria-checked"), "false", "saved opt-out survives reopening settings");
    } finally { await ui.cleanup(); globalThis.fetch = originalFetch; }
  });

  test(`${locale}: developer diagnostics default off and save an explicit choice`, async () => {
    setLocale(locale);
    const originalFetch = globalThis.fetch;
    const writes: unknown[] = [];
    globalThis.fetch = async (_input, init) => {
      assert.equal(init?.method, "PUT");
      writes.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    };
    const ui = await mount(GeneralSettings, { view: "advanced", onDirtyChange() {} });
    try {
      const toggle = ui.container.querySelector<HTMLButtonElement>("#pudding-approval-diagnostics")!;
      assert.ok(toggle);
      assert.equal(toggle.getAttribute("aria-checked"), "false");
      assert.ok(ui.container.textContent?.includes(translate("settings.general.approvalDiagnostics", locale)));
      for (const enabled of [true, false]) {
        await act(async () => { toggle.click(); await tick(); });
        const deadline = Date.now() + 3000;
        while (ui.client.isMutating() && Date.now() < deadline) await act(async () => { await tick(); });
        assert.equal(ui.client.isMutating(), 0);
        assert.equal(toggle.getAttribute("aria-checked"), String(enabled));
        assert.equal(ui.client.getQueryData<{ settings: Record<string, string> }>(queryKeys.settings())?.settings[key], String(enabled));
      }
      assert.deepEqual(writes, [{ [key]: "true" }, { [key]: "false" }]);
    } finally { await ui.cleanup(); globalThis.fetch = originalFetch; }
  });
}

test("Windows opens voice settings and advanced ASR controls without native Mac DSP options", async t => {
  const { SettingsDialog } = await server.ssrLoadModule("/src/components/SettingsPage.tsx");
  const { openSettings, setSettingsSection, useSettingsDialogStore } = await server.ssrLoadModule("/src/state/settingsDialogStore.ts");
  const previous = useSettingsDialogStore.getState();
  const shell = document.documentElement.dataset.shell;
  t.after(() => {
    useSettingsDialogStore.setState(previous);
    if (shell === undefined) delete document.documentElement.dataset.shell;
    else document.documentElement.dataset.shell = shell;
  });
  document.documentElement.dataset.shell = "electron-windows";
  openSettings("voice");
  const ui = await mount(SettingsDialog, { token: "" });
  try {
    assert.ok(document.querySelector('[data-settings-page="voice"]'));
    assert.ok(document.querySelector('[data-settings-section="voice"]'));
    await act(async () => {
      ui.client.setQueryData(queryKeys.audioConfig(), { config: {
        driver: { type: "portaudio" }, aec: {}, ns: {},
        asr: { vad: { threshold: 0.6, minEnergy: 0.01, prerollMillis: 500, minSilenceMillis: 400, minSpeechMillis: 300 } },
      } });
      await tick();
    });
    await act(() => setSettingsSection("advanced"));
    assert.ok(document.querySelector('[data-settings-page="advanced"]'));
    assert.ok(ui.client.getQueryState(queryKeys.audioConfig()));
    assert.equal(document.querySelector<HTMLInputElement>("#pudding-voice-vad-threshold")?.value, "0.6");
    assert.equal(document.querySelector("#pudding-voice-aec-enabled"), null);
    document.documentElement.dataset.shell = "electron-mac";
    await act(() => setSettingsSection("voice"));
    assert.ok(document.querySelector('[data-settings-page="voice"]'));
    assert.ok(document.querySelector('[data-settings-section="voice"]'));
    assert.ok(ui.client.getQueryState(queryKeys.audioConfig()));
    await act(() => setSettingsSection("advanced"));
    assert.ok(document.querySelector("#pudding-voice-aec-enabled"));
  } finally {
    await ui.cleanup();
  }
});

for (const windows of [false, true]) test(`Live diagnostics on ${windows ? "Windows" : "Mac"} require opt-in and keep the folder accessible after disabling`, async t => {
  setLocale("zh-CN");
  const props = { view: "advanced", onDirtyChange() {} };
  const selector = "#pudding-live-audio-diagnostics";
  const key = "developer_live_audio_diagnostics";
  const browser = await mount(GeneralSettings, props);
  try {
    assert.equal(browser.container.querySelector(selector), null);
  } finally { await browser.cleanup(); }
  const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
  const bridge = Object.getOwnPropertyDescriptor(window, "puddingElectronDesktop");
  let opened = 0;
  const shell = document.documentElement.dataset.shell;
  document.documentElement.dataset.shell = windows ? "electron-windows" : "electron-mac";
  Object.defineProperty(navigator, "platform", { configurable: true, value: windows ? "Win32" : "MacIntel" });
  Object.defineProperty(window, "puddingElectronDesktop", { configurable: true, value: {
    openLiveDiagnostics: async () => { opened++; return true; },
  } });
  t.after(() => {
    if (shell === undefined) delete document.documentElement.dataset.shell;
    else document.documentElement.dataset.shell = shell;
    if (platform) Object.defineProperty(navigator, "platform", platform);
    else Reflect.deleteProperty(navigator, "platform");
    if (bridge) Object.defineProperty(window, "puddingElectronDesktop", bridge);
    else Reflect.deleteProperty(window, "puddingElectronDesktop");
  });
  const writes: Record<string, string>[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    assert.equal(init.method, "PUT");
    writes.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });
  for (const enabled of [true, false]) {
    const ui = await mount(GeneralSettings, props, writes.at(-1));
    try {
      const toggle = ui.container.querySelector<HTMLButtonElement>(selector)!;
      const desc = windows ? "settings.general.liveAudioDiagnosticsWindowsDesc" : "settings.general.liveAudioDiagnosticsDesc";
      assert.ok(ui.container.textContent?.includes(translate(desc)));
      assert.equal(toggle.getAttribute("aria-checked"), String(!enabled));
      await act(async () => { toggle.click(); await tick(); });
      assert.equal(toggle.getAttribute("aria-checked"), String(enabled));
      assert.deepEqual(writes.at(-1), { [key]: String(enabled) });
      assert.equal(ui.container.querySelector("#pudding-approval-diagnostics")?.getAttribute("aria-checked"), "false");
      if (!enabled) {
        const open = [...ui.container.querySelectorAll("button")].find(button => button.textContent === translate("settings.general.openLiveDiagnostics"));
        assert.ok(open);
        await act(async () => open.click());
        assert.equal(opened, 1);
      }
    } finally { await ui.cleanup(); }
  }
});

test("temporary permissions hide cached diagnostics while keeping grant management available", async () => {
  setLocale("en");
  const ui = await mount(CommandApprovalsDialog, { sessionID: "session", onClose() {} });
  try {
    const dialog = document.querySelector("[data-command-approvals]")!;
    assert.ok(dialog);
    assert.equal(dialog.querySelector("[data-command-reuse-misses]"), null);
    assert.ok(dialog.textContent?.includes(translate("commandApproval.grantCount", { count: 1 })));
    assert.ok(!dialog.textContent?.includes(translate("commandApproval.count", { count: 1, reused: 7 })));
    for (const enabled of [true, false]) {
      await act(async () => {
        ui.client.setQueryData(queryKeys.settings(), { settings: { [key]: String(enabled) } });
        await tick();
      });
      assert.equal(Boolean(dialog.querySelector("[data-command-reuse-misses]")), enabled);
      assert.equal(Boolean(dialog.textContent?.includes(translate("commandApproval.count", { count: 1, reused: 7 }))), enabled);
      const revoke = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(translate("commandApproval.revoke", "en")));
      assert.ok(revoke && !revoke.disabled, "diagnostics must not disable revocation");
    }
  } finally { await ui.cleanup(); }
});
