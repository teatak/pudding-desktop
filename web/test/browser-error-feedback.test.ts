import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { toast } from "sonner";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { openLocalBrowserFile } = await server.ssrLoadModule("/src/browser/openLocalFile.ts");
const { browserNavigationErrorHasPage } = await server.ssrLoadModule("/src/browser/browserErrors.ts");
const { APIError } = await server.ssrLoadModule("/src/api/client.ts");
const request = { sessionID: "session", tabID: "tab", url: "file:///missing.html" };
const snapshot = {
  ...request, status: "detached", title: "Missing file", canGoBack: true, canGoForward: false,
  loading: false, loadError: { code: "ERR_FILE_NOT_FOUND", description: "missing file" },
};

function fixture(t: TestContext, bridge: object) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { puddingElectronBrowser: bridge } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return t.mock.method(toast, "error", () => "toast-id");
}

test("local file failures with an error page return its tab without a toast", async t => {
  const showToast = fixture(t, { openLocalFile: async () => ({ ok: false, reason: "not_found", tab: snapshot }) });
  const tab = await openLocalBrowserFile(request, (key: string) => key);
  assert.equal(tab.id, request.tabID);
  assert.equal(tab.url, request.url);
  assert.equal(showToast.mock.callCount(), 0);
});

test("local failures without an error page keep their localized feedback", async t => {
  let result: object = {};
  const showToast = fixture(t, { openLocalFile: async () => result });
  for (const [reason, key] of [
    ["not_found", "project.browserFileUnavailable"],
    ["denied", "project.browserFileAccessDenied"],
    ["failed", "project.browserLocalFileFailed"],
  ]) {
    result = { ok: false, reason };
    assert.equal(await openLocalBrowserFile({ ...request, tabID: undefined }, (key: string) => key), undefined);
    assert.equal(showToast.mock.calls.at(-1)?.arguments[0], key);
    assert.equal((showToast.mock.calls.at(-1)?.arguments[1] as { position: string }).position, "top-center");
  }
  assert.equal(showToast.mock.callCount(), 3);
});

test("cancellation and successful local navigation remain silent", async t => {
  let result: object = { ok: false, cancelled: true };
  const showToast = fixture(t, { openLocalFile: async () => result });
  assert.equal(await openLocalBrowserFile(request, (key: string) => key), undefined);
  result = { ok: true, tab: { ...snapshot, loadError: undefined } };
  assert.equal((await openLocalBrowserFile(request, (key: string) => key)).id, request.tabID);
  assert.equal(showToast.mock.callCount(), 0);
});

test("only the same native tab's matching error replaces navigation toast feedback", async t => {
  let tabs = [snapshot];
  fixture(t, { listTabs: async (target: object) => {
    assert.deepEqual(target, { sessionID: request.sessionID });
    return { tabs };
  } });
  const error = new APIError(500, "browser_navigation_failed", "browser navigation failed: net::ERR_FILE_NOT_FOUND");
  assert.equal(await browserNavigationErrorHasPage(error, request), true);
  assert.equal(await browserNavigationErrorHasPage(new Error("bridge unavailable"), request), false);
  assert.equal(await browserNavigationErrorHasPage(error, { ...request, tabID: undefined }), false);
  for (const change of [
    { sessionID: "other" }, { tabID: "other" }, { status: "lost" }, { loading: true }, { loadError: undefined },
  ]) {
    tabs = [{ ...snapshot, ...change } as typeof snapshot];
    assert.equal(await browserNavigationErrorHasPage(error, request), false);
  }
});

test("an unavailable native snapshot cannot silence a navigation failure", async t => {
  fixture(t, { listTabs: async () => { throw new Error("bridge unavailable"); } });
  assert.equal(await browserNavigationErrorHasPage(new Error("ERR_FILE_NOT_FOUND"), request), false);
});

