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

test("Antigravity defaults to 80%, saves independently and allows an explicit empty override", async () => {
  setLocale("zh-CN");
  const originalFetch = globalThis.fetch;
  const writes: Record<string, string>[] = [];
  const settings = { compact_auto_threshold_percent: "65" };
  const props = { view: "advanced", onDirtyChange() {} };
  let ui = await mount(GeneralSettings, props, settings);
  try {
    globalThis.fetch = async (_input, init) => {
      if (!init?.method || init.method === "GET") {
        return Response.json({ settings: { ...settings, ...writes.at(-1) } });
      }
      assert.equal(init?.method, "PUT");
      const patch = JSON.parse(String(init.body));
      if (patch.agy_auto_compact_override === "101%") {
        return Response.json({ error: "invalid setting" }, { status: 400 });
      }
      writes.push(patch);
      return new Response(null, { status: 204 });
    };
    const field = () => ui.container.querySelector<HTMLInputElement>("#pudding-agy-auto-compact-override")!;
    const edit = async (value: string) => {
      const input = field();
      await act(async () => {
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
      await act(async () => { input.blur(); await tick(); });
    };
    assert.equal(field().value, "80%");
    assert.equal(ui.container.querySelector<HTMLInputElement>("#pudding-auto-compact-threshold")!.value, "65");
    await edit(" 800k ");
    assert.equal(field().value, "800K");
    await edit("101%");
    assert.equal(field().value, "800K", "a rejected change restores the saved threshold");
    await edit("");
    assert.deepEqual(writes, [{ agy_auto_compact_override: "800K" }, { agy_auto_compact_override: "" }]);
    const saved = ui.client.getQueryData<any>(queryKeys.settings()).settings;
    assert.deepEqual(saved, { ...settings, agy_auto_compact_override: "" });
    await ui.cleanup();
    ui = await mount(GeneralSettings, props, saved);
    assert.equal(field().value, "");
  } finally { await ui.cleanup(); globalThis.fetch = originalFetch; }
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
