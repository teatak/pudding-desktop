import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useState } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "NodeFilter", "Element", "Node", "DocumentFragment", "CustomEvent", "Event", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, notifyManager, defaultScheduler } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { BrowserAddressField } = await server.ssrLoadModule("/src/browser/BrowserAddressField.tsx");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 25));
async function waitFor(check: () => boolean, description: string) {
  const deadline = Date.now() + 5000;
  while (!check() && Date.now() < deadline) await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  assert.ok(check(), description);
}

test("address suggestions filter locally without blinking, preserve dismissal and scroll with keyboard selection", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const pending: ((response: Response) => void)[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = url => new Promise(resolve => {
    const params = new URL(String(url), "http://localhost").searchParams;
    assert.equal(params.get("q"),null,"fetch the whole retained candidate set before ranking");
    assert.equal(params.get("limit"),"1000");
    pending.push(resolve);
  });
  const submitted: string[] = [];
  function Address() {
    const [value, setValue] = useState("");
    return createElement(BrowserAddressField, { token: "fixture", sessionID: "session", value, onChange: setValue, onSubmit: (address: string) => submitted.push(address) });
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const input = () => container.querySelector<HTMLInputElement>("input")!;
  const popup = () => document.querySelector('[data-slot="popover-content"][data-state="open"]');
  const change = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    await tick();
  });
  const suggestions = Array.from({length: 10}, (_,index) => `golang-${index}`);
  const history = ["google",...suggestions].map(id => ({id,url:`https://${id}.example/`,title:id}));
  history.push(...Array.from({length:15},(_,index) => ({id:`console-${index}`,url:`https://search.google.com/report/${index}`,title:"Page indexing"})));
  const respond = async (index: number) => act(async () => {
    assert.ok(pending[index], "history requested");
    pending[index]!(Response.json({ history: history.map(entry => ({...entry, visitedAt: "2026-10-26T00:00:00Z", createdAt: "2026-10-26T00:00:00Z", updatedAt: "2026-10-26T00:00:00Z"})) }));
    await tick();
  });
  // Query notifications and portal mounting may span several event-loop turns.
  notifyManager.setScheduler(callback => { setTimeout(callback, 75); });
  try {
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(Address))));
    await act(async () => { input().focus(); await tick(); });
    await change("g");
    await respond(0);
    await waitFor(() => popup() !== null, "history response renders address suggestions");
    const originalPopup = popup();
    assert.ok(originalPopup);
    await change("go");
    assert.equal(popup(), originalPopup, "keep the same popup while narrowing the query");
    assert.match(popup()!.textContent!, /google/);
    assert.equal(document.activeElement, input());
    await change("goo");
    await change("goog");
    assert.equal(popup(), originalPopup);
    assert.doesNotMatch(popup()!.textContent!, /golang/);
    assert.equal(popup()!.querySelectorAll('[role="option"]').length,3,"show a domain match and at most two Search Console pages");
    assert.equal(pending.length,1,"typing more characters does not fetch the full history again");
    await act(async () => { void client.invalidateQueries({queryKey:["browser","history"]}); await tick(); });
    assert.equal(popup(),originalPopup,"a delayed background refresh retains suggestions");
    await act(async () => { input().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await tick(); });
    assert.equal(popup(), null);
    await respond(1);
    assert.equal(popup(), null, "a response must not reopen suggestions after Escape");
    await change("no-match");
    assert.equal(popup(), null, "an unmatched local query dismisses the popup immediately");
    await respond(2);
    await change("golang");
    await waitFor(() => popup() !== null, "a matching query reopens address suggestions");
    const list = popup()!.querySelector<HTMLElement>('[data-address-matches]')!;
    // JSDOM has no layout. Model a three-row scroll viewport containing eight
    // rows so keyboard navigation exercises both lower and upper boundaries.
    list.getBoundingClientRect = () => DOMRectForTest(100,120);
    Array.from(list.querySelectorAll<HTMLElement>('[role="option"]')).forEach((item,index) => {
      item.getBoundingClientRect = () => DOMRectForTest(100+index*40-list.scrollTop,40);
    });
    const arrow = async (key: string, index: number, shiftKey = false) => {
      await act(async () => { input().dispatchEvent(new dom.window.KeyboardEvent("keydown", {key,shiftKey,bubbles:true,cancelable:true})); await tick(); });
      const selected = list.querySelector<HTMLElement>('[aria-selected="true"]')!;
      assert.equal(selected.dataset.suggestionId, "web:" + suggestions[index] + ".example");
      assert.equal(input().getAttribute("aria-activedescendant"), selected.id);
      const bounds = selected.getBoundingClientRect();
      assert.ok(bounds.top >= 100 && bounds.bottom <= 220, `selected suggestion ${index} stays fully visible`);
      assert.equal(document.activeElement,input(),"arrow navigation keeps address-bar focus");
    };
    assert.equal(list.querySelectorAll('[role="option"]').length, 8);
    await arrow("Tab",0);
    await arrow("Tab",1);
    await arrow("Tab",0,true);
    for (let index=1;index<8;index++) await arrow("ArrowDown",index);
    assert.ok(list.scrollTop>0,"down moves the suggestion list");
    for (let index=6;index>=0;index--) await arrow("ArrowUp",index);
    assert.equal(list.scrollTop,0,"up returns to the first suggestion");
    await arrow("ArrowUp",7);
    await arrow("ArrowDown",0);
    const enter = async (options: KeyboardEventInit = {}) => act(async () => {
      input().dispatchEvent(new dom.window.KeyboardEvent("keydown", {key:"Enter",bubbles:true,cancelable:true,...options}));
      await tick();
    });
    await enter({isComposing:true});
    await enter({keyCode:229});
    assert.deepEqual(submitted, []);
    await enter();
    assert.deepEqual(submitted.splice(0), ["https://golang-0.example/"]);
    await change("goog");
    await waitFor(() => popup() !== null, "editing restores history");
    await act(async () => { input().dispatchEvent(new dom.window.KeyboardEvent("keydown", {key:"Tab",bubbles:true,cancelable:true})); });
    await change("google");
    assert.equal(input().getAttribute("aria-activedescendant"),null, "typing clears selection");
    await enter({ctrlKey:true});
    assert.deepEqual(submitted.splice(0), ["https://www.google.com"]);
    await change("");
    assert.equal(popup(), null, "clearing the address closes suggestions immediately");
    assert.deepEqual(submitted, []);
  } finally {
    notifyManager.setScheduler(defaultScheduler);
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    globalThis.fetch = originalFetch;
  }
});

function DOMRectForTest(top: number, height: number) {
  return new dom.window.DOMRect(0,top,400,height);
}