test("renderer failure pages explain recovery and disable repeated reload while pending",async()=>{
  const {JSDOM}=await import("jsdom");
  const dom=new JSDOM("<!doctype html><body><div id='root' class='pudding-browser-runtime-host'></div></body>",{url:"http://localhost"});
  const names=["window","document","navigator","HTMLElement","Element","Node","IS_REACT_ACT_ENVIRONMENT"] as const;
  const previous=new Map(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  for(const name of names) Object.defineProperty(globalThis,name,{configurable:true,value:name==="IS_REACT_ACT_ENVIRONMENT"?true:dom.window[name]});
  const {act,createElement}=await import("react"),{createRoot}=await import("react-dom/client");
  const {BrowserLoadErrorPage}=await server.ssrLoadModule("/src/browser/ElectronWebviewBrowser.tsx");
  const {setLocale,translate}=await server.ssrLoadModule("/src/i18n/index.ts");
  const container=document.getElementById("root")!,root=createRoot(container);
  let reloads=0;
  try {
    for(const locale of ["zh-CN","zh-TW","en"]) {
      await act(async()=>setLocale(locale));
      for(const code of ["browser_renderer_crashed","browser_renderer_unresponsive"]) {
        const props={error:{code,description:"process stopped",url:"https://fixture.test/form"},onReload:()=>{reloads++;}};
        await act(async()=>root.render(createElement(BrowserLoadErrorPage,{...props,reloading:true})));
        assert.equal(container.querySelector('[role="alert"]')?.getAttribute("data-browser-error"),code);
        assert.ok(container.textContent?.includes(translate("browser.errorRecoveryWarning",locale)));
        assert.ok(!container.textContent?.includes(translate("browser.errorCheckNetwork",locale)));
        const before=reloads;
        await act(async()=>container.querySelector<HTMLButtonElement>("button")!.click());assert.equal(reloads,before);
        await act(async()=>root.render(createElement(BrowserLoadErrorPage,props)));
        await act(async()=>container.querySelector<HTMLButtonElement>("button")!.click());assert.equal(reloads,before+1);
      }
    }
  } finally {
    await act(async()=>root.unmount());dom.window.close();
    for(const name of names) {const descriptor=previous.get(name);if(descriptor)Object.defineProperty(globalThis,name,descriptor);else Reflect.deleteProperty(globalThis,name);}
  }
});

test("browser view registration follows native identity and leaves navigation to the main process", async () => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><body><div id='root' data-browser-runtime></div></body>", { url: "http://localhost" });
  const names = ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Node", "MutationObserver", "getComputedStyle", "ResizeObserver", "IS_REACT_ACT_ENVIRONMENT"] as const;
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: name === "IS_REACT_ACT_ENVIRONMENT" ? true : dom.window[name] });
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { ElectronWebviewBrowser } = await server.ssrLoadModule("/src/browser/ElectronWebviewBrowser.tsx");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const container = document.getElementById("root")!, root = createRoot(container);
  const registrations: Record<string, unknown>[] = [];
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class {
    observe() {}
    disconnect() {}
  } });
  let frame = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const paint = () => act(async () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(callback => callback(0));
  });
  let webContentsID = 42;
  Object.assign(window, {
    requestAnimationFrame: (cb: FrameRequestCallback) => { frames.set(++frame, cb); return frame; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    puddingElectronBrowser: {
      mountView: async (request: Record<string, unknown>) => {
        registrations.push(request);
        return webContentsID;
      },
      layoutView: async () => {},
    },
  });
  let activeTab = {
    id: "tab", sessionID: "session", webviewRequestID: "request-1", targetID: "pending:request-1",
    url: "https://initial.test/", title: "", loading: true, createdAt: "2026-11-15T00:00:00Z",
  };
  const render = async (changes: Partial<typeof activeTab> = {}) => {
    activeTab = { ...activeTab, ...changes };
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(ElectronWebviewBrowser, {
      activeTab, sessionID: activeTab.sessionID, token: "fixture",
    }))));
  };
  try {
    await render();
    const view = container.querySelector("[data-browser-view]")!;
    assert.equal(registrations.length, 1, "a hidden window must register its tab even when animation frames are paused");
    await render({ url: "https://latest.test/" });
    await paint();
    assert.equal(registrations.length, 1);
    assert.equal("url" in registrations[0], false, "delayed mounting cannot overwrite the host's latest URL");
    assert.equal(view.getAttribute("data-browser-view"), "42");
    for (const url of ["https://latest.test/page", "https://latest.test/page#section"]) {
      await render({ url });
      await paint();
      assert.equal(registrations.length, 1, "navigation must not re-register the same runtime");
      assert.equal(container.querySelector("[data-browser-view]"), view);
    }
    await render({ webviewRequestID: "request-2" });
    await paint();
    assert.equal(registrations.length, 2);
    assert.equal(registrations.at(-1)?.requestID, "request-2");
    await render({ id: "replacement-tab" });
    await paint();
    assert.equal(registrations.length, 3);
    assert.equal(registrations.at(-1)?.tabID, "replacement-tab");
    await render({ sessionID: "replacement-session" });
    await paint();
    assert.equal(registrations.length, 4);
    assert.equal(registrations.at(-1)?.sessionID, "replacement-session");
    webContentsID = 43;
    await render({ webviewRequestID: "request-3" });
    await paint();
    assert.equal(registrations.length, 5);
    assert.equal(view.getAttribute("data-browser-view"), "43");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const name of names) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
