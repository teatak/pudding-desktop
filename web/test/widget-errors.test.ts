import assert from "node:assert/strict";
import test, { after } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";
import { widgetPage } from "../src/studio/pageControls.ts";
import { isClipboardWriteRefusal, widgetActionFailure, widgetErrorSummary, widgetBuildErrorDetails } from "../src/studio/widgetError.ts";
import type { WidgetRun } from "../contracts/widget.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node"] as const)
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { WidgetErrorPanel } = await server.ssrLoadModule("/src/studio/WidgetErrorPanel.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());

test("summary stays short while build diagnostics retain file, line and all details", () => {
  assert.equal(widgetErrorSummary("\n  First line\r\nsecond line"), "First line");
  assert.equal(widgetErrorSummary("x".repeat(20000)).length, 160);
  assert.equal(widgetErrorSummary(JSON.stringify([{ message: "Unrecognized field\ncontext" }], null, 2)), "Unrecognized field");
  assert.equal(widgetBuildErrorDetails({ diagnostics: [{ file: "src/App.tsx", line: 8, message: "Wrong type\nexplanation" }, { message: "Another issue" }] }), "src/App.tsx:8 Wrong type\nexplanation\nAnother issue");
});

test("host ignores clipboard refusal from already compiled widgets while preserving real failures", () => {
  assert.equal(isClipboardWriteRefusal("NotAllowedError: Failed to execute 'writeText' on 'Clipboard': Write permission denied.\n    at copy (old-bundle.js:1)"), true);
  assert.equal(isClipboardWriteRefusal("Error: permission_denied: clipboard.write\n    at write (old-bundle.js:2)"), true);
  assert.equal(isClipboardWriteRefusal("NotAllowedError: Failed to execute 'writeText' on 'Clipboard': Document is not focused."), false);
  assert.equal(isClipboardWriteRefusal("NotAllowedError: Camera permission denied."), false);
});

test("long errors start collapsed, expand safely and copy exact details; new errors reset the panel", async () => {
  setLocale("en");
  let copied = "", fails = false;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { if (fails) throw new Error("denied"); copied = value; } } });
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const detail = "A readable summary\n<script>never execute</script>\n" + "x".repeat(20000) + "\nfinal stack frame";
  const render = async (message = detail, kind = "runtime") => { await act(async () => root.render(createElement(WidgetErrorPanel, { detail: message, kind }))); };
  const click = async (selector: string) => { await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click()); };
  try {
    await render();
    assert.equal(container.querySelector("pre"), null);
    assert.match(container.querySelector('[role="alert"]')!.textContent!, /A readable summary/);
    assert.ok(container.textContent!.length < 300);
    await click("[data-widget-error-toggle]");
    assert.equal(container.querySelector("pre")!.textContent, detail);
    assert.equal(container.querySelector("script"), null, "error HTML remains inert text");
    assert.equal(container.querySelector("[aria-expanded]")!.getAttribute("aria-expanded"), "true");
    await click("[data-widget-error-copy]");
    assert.equal(copied, detail);
    assert.equal(container.querySelector('[role="status"]')!.textContent, translate("common.copied"));
    await render("Replacement error", "load");
    assert.equal(container.querySelector("pre"), null);
    assert.equal(container.querySelector('[role="status"]')!.textContent, "");
    fails = true;
    await click("[data-widget-error-copy]");
    assert.equal(container.querySelector('[role="status"]')!.textContent, translate("studio.widgetError.copyFailed", "en"));
    await click("[data-widget-error-toggle]");
    assert.equal(container.querySelector("pre")!.textContent, "Replacement error");
    await click("[data-widget-error-dismiss]");
    assert.equal(container.querySelector("section"), null);
    await render("Replacement error", "load");
    assert.equal(container.querySelector("section"), null, "rerendering the same error keeps it dismissed");
    await render("New runtime error");
    assert.match(container.querySelector('[role="alert"]')!.textContent!, /New runtime error/);
  } finally { await act(async () => root.unmount()); container.remove(); }
});

