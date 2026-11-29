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
const { ProviderProfileEditorDialog, emptyProviderProfileForm } = await server.ssrLoadModule("/src/components/ProviderProfileEditorDialog.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const profile = { id: "original", displayName: "Original", protocol: "openai-compatible", baseURL: "http://localhost/v1", apiKeySet: true, models: [] };

async function editor(creating = false, models: { id: string; displayName?: string }[] = []) {
  setLocale("en");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity }, queries: { retry: false, gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const requests: { url: string; method: string; body: Record<string, unknown>; resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    requests.push({ url: String(url), method: init!.method!, body: JSON.parse(String(init!.body)), resolve, reject });
  });
  const closed: boolean[] = [], saved: unknown[] = [];
  let props = { open: true, profile: creating ? null : { ...profile, models }, initialValue: creating ? { ...emptyProviderProfileForm("created"), displayName: "New" } : null,
    token: "fixture", onOpenChange: (value: boolean) => closed.push(value), onSaved: (value: unknown) => saved.push(value) };
  const render = async (next: Partial<typeof props> = {}) => {
    props = { ...props, ...next };
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(ProviderProfileEditorDialog, props)))));
  };
  await render();
  const input = (id: string) => document.querySelector<HTMLInputElement>("#" + id)!;
  const button = () => document.querySelector<HTMLButtonElement>('#provider-profile-form button[type="submit"]')!;
  return {
    requests, closed, saved, render, input, button, client,
    change: async (id: string, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input(id), value);
      input(id).dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    }),
    submit: async () => act(async () => { document.querySelector("#provider-profile-form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); await tick(); }),
    success: async (index = requests.length - 1) => act(async () => {
      const req = requests[index]; const { apiKey, ...publicBody } = req.body; req.resolve(Response.json({ ...profile, ...publicBody, apiKeySet: Boolean(apiKey) || profile.apiKeySet, id: creating ? "created" : profile.id })); await tick();
    }),
    fail: async (network: boolean) => act(async () => {
      const req = requests.at(-1)!;
      if (network) req.reject(new TypeError("offline fixture")); else req.resolve(Response.json({ error: "unavailable" }, { status: 503 }));
      await tick();
    }),
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; },
  };
}

test("unchanged raw input closes after a normalized save", async () => {
  const ui = await editor();
  try {
    await ui.change("provider-name", "  Saved  "); await ui.submit();
    assert.equal(ui.requests[0].body.displayName, "Saved");
    await ui.success(); assert.deepEqual(ui.closed, [false]); assert.equal(ui.saved.length, 1);
  } finally { await ui.cleanup(); }
});

for (const creating of [false, true]) {
  test(`${creating ? "create" : "edit"} acknowledges only its snapshot and saves later input to the same profile`, async () => {
    const ui = await editor(creating);
    try {
      await ui.change("provider-name", "Sent"); await ui.submit();
      assert.equal(ui.button().disabled, true);
      assert.equal(ui.input("provider-name").disabled, false);
      assert.equal(document.querySelector<HTMLButtonElement>('[role="combobox"]')!.disabled, true);
      await ui.submit(); assert.equal(ui.requests.length, 1, "pending submit is not duplicated");
      // Reverting to the original value must become dirty against the accepted snapshot.
      await ui.change("provider-name", creating ? "New" : "Original");
      await ui.change("provider-base-url", "http://localhost/later");
      await ui.change("provider-api-key", "later-key");
      await ui.success();
      assert.deepEqual(ui.closed, []); assert.equal(ui.button().disabled, false);
      assert.equal(ui.input("provider-base-url").value, "http://localhost/later");
      assert.equal(ui.input("provider-api-key").value, "later-key");
      await ui.submit(); assert.equal(ui.requests.length, 2);
      assert.equal(ui.requests[1].method, "PATCH");
      assert.ok(ui.requests[1].url.endsWith("/providers/" + (creating ? "created" : "original")));
      assert.equal(ui.requests[1].body.displayName, creating ? "New" : "Original");
      assert.equal(ui.requests[1].body.apiKey, "later-key");
      await ui.success(); assert.deepEqual(ui.closed, [false]);
    } finally { await ui.cleanup(); }
  });
}

for (const network of [false, true]) {
  test(`${network ? "network" : "API"} failure retains the current values and allows retry`, async () => {
    const ui = await editor();
    try {
      await ui.change("provider-name", "Sent"); await ui.submit(); await ui.change("provider-name", "After failure");
      await ui.fail(network);
      assert.equal(ui.input("provider-name").value, "After failure"); assert.equal(ui.button().disabled, false);
      assert.ok(document.querySelector('[role="alert"]')); assert.deepEqual(ui.closed, []);
      await ui.submit(); assert.equal(ui.requests[1].body.displayName, "After failure");
      await ui.success(); assert.deepEqual(ui.closed, [false]);
    } finally { await ui.cleanup(); }
  });
}

