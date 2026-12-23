import assert from "node:assert/strict";
import { after, afterEach, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import type { ElectronBrowserAutomationEvent, ElectronBrowserBridge } from "../src/browser/electronBridge.ts";
import type { BrowserRuntimeContextValue } from "../src/browser/browserRuntimeContext.ts";
import {
  captureHostFocusSnapshot,
  restoreHostFocusSnapshot,
  watchHostFocusInteraction,
} from "../src/browser/browserAutomationFocus.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
afterEach(() => document.body.replaceChildren());
after(() => dom.window.close());

function fixture(t: TestContext) {
  const input = document.createElement("input");
  input.value = "draft text";
  const webview = document.createElement("webview");
  webview.tabIndex = -1;
  const button = document.createElement("button");
  const panel = document.createElement("div");
  document.body.append(input, webview, button, panel);
  input.focus();
  input.setSelectionRange(1, 5, "backward");
  let snapshot = captureHostFocusSnapshot();
  assert.ok(snapshot);
  const stop = watchHostFocusInteraction(webview, () => { snapshot = null; });
  t.after(stop);
  webview.focus();
  assert.equal(document.activeElement, webview);
  return {
    input, webview, button, panel,
    release() {
      stop();
      if (snapshot) restoreHostFocusSnapshot(snapshot);
    },
  };
}

test("automation webview focus and input preserve the host focus and selection to restore", (t) => {
  const { input, webview, release } = fixture(t);
  webview.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true, composed: true }));
  webview.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true }));
  release();
  assert.equal(document.activeElement, input);
  assert.equal(input.selectionStart, 1);
  assert.equal(input.selectionEnd, 5);
  assert.equal(input.selectionDirection, "backward");
});

test("a click in another webview returns focus to the original page", async (t) => {
  const page = document.createElement("webview");
  const worker = document.createElement("webview");
  page.tabIndex = worker.tabIndex = -1;
  document.body.append(page, worker);
  page.focus();
  assert.equal(captureHostFocusSnapshot(page), null);
  const snapshot = captureHostFocusSnapshot(worker);
  assert.ok(snapshot);
  t.after(watchHostFocusInteraction(worker, () => {}, true));
  worker.focus();
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(document.activeElement, page);
});

test("typing during background click preparation keeps the latest caret", async (t) => {
  const draft = document.createElement("textarea");
  const worker = document.createElement("webview");
  worker.tabIndex = -1;
  document.body.append(draft, worker);
  draft.value = "draft";
  t.after(watchHostFocusInteraction(worker, () => {}, true));
  draft.focus();
  draft.setSelectionRange(1, 4);
  draft.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "x", bubbles: true }));
  draft.setRangeText("x", 1, 4, "end");
  worker.focus();
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(document.activeElement, draft);
  assert.deepEqual([draft.value, draft.selectionStart, draft.selectionEnd], ["dxt", 2, 2]);
  worker.focus();
  // Electron can deliver a pending character between blur and focus restoration.
  draft.setRangeText("y", 2, 2, "end");
  await new Promise(resolve => window.setTimeout(resolve, 0));
  assert.equal(document.activeElement, draft);
  assert.deepEqual([draft.value, draft.selectionStart, draft.selectionEnd], ["dxyt", 3, 3]);
});

test("clicking a host button while automation owns focus keeps the user's new focus", (t) => {
  const { button, release } = fixture(t);
  button.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
  button.focus();
  release();
  assert.equal(document.activeElement, button);
});

test("keyboard focus moving from the webview to a host control cancels old focus restoration", (t) => {
  const { webview, button, release } = fixture(t);
  webview.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  // JSDOM does not perform Tab's default focus traversal.
  button.focus();
  release();
  assert.equal(document.activeElement, button);
});

test("clicking a nonfocusable host panel cancels restoration even without a new focused control", (t) => {
  const { webview, panel, release } = fixture(t);
  panel.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
  webview.blur();
  assert.equal(document.activeElement, document.body);
  release();
  assert.equal(document.activeElement, document.body);
});

test("host keyboard interaction without a focus change also cancels the old snapshot", (t) => {
  const { webview, release } = fixture(t);
  webview.blur();
  document.body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  release();
  assert.equal(document.activeElement, document.body);
});

test("stopping interaction tracking removes all listeners before focus restoration or unmount", () => {
  const webview = document.createElement("webview");
  const button = document.createElement("button");
  document.body.append(webview, button);
  let invalidations = 0;
  const stop = watchHostFocusInteraction(webview, () => { invalidations += 1; });
  stop();
  stop();
  button.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
  button.focus();
  button.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  assert.equal(invalidations, 0);
});

