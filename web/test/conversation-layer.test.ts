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
