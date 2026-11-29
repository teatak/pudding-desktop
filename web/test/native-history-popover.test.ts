import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "HTMLTextAreaElement", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "Event", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(window, "matchMedia", { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
async function loadTestModules() {
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  // This suite verifies revision loading/restoration and the text passed to the
  // renderer. Monaco layout and interactions are exercised in Chromium.
  const server = await createTestViteServer({ plugins: [{ name: "history-diff-model-probe", enforce: "pre", load(id) {
    if (id.endsWith("/components/diff/MonacoDiffEditor.tsx")) return `import {createElement} from "react";
      export function MonacoDiffEditor({oldValue,newValue,path}) {return createElement("div",{"data-diff-path":path},createElement("pre",null,oldValue),createElement("pre",null,newValue));}`;
  } }] });
  const { NativeHistoryPopover } = await server.ssrLoadModule("/src/studio/NativeHistoryPopover.tsx");
  const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
  const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");
  return { createRoot, QueryClient, QueryClientProvider, NativeHistoryPopover, AppTooltipProvider, setLocale };
}
const modules = await loadTestModules();
after(() => dom.window.close());

async function waitFor(predicate: () => boolean, message: string) {
  for (let attempt = 0; attempt < 25; attempt++) {
    if (predicate()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
  assert.ok(predicate(), message + ": " + (document.querySelector('[role="alert"]')?.textContent || "not ready"));
}

for (const kind of ["page", "note", "sheet"] as const) {
  test(`${kind}: history reads both revisions and restores the previous version through the correct content API`, async () => {
    const { createRoot, QueryClient, QueryClientProvider, NativeHistoryPopover, AppTooltipProvider, setLocale } = modules;
    setLocale("en");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } });
    const id = `history-${kind}`;
    const base = `/studio/items/${id}`;
    const contentBody = (text: string) => kind === "sheet" ? {
      columns: [{ id: "column", name: "Text", type: "text" }],
      rows: [{ id: "row", cells: { column: text } }],
    } : text;
    const revision = (hash: string, parentRevision: string, text: string) => ({
      itemID: id, hash: hash.repeat(64), parentRevision, clientRequestID: "fixture",
      createdAt: "2026-10-17T00:00:00Z", author: { kind: "user" },
      body: kind === "sheet" ? JSON.stringify(contentBody(text)) : text,
    });
    const previous = revision("b", "", "Historical text");
    const current = revision("a", previous.hash, "Current text");
    const currentContent = { itemID: id, body: contentBody("Current text"), contentHash: current.hash, revisionID: current.hash };
    const restoredContent = { ...currentContent, body: contentBody("Historical text"), contentHash: "c".repeat(64), revisionID: "c".repeat(64) };
    const contentKey = ["studio", id, "content"];
    client.setQueryData(contentKey, currentContent);
    const reads: string[] = [];
    const writes: { path: string; method: string; body: any }[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const path = new URL(String(url), "http://localhost").pathname;
      const method = init?.method || "GET";
      if (method !== "GET") {
        writes.push({ path, method, body: JSON.parse(String(init?.body)) });
        return Response.json(restoredContent);
      }
      reads.push(path);
      if (path === "/sessions") return Response.json({ sessions: [] });
      if (path === `${base}/revisions`) return Response.json({ revisions: [current, previous] });
      if (path === `${base}/revisions/${current.hash}`) return Response.json({ kind, revision: current });
      if (path === `${base}/revisions/${previous.hash}`) return Response.json({ kind, revision: previous });
      assert.equal(path, `${base}/content`);
      return Response.json(currentContent);
    };
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    try {
      await act(async () => root.render(createElement(QueryClientProvider, { client },
        createElement(AppTooltipProvider, null, createElement(NativeHistoryPopover, {
          token: "fixture", id, kind, revisionID: current.hash, disabled: false, visible: true,
        })))));
      await act(async () => { container.querySelector<HTMLButtonElement>("[data-native-history-trigger]")!.click(); });
      await waitFor(() => !!document.querySelector("[data-diff-path]"), "history diff should be readable");
      assert.equal(document.querySelector("[data-diff-path]")?.getAttribute("data-diff-path"), kind === "sheet" ? "history.csv" : "history.md");
      const diff = document.querySelector("[data-native-history-diff]")!.textContent;
      assert.match(diff || "", /Current text/);
      assert.match(diff || "", /Historical text/);
      assert.ok(reads.includes(`${base}/revisions/${current.hash}`));
      assert.ok(reads.includes(`${base}/revisions/${previous.hash}`));
      const restore = document.querySelector<HTMLButtonElement>("[data-native-restore-previous]")!;
      assert.equal(restore.disabled, false, "a valid history response must allow restoration");
      assert.equal(document.querySelector<HTMLButtonElement>("[data-native-restore]")!.disabled, false);
      await act(async () => { restore.click(); });
      await waitFor(() => !document.querySelector("[data-native-history]"), "restoration should finish and close history");
      assert.equal(writes.length, 1);
      assert.equal(writes[0].method, kind === "sheet" ? "POST" : "PUT");
      assert.equal(writes[0].path, `${base}/${kind === "sheet" ? "operations" : "content"}`);
      assert.equal(writes[0].body.restoreRevision, previous.hash);
      assert.equal(writes[0].body.expectedHash, currentContent.contentHash);
      assert.deepEqual(client.getQueryData(contentKey), restoredContent);
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      globalThis.fetch = originalFetch;
    }
  });
}
