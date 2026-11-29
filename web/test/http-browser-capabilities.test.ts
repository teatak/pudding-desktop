import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { newClientID } = await server.ssrLoadModule("/src/lib/id.ts");
const { RetryTurnButton } = await server.ssrLoadModule("/src/components/transcript/RetryTurnButton.tsx");
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { copyText } = await server.ssrLoadModule("/src/lib/clipboard.ts");

test("failed/cancelled transcript retry renders when LAN HTTP has getRandomValues but no randomUUID", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  let calls = 0;
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues(bytes: Uint8Array) { calls++; bytes.fill(17); return bytes; } } });
  const queryClient = new QueryClient();
  try {
    const id = newClientID();
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    const markup = renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(RetryTurnButton, { sessionID: "session", turnID: "failed", token: "" })));
    assert.ok(markup.includes(translate("transcript.retryTurn")));
    assert.equal(calls, 2);
  } finally { if (previous) Object.defineProperty(globalThis, "crypto", previous); queryClient.clear(); }
});

test("HTTP clipboard branch executes copy synchronously and restores focus/removes its textarea", async () => {
  const original = new Map(["navigator", "document", "HTMLElement"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const events: string[] = [];
  class Element { focus() { events.push("restore-focus"); } }
  const input = { value: "", style: {}, focus() { events.push("focus"); }, select() { events.push("select"); }, remove() { events.push("remove"); } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: Element });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: new Element(), createElement(tag: string) { assert.equal(tag, "textarea"); return input; }, body: { append() { events.push("append"); } }, execCommand(command: string) { assert.equal(command, "copy"); events.push("copy"); return true; } } });
  try {
    const copying = copyText("canonical transcript");
    assert.equal(input.value, "canonical transcript");
    assert.deepEqual(events, ["append", "focus", "select", "copy", "remove", "restore-focus"]);
    await copying;
  } finally { for (const [name, descriptor] of original) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); } }
});

test("secure-context clipboard rejection is retained without trying another permission path", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const denied = new Error("clipboard denied");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText(text: string) { assert.equal(text, "content"); return Promise.reject(denied); } } } });
  try { await assert.rejects(copyText("content"), error => error === denied); }
  finally { if (original) Object.defineProperty(globalThis, "navigator", original); else Reflect.deleteProperty(globalThis, "navigator"); }
});