test("snapshot restoration still respects another editable control and a detached old control", () => {
  const previous = document.createElement("input");
  const current = document.createElement("textarea");
  document.body.append(previous, current);
  previous.focus();
  const snapshot = captureHostFocusSnapshot();
  assert.ok(snapshot);
  current.focus();
  restoreHostFocusSnapshot(snapshot);
  assert.equal(document.activeElement, current);
  current.blur();
  previous.remove();
  restoreHostFocusSnapshot(snapshot);
  assert.equal(document.activeElement, document.body);
});

test("a late automation end acknowledges its event without releasing a newer operation’s input surface or activity", async t => {
  const { createTestViteServer } = await import("./vite-test-server.ts");
  const server = await createTestViteServer();
  const { BrowserRuntimeProvider } = await server.ssrLoadModule("/src/browser/BrowserRuntimeProvider.tsx");
  const { BrowserRuntimeContext } = await server.ssrLoadModule("/src/browser/browserRuntimeContext.ts");
  const { act, createElement, useContext } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let start!: (event: ElectronBrowserAutomationEvent) => void;
  let end!: (event: ElectronBrowserAutomationEvent) => void;
  const acknowledgements: { requestID: string; ok: boolean }[] = [];
  const previousBridge = window.puddingElectronBrowser;
  window.puddingElectronBrowser = {
    onAutomationStart: listener => { start = listener; return () => {}; },
    onAutomationEnd: listener => { end = listener; return () => {}; },
    completeAutomationLifecycle: async request => { acknowledgements.push(request); return true; },
  } as ElectronBrowserBridge;
  const frames = new Map<number, FrameRequestCallback>();
  let frameID = 0;
  t.mock.method(window, "requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++frameID, callback); return frameID; });
  t.mock.method(window, "cancelAnimationFrame", (id: number) => { frames.delete(id); });
  const frame = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback(0)); };
  let context!: BrowserRuntimeContextValue;
  function ReadRuntime() { context = useContext(BrowserRuntimeContext) as BrowserRuntimeContextValue; return null; }
  const client = new QueryClient();
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let unregister: (() => void) | undefined;
  t.after(async () => {
    await act(async () => { unregister?.(); root.unmount(); });
    client.clear(); window.puddingElectronBrowser = previousBridge;
  });
  await act(async () => root.render(createElement(QueryClientProvider, { client },
    createElement(BrowserRuntimeProvider, { token: "" }, createElement(ReadRuntime)))));
  const host = document.createElement("div"); document.body.append(host);
  host.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) });
  let preparations = 0, releases = 0;
  await act(async () => {
    unregister = context.registerRuntime("session\u0000tab", host, {
      releaseAutomationFocus: () => { releases++; },
      focusForAutomation: () => { preparations++; return true; },
      readyForCapture: () => true,
      openDevTools: () => {},
      prepareForPresentation: async () => true,
    });
  });
  const event = (operationID: string, requestID: string): ElectronBrowserAutomationEvent => ({ sessionID: "session", tabID: "tab", action: "type", operationID, requestID });
  await act(async () => { start(event("old-operation", "old-start")); frame(); frame(); });
  await act(async () => { start(event("new-operation", "new-start")); frame(); frame(); });
  assert.equal(preparations, 2);
  const priorReleases = releases;
  const currentActivity = context.automationActivitiesBySession.session;
  assert.equal(currentActivity.phase, "running");
  assert.equal(host.dataset.presentation, "automation");
  await act(async () => end({ ...event("old-operation", "old-end"), ok: false }));
  assert.equal(host.dataset.presentation, "automation");
  assert.equal(releases, priorReleases);
  assert.equal(context.automationActivitiesBySession.session, currentActivity);
  assert.deepEqual(acknowledgements.at(-1), { requestID: "old-end", ok: true, diagnostics: undefined });
  await act(async () => end({ ...event("new-operation", "new-end"), ok: true }));
  assert.equal(releases, priorReleases + 1);
  assert.equal(host.dataset.presentation, "standby");
  assert.equal(context.automationActivitiesBySession.session.operationID, "new-operation");
  assert.equal(context.automationActivitiesBySession.session.phase, "complete");
  assert.equal(context.automationActivitiesBySession.session.ok, true);
  assert.deepEqual(acknowledgements.map(({ requestID, ok }) => [requestID, ok]), [
    ["old-start", true], ["new-start", true], ["old-end", true], ["new-end", true],
  ]);
});
