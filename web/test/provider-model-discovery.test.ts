import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "NodeFilter", "Event", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { ProviderPresetCreateDialog } = await server.ssrLoadModule("/src/components/ProviderPresetCreateDialog.tsx");
const { ProviderProfileEditorDialog } = await server.ssrLoadModule("/src/components/ProviderProfileEditorDialog.tsx");
const { providerPresetForBrand } = await server.ssrLoadModule("/src/provider/presets.ts");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

async function setup(editor = false, brand = "ollama") {
  setLocale("en");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity }, queries: { retry: false, gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const requests: { url: string; method: string; body: Record<string, any>; resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    requests.push({ url: String(url), method: init?.method || "GET", body: init?.body ? JSON.parse(String(init.body)) : {}, resolve, reject });
  });
  const closed: boolean[] = [];
  let props = { open: true, preset: providerPresetForBrand(brand), profiles: [], token: "fixture",
    profile: { id: "original", displayName: "Original", brand: "ollama", protocol: "openai-compatible", baseURL: "http://localhost/a/v1", apiKeySet: true, models: [] },
    onOpenChange: (value: boolean) => closed.push(value) };
  const render = async (next: Partial<typeof props> = {}) => {
    props = { ...props, ...next };
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null,
      createElement(editor ? ProviderProfileEditorDialog : ProviderPresetCreateDialog, props)))));
  };
  await render();
  const button = (key: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.trim() === translate(key))!;
  const probeButton = () => button(editor ? "provider.loadCandidates" : "provider.testAndLoadModels") || button("provider.testConnection");
  const click = async (element: HTMLElement) => act(async () => { assert.ok(element); element.click(); await tick(); });
  return {
    requests, closed, render, button, probeButton, click,
    change: async (field: string, value: string) => act(async () => {
      const input = document.querySelector<HTMLInputElement>(`#provider-${editor ? "" : "preset-"}${field}`)!;
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    }),
    probe: async () => { assert.equal(probeButton().disabled, false); await click(probeButton()); },
    success: async (index: number, ids = ["old-model"]) => act(async () => { requests[index].resolve(Response.json({ models: ids.map(id => ({ id })) })); await tick(); }),
    fail: async (index: number, network = false) => act(async () => {
      if (network) requests[index].reject(new TypeError("offline fixture"));
      else requests[index].resolve(Response.json({ error: "unavailable" }, { status: 503 }));
      await tick();
    }),
    escape: async () => act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await tick(); }),
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; },
  };
}

test("preset ignores an old endpoint response after editing the URL", async () => {
  const ui = await setup();
  try {
    await ui.probe(); await ui.change("base-url", "http://localhost/b/v1"); await ui.success(0);
    assert.equal(document.body.textContent!.includes("old-model"), false);
    assert.equal(ui.button("provider.create").disabled, true);
  } finally { await ui.cleanup(); }
});

test("editor can close a pending probe and immediately probe another endpoint", async () => {
  const ui = await setup(true);
  try {
    await ui.probe(); await ui.escape(); await ui.change("base-url", "http://localhost/b/v1");
    await ui.change("api-key", "new-endpoint-key"); await ui.probe(); await ui.success(1, ["new-model"]); await ui.success(0);
    assert.equal(document.body.textContent!.includes("old-model"), false);
    assert.equal(document.body.textContent!.includes("new-model"), true);
  } finally { await ui.cleanup(); }
});