test("only outstanding session failures surface, with host-only diagnostics and stable dismissal per attempt", async () => {
  const { publicWidgetRun } = await server.ssrLoadModule("/src/studio/widgetRunClient.ts");
  const first = { participantID: "black", active: true, attempt: 0, status: "failed" as const, error: "Missing local CLI" };
  const second = { ...first, participantID: "white", error: "Account signed out" };
  const run: WidgetRun = {
    id: "run", title: "Board", targetID: "target", itemID: "board", revisionHash: "a".repeat(64), bindingVersion: 1, status: "running",
    participants: [{ id: "black", sessionID: "private", name: "Black" }, { id: "white", sessionID: "other", name: "White" }],
    receipts: [{ id: "invite", seq: 1, stateVersion: 1, audience: { kind: "all" }, delivery: "request-action",
      topic: "invitation", message: "Join", deliveries: [first, second] }],
  };
  const guest = publicWidgetRun(run);
  assert.equal(guest.receipts[0].deliveries[0].status, "failed");
  assert.equal(guest.receipts[0].deliveries[0].error, undefined);
  assert.equal(guest.participants[0].sessionID, undefined);
  const failure = widgetActionFailure(run, "Untitled")!;
  assert.match(failure.detail, /Black.*Missing local CLI/);
  assert.match(failure.detail, /White.*Account signed out/);
  const dismissed = new Set(failure.ids);
  assert.equal(widgetActionFailure(structuredClone(run), "Untitled", dismissed), null);
  first.attempt++;
  const retry = widgetActionFailure(run, "Untitled", dismissed)!;
  assert.match(retry.detail, /Black.*Missing local CLI/);
  assert.doesNotMatch(retry.detail, /White/);
  first.active = false;
  assert.doesNotMatch(widgetActionFailure(run, "Untitled")!.detail, /Black/);
  assert.equal(widgetActionFailure(run, "Untitled", dismissed), null);
  run.receipts[0].deliveries[1] = { ...second, status: "completed" };
  assert.equal(widgetActionFailure(run, "Untitled"), null);
});

test("widget error labels and controls follow the selected language", async () => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  try {
    for (const locale of ["en", "zh-CN", "zh-TW", "de", "es", "fr", "ja", "ko"]) for (const kind of ["runtime", "load", "build", "action"]) {
      await act(async () => { setLocale(locale); root.render(createElement(WidgetErrorPanel, { detail: "example", kind })); });
      assert.equal(container.querySelector("section")!.getAttribute("aria-label"), translate(`studio.widgetError.${kind}`, locale));
      assert.equal(container.querySelector("[data-widget-error-toggle]")!.getAttribute("aria-label"), translate("studio.widgetError.showDetails", locale));
      assert.equal(container.querySelector("[data-widget-error-copy]")!.getAttribute("aria-label"), translate("studio.widgetError.copyDetails", locale));
      assert.equal(container.querySelector("[data-widget-error-dismiss]")!.getAttribute("aria-label"), translate("common.close", locale));
    }
  } finally { await act(async () => root.unmount()); container.remove(); }
});

test("reload can locate a failed guest while normal page operations still require readiness and matching scope", () => {
  const guest = document.createElement("webview");
  guest.dataset.widgetGuest = "widget:revision:1";
  guest.dataset.sessionId = "library";
  document.body.append(guest);
  try {
    assert.equal(widgetPage("widget:revision:1", "library"), undefined);
    assert.equal(widgetPage("widget:revision:1", "library", false), guest);
    assert.equal(widgetPage("widget:revision:1", "other-session", false), undefined);
    assert.equal(widgetPage("widget:other:1", "library", false), undefined);
    guest.dataset.widgetReady = "true";
    assert.equal(widgetPage("widget:revision:1", "library"), guest);
  } finally { guest.remove(); }
});

test('SDK incompatibility is distinct from ordinary runtime errors', async () => {
  const { isWidgetSDKError } = await import('../src/studio/widgetError.ts');
  assert.equal(isWidgetSDKError({code:'widget_sdk_incompatible'}),true);
  assert.equal(isWidgetSDKError(new Error('widget_sdk_incompatible: requires Widget SDK 2.0.0')),true);
  assert.equal(isWidgetSDKError(new Error('Failed to compile source')),false);
});
