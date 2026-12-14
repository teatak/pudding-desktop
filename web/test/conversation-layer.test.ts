import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useLayoutEffect, useRef } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class { observe() {} disconnect() {} },
});
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { ConversationLayer } = await server.ssrLoadModule("/src/studio/ConversationLayer.tsx");
after(() => dom.window.close());

test("a history render error can be retried without remounting or submitting the draft", async (t) => {
  const { TranscriptErrorBoundary } = await server.ssrLoadModule("/src/components/transcript/TranscriptErrorBoundary.tsx");
  const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host, { onCaughtError() {} });
  const logs = t.mock.method(console, "error", () => {});
  let fail = false;
  function History() {
    if (fail) throw new Error("private tool output");
    return createElement("p", null, "recovered history");
  }
  const submit = t.mock.fn((event: Event) => event.preventDefault());
  const render = () => act(async () => root.render(createElement("form", { onSubmit: submit },
    createElement(TranscriptErrorBoundary, { sessionID: "session-probe" }, createElement(History)),
    createElement("input"),
  )));
  try {
    await render();
    const input = host.querySelector("input")!;
    input.value = "unsent message";
    fail = true;
    await render();
    assert.ok(host.querySelector('[role="alert"]'));
    const log = logs.mock.calls.flatMap(call => call.arguments).find(line => String(line).includes("session-probe"));
    assert.match(String(log), /at History/);
    assert.doesNotMatch(String(log), /private tool output|unsent message/);
    const button = host.querySelector("button")!;
    assert.equal(button.textContent, translate("transcript.reloadConversation"));
    fail = false;
    await act(async () => button.click());
    assert.equal(host.querySelector('[role="alert"]'), null);
    assert.ok(host.textContent?.includes("recovered history"));
    assert.equal(host.querySelector("input"), input);
    assert.equal(input.value, "unsent message");
    assert.equal(submit.mock.callCount(), 0);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

for (const floating of [false, true]) {
  test(`${floating ? "floating" : "inline"} conversation children first measure inside the document`, async () => {
    const measurements: boolean[] = [];
    function Probe() {
      const ref = useRef<HTMLInputElement>(null);
      useLayoutEffect(() => { measurements.push(ref.current!.isConnected); }, []);
      return createElement("input", { ref, defaultValue: "keep draft" });
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(ConversationLayer, { active: true, floating }, createElement(Probe))));
      assert.deepEqual(measurements, [true], "layout effects must never read a detached portal's zero dimensions");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
}

test("moving and hiding an attached conversation preserves its input, draft and focus", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const target = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (floating: boolean, active = true) => act(async () => root.render(createElement(
    ConversationLayer, { active, floating, inlineContainer: target }, createElement("input", { defaultValue: "draft" }),
  )));
  try {
    await render(false);
    const input = target.querySelector("input")!;
    input.value = "unsent message";
    input.focus();
    input.setSelectionRange(2, 5);
    await render(true);
    assert.equal(document.querySelector("input"), input);
    assert.equal(document.activeElement, input);
    assert.equal(input.selectionStart, 2);
    assert.equal(input.selectionEnd, 5);
    await render(false, false);
    await render(false);
    assert.equal(target.querySelector("input"), input);
    assert.equal(input.value, "unsent message");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    target.remove();
  }
});