for (const editor of [false, true]) {
  test(`${editor ? "editor" : "preset"}: discovery shows the same labels as chat and retains the source IDs`, async () => {
    const ui = await setup(editor);
    try {
      await ui.probe();
      const models = [
        { id: "qwen/qwen3.8-27b:free", displayName: "Qwen: Qwen3.8 27B (free)" },
        { id: "claude-opus-5-5", displayName: "  " },
        { id: "gemini-4-neon", displayName: "Gemini Neon" },
      ];
      await act(async () => { ui.requests[0].resolve(Response.json({ models })); await tick(); });
      const text = document.body.textContent!;
      for (const model of models) assert.ok(text.includes(model.id));
      assert.ok(text.includes("Qwen3.8 27B") && !text.includes(models[0].displayName));
      assert.ok(text.includes("Claude Opus 5.5"));
      assert.ok(text.includes("Gemini Neon"));
    } finally { await ui.cleanup(); }
  });

  for (const outcome of ["success", "api", "network"]) {
    for (const oldFirst of [false, true]) {
      test(`${editor ? "editor" : "preset"}: old ${outcome} ${oldFirst ? "before" : "after"} the new result cannot change its candidates, error or loading state`, async () => {
        const ui = await setup(editor);
        try {
          await ui.probe();
          if (editor) await ui.escape();
          await ui.change("api-key", "new-key"); await ui.probe();
          assert.equal(ui.requests[1].body.apiKey, "new-key");
          const old = () => outcome === "success" ? ui.success(0) : ui.fail(0, outcome === "network");
          if (oldFirst) {
            await old();
            assert.equal(ui.probeButton().disabled, true, "old finally cannot end the new loading state");
          }
          await ui.success(1, ["new-model"]);
          if (!oldFirst) await old();
          assert.equal(ui.probeButton().disabled, false);
          assert.equal(document.body.textContent!.includes("new-model"), true);
          assert.equal(document.body.textContent!.includes("old-model"), false);
          assert.equal(document.body.textContent!.includes(translate("provider.candidatesFailed")), false);
        } finally { await ui.cleanup(); }
      });
    }
  }

  for (const outcome of ["success", "failure"]) {
    for (const scope of ["reopen", "switch"]) {
      test(`${editor ? "editor" : "preset"}: ${scope} rejects old ${outcome}`, async () => {
        const ui = await setup(editor);
        try {
          await ui.probe();
          if (scope === "reopen") { await ui.render({ open: false }); await ui.render({ open: true }); }
          else if (editor) await ui.render({ profile: { id: "other", displayName: "Other", brand: "ollama", protocol: "openai-compatible", baseURL: "http://localhost/b/v1", apiKeySet: true, models: [] } });
          else { await ui.render({ preset: providerPresetForBrand("deepseek") }); await ui.change("api-key", "other-key"); }
          await ui.probe();
          if (outcome === "success") await ui.success(0); else await ui.fail(0);
          assert.equal(ui.probeButton().disabled, true);
          assert.equal(document.body.textContent!.includes("old-model"), false);
          assert.equal(document.body.textContent!.includes(translate("provider.candidatesFailed")), false);
          await ui.success(1, ["current-model"]);
          assert.equal(ui.probeButton().disabled, false);
        } finally { await ui.cleanup(); }
      });
    }
  }

  test(`${editor ? "editor" : "preset"}: changing A to B and back does not revive A's old request`, async () => {
    const ui = await setup(editor);
    try {
      await ui.change("base-url", "http://localhost/a/v1"); await ui.probe();
      if (editor) await ui.escape();
      await ui.change("base-url", "http://localhost/b/v1"); await ui.change("base-url", "http://localhost/a/v1");
      await ui.success(0);
      assert.equal(document.body.textContent!.includes("old-model"), false);
      assert.equal(ui.probeButton().disabled, false);
      await ui.probe(); await ui.success(1, ["fresh-a-model"]);
      assert.equal(document.body.textContent!.includes("fresh-a-model"), true);
    } finally { await ui.cleanup(); }
  });

  test(`${editor ? "editor" : "preset"}: a current failure and an empty result allow explicit retry`, async () => {
    const ui = await setup(editor);
    try {
      await ui.probe(); await ui.fail(0);
      assert.equal(document.body.textContent!.includes(translate("provider.candidatesFailed")), true);
      await ui.click(editor ? ui.button("provider.retryCandidates") : ui.probeButton()); await ui.success(1, []);
      assert.equal(document.body.textContent!.includes(translate("provider.candidatesEmpty")), true);
      assert.equal(document.body.textContent!.includes(translate("provider.candidatesFailed")), false);
      if (editor) await ui.escape();
      await ui.probe(); await ui.success(2, ["retry-model"]);
      assert.equal(document.body.textContent!.includes("retry-model"), true);
    } finally { await ui.cleanup(); }
  });
}

test("switching protocol invalidates static preset verification without removing template models", async () => {
  const ui = await setup(false, "deepseek");
  try {
    await ui.change("api-key", "fixture-key"); await ui.probe();
    await ui.click(document.querySelector<HTMLElement>("#provider-preset-deepseek-responses")!);
    assert.equal(ui.probeButton().disabled, false);
    await ui.success(0);
    assert.equal(document.body.textContent!.includes(translate("provider.connectionVerified").replace("{count}", "1")), false);
    assert.equal(ui.button("provider.create").disabled, false, "static templates do not require successful discovery");
    await ui.probe(); await ui.success(1, ["fresh-model"]);
    assert.equal(ui.requests[1].body.protocol, "openai-responses");
    assert.equal(document.body.textContent!.includes(translate("provider.connectionVerified").replace("{count}", "1")), true);
  } finally { await ui.cleanup(); }
});

test("creation sends only the new endpoint's selected candidates", async () => {
  const ui = await setup();
  try {
    await ui.probe(); await ui.change("base-url", "http://localhost/b/v1"); await ui.probe();
    await ui.success(1, ["new-model"]); await ui.success(0);
    await ui.click(ui.button("provider.create"));
    assert.equal(ui.requests[2].body.baseURL, "http://localhost/b/v1");
    assert.deepEqual(ui.requests[2].body.models.map((m: { id: string }) => m.id), ["new-model"]);
    await act(async () => { ui.requests[2].resolve(Response.json({ ...ui.requests[2].body, apiKeySet: false })); await tick(); });
    assert.deepEqual(ui.closed, [false]);
  } finally { await ui.cleanup(); }
});

test("editor uses the saved-key catalog route and requires saving changed connection settings", async () => {
 const ui=await setup(true);
 try {
  await ui.probe();
  assert.equal(ui.requests[0].method,"GET");assert.ok(ui.requests[0].url.endsWith("/providers/original/models"));
  assert.equal(ui.requests[0].body.apiKey,undefined);
  await ui.success(0);await ui.escape();
  await ui.change("base-url","https://changed.example/v1");await ui.probe();
  assert.equal(ui.requests.length,1,"must not query the old endpoint or disclose saved key to a new endpoint");
  assert.ok(document.body.textContent?.includes(translate("provider.saveBeforeModelDiscovery")));
  await ui.change("api-key","new-key");await ui.probe();
  assert.equal(ui.requests.length,2);assert.equal(ui.requests[1].method,"POST");assert.equal(ui.requests[1].body.apiKey,"new-key");
 } finally {await ui.cleanup();}
});