for (const outcome of ["success", "failure"]) {
  for (const same of [false, true]) {
    test(`late ${outcome} cannot touch ${same ? "a reopened editor" : "another profile"}`, async () => {
      const ui = await editor();
      try {
        await ui.change("provider-name", "Old request"); await ui.submit();
        if (same) { await ui.render({ open: false }); await ui.render({ open: true }); }
        else await ui.render({ profile: { ...profile, id: "other", displayName: "Other" } });
        await ui.change("provider-name", "New editor input");
        if (outcome === "success") await ui.success(); else await ui.fail(false);
        assert.equal(ui.input("provider-name").value, "New editor input"); assert.equal(ui.button().disabled, false);
        assert.deepEqual(ui.closed, []); assert.deepEqual(ui.saved, []); assert.equal(document.querySelector('[role="alert"]'), null);
      } finally { await ui.cleanup(); }
    });
  }
}


test("input changed during the post-save catalog refresh is also retained", async () => {
  const ui = await editor();
  try {
    let release!: () => void;
    ui.client.invalidateQueries = () => new Promise<void>(resolve => { release = resolve; });
    await ui.change("provider-name", "Sent"); await ui.submit(); await ui.success();
    assert.ok(release); assert.equal(ui.button().disabled, true);
    await ui.change("provider-name", "During refresh");
    await act(async () => { release(); await tick(); });
    assert.equal(ui.input("provider-name").value, "During refresh");
    assert.equal(ui.button().disabled, false); assert.deepEqual(ui.closed, []);
  } finally { await ui.cleanup(); }
});

test("a later invalid edit survives acknowledgement and still requires validation", async () => {
  const ui = await editor();
  try {
    await ui.change("provider-name", "Sent"); await ui.submit(); await ui.change("provider-name", ""); await ui.success();
    assert.equal(ui.input("provider-name").value, ""); assert.equal(ui.button().disabled, true); assert.deepEqual(ui.closed, []);
    await ui.submit(); assert.equal(ui.requests.length, 1);
  } finally { await ui.cleanup(); }
});

test("adding a model follows the server's grouped order and reveals the added model", async () => {
  const ui = await editor(false, [
    { id: "deepseek-pro", displayName: "First" },
    { id: "gpt-base", displayName: "Other" },
  ]);
  const revealed: string[] = [];
  const originalScroll = dom.window.HTMLElement.prototype.scrollIntoView;
  dom.window.HTMLElement.prototype.scrollIntoView = function () { revealed.push(this.textContent!.trim()); };
  try {
    await act(async () => {
      const add = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === translate("provider.addModel"))!;
      add.click();
    });
    const modelDialog = [...document.querySelectorAll('[role="dialog"]')].at(-1)!;
    await act(async () => {
      for (const [name, value] of [["id", "deepseek-flash"], ["displayName", "Added"]]) {
        const input = modelDialog.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      }
    });
    await act(async () => {
      modelDialog.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await tick();
    });
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.requests[0].method, "PATCH");
    const submitted = ui.requests[0].body.models as { id: string }[];
    assert.deepEqual(submitted.map(model => model.id), ["deepseek-pro", "gpt-base", "deepseek-flash"]);
    await act(async () => {
      ui.requests[0].resolve(Response.json({ ...profile, models: [submitted[0], submitted[2], submitted[1]] }));
      await tick();
    });
    await act(tick);
    assert.deepEqual([...document.querySelectorAll('[id^="provider-model-"]')].map(row => row.textContent!.trim()), ["First", "Added", "Other"]);
    assert.deepEqual(revealed, ["Added"]);
  } finally {
    dom.window.HTMLElement.prototype.scrollIntoView = originalScroll;
    await ui.cleanup();
  }
});

test("saved API key stays absent, blank edits preserve it, and only new input is revealable", async () => {
 const ui=await editor();
 try {
  assert.equal(ui.input("provider-api-key").value, "");
  assert.equal(ui.input("provider-api-key").type, "password");
  assert.equal(ui.input("provider-api-key").placeholder, translate("provider.apiKeyStored"));
  assert.equal(document.querySelector(`button[aria-label="${translate("provider.showAPIKey")}"]`), null);
  await ui.change("provider-name", "Renamed");await ui.submit();
  assert.equal(ui.requests[0].body.apiKey,undefined,"renaming must not resubmit a saved key");
  await ui.success();
 } finally {await ui.cleanup();}
 const next=await editor();
 try {
  await next.change("provider-api-key","new-private-key");
  assert.equal(next.input("provider-api-key").type,"password");
  const eye=document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("provider.showAPIKey")}"]`)!;assert.ok(eye);
  await act(async()=>{eye.click();await tick();});assert.equal(next.input("provider-api-key").type,"text");
  await next.submit();await next.change("provider-name","A later name");await next.success();
  assert.equal(next.input("provider-api-key").value,"","acknowledged key is removed from editor");
  assert.equal(next.input("provider-api-key").type,"password");
  assert.equal(next.input("provider-name").value,"A later name");
  await next.submit();assert.equal(next.requests[1].body.apiKey,undefined,"later edit must not send the accepted key again");
 } finally {await next.cleanup();}
});
