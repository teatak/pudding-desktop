import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>");
for (const key of ["window", "document", "navigator", "HTMLElement", "Event"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { useWindowActive } = await server.ssrLoadModule("/src/hooks/useWindowActive.ts");
after(() => dom.window.close());

test("unfocused or hidden windows cannot acknowledge conversation completion", async () => {
  let focused = false, hidden = false;
  Object.defineProperty(document, "hasFocus", { configurable: true, value: () => focused });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function Probe() { return createElement("span", null, String(useWindowActive())); }
  const change = async (nextFocus: boolean, nextHidden: boolean, target: Window | Document, event: string) => {
    await act(async () => { focused = nextFocus; hidden = nextHidden; target.dispatchEvent(new Event(event)); });
  };
  try {
    await act(async () => root.render(createElement(Probe)));
    assert.equal(host.textContent, "false");
    await change(true, false, window, "focus");
    assert.equal(host.textContent, "true");
    await change(false, false, window, "blur");
    assert.equal(host.textContent, "false", "another window owns focus, even if the conversation is mounted");
    await change(true, true, document, "visibilitychange");
    assert.equal(host.textContent, "false", "hidden/minimized content cannot count as read");
    await change(true, false, document, "visibilitychange");
    assert.equal(host.textContent, "true");
  } finally { await act(async () => root.unmount()); host.remove(); }
});
