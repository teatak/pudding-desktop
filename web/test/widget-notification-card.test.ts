import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { WidgetNotificationCard } = await server.ssrLoadModule("/src/components/transcript/WidgetNotificationCard.tsx");
const { TranscriptTurn } = await server.ssrLoadModule("/src/components/transcript/TranscriptTurn.tsx");
const { studioKeys } = await server.ssrLoadModule("/src/studio/client.ts");
const { projectWidgetNotifications } = await server.ssrLoadModule("/src/components/transcript/widgetNotifications.ts");
const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());

test("declared notification text renders literal multiline blocks without escaping or duplicating them", async () => {
  const board = "   A B C\n 1 . ● ○\n 2 . . .\n  literal \\n";
  for (const fixture of [
    {
      data: { board: { text: board, size: 3 }, literal: { $text_ref: "t1" } },
      spec: { version: 1, textFields: [{ path: "/data/board/text", title: "<script>Board</script>", overflow: "whole" }] },
      texts: [board], remainder: { board: { size: 3 }, literal: { $text_ref: "t1" } },
    },
    {
      data: { boards: [{ text: board, side: "black" }, { text: "A B\n○ ●", side: "white" }] },
      spec: { version: 1, textFields: [{ each: "/data/boards", path: "/text" }] },
      texts: [board, "A B\n○ ●"], remainder: { boards: [{ side: "black" }, { side: "white" }] },
    },
    { data: board, spec: { version: 1, textFields: [{ path: "/data" }] }, texts: [board], remainder: undefined },
  ]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
    client.setQueryData(studioKeys.detail("game"), { icon: "gamepad-2" });
    const notice = { itemID: "game", runID: "run", title: "Game", notificationID: "turn", participantID: "player",
      delivery: "inform", message: "Your turn", data: fixture.data };
    const source = { key: "notification", kind: "canonical", user: { metadata: { widgetNotification: notice, modelOutput: fixture.spec } } };
    const before = structuredClone(source);
    const event = projectWidgetNotifications([source])[0].widgetNotification;
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const previousClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let copiedText: string | undefined;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { copiedText = text; },
    } });
    try {
      await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(WidgetNotificationCard, {
        event, token: "test", sessionID: "s", disclosure: { isOpen: () => true, setOpen() {} },
      }))));
      const blocks = [...container.querySelectorAll("[data-widget-notification-text] pre")];
      assert.deepEqual(blocks.map(block => block.textContent), fixture.texts);
      assert.equal(container.querySelector("script"), null, "declared text and titles must remain plain text");
      const remainder = [...container.querySelectorAll("pre")].filter(pre => !pre.closest("[data-widget-notification-text]"));
      if (fixture.remainder === undefined) assert.equal(remainder.length, 0);
      else assert.deepEqual(JSON.parse(remainder[0].textContent!), fixture.remainder);
      const copy = container.querySelector("[data-widget-notification-details] button") as HTMLButtonElement;
      assert.ok(copy, "expanded content exposes the shared tool-copy action");
      assert.equal(container.querySelector("summary")!.contains(copy), false, "copy stays inside expanded content, away from the header");
      const label = copy.getAttribute("aria-label");
      await act(async () => { copy.click(); });
      assert.equal(copiedText, [notice.message,
        ...fixture.texts.map(text => [fixture.spec.textFields[0].title, text].filter(Boolean).join("\n")),
        fixture.remainder === undefined ? undefined : JSON.stringify(fixture.remainder, null, 2),
      ].filter(Boolean).join("\n\n"), "copy preserves literal newlines, titles and remaining data without duplicating blocks");
      assert.notEqual(copy.getAttribute("aria-label"), label, "successful copy shows the existing copied feedback");
      assert.equal(container.querySelector("details")!.open, true, "copy never toggles the disclosure");
      assert.deepEqual(source, before, "display must not alter notification or tool data");
    } finally {
      await act(async () => root.unmount()); client.clear(); container.remove();
      if (previousClipboard) Object.defineProperty(navigator, "clipboard", previousClipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  }
});

test("invalid notification text declarations keep raw data visible and explain the presentation failure", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(studioKeys.detail("game"), { icon: "gamepad-2" });
  const data = { board: { text: "A B\n. X" } };
  const notice = { itemID: "game", runID: "run", title: "Game", notificationID: "turn", participantID: "player", delivery: "inform", message: "Your turn", data };
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    for (const modelOutput of [{ version: 2, textFields: [] }, { version: 1, textFields: [{ path: "/data/missing" }] }, "invalid"]) {
      await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(WidgetNotificationCard, {
        event: { notice, modelOutput }, token: "test", sessionID: "s", disclosure: { isOpen: () => true, setOpen() {} },
      }))));
      assert.ok(container.querySelector('[role="status"]')?.textContent);
      assert.equal(container.querySelector("[data-widget-notification-text]"), null);
      assert.deepEqual(JSON.parse(container.querySelector("pre")!.textContent!), data);
    }
  } finally {
    await act(async () => root.unmount()); client.clear(); container.remove();
  }
});

test("notification turns do not serialize hidden payloads during parent rerenders", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(studioKeys.detail("game"), { icon: "gamepad-2" });
  let formats = 0;
  const data = { history: ["full business context"] };
  Object.defineProperty(data, "toJSON", { value: () => { formats++; return {}; } });
  const notice = { itemID: "game", runID: "run", title: "斗地主", notificationID: "west", participantID: "player",
    delivery: "inform", summary: "轮到西席", message: "完整通知正文", data };
  let turn = { key: "notification", kind: "canonical", widgetNotification: { notice } };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = () => root.render(createElement(QueryClientProvider, { client }, createElement(TranscriptTurn, { turn, token: "test", sessionID: "s" })));
  try {
    await act(async () => { render(); });
    await act(async () => { render(); });
    turn = { ...turn, widgetNotification: { notice: { ...notice, summary: "轮到东席" } } };
    await act(async () => { render(); });
    assert.ok(container.textContent?.includes("轮到东席"), "changed notifications still render");
    assert.equal(formats, 0, "the entire payload stays untouched while details are collapsed");
  } finally {
    await act(async () => { root.unmount(); });
    client.clear(); container.remove();
  }
});

test("virtual notification remounts reuse appearance and explicit invalidation refreshes it", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root = createRoot(container), requests = 0;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { requests++; return Response.json({ id: "game", kind: "widget", name: "Game",
    icon: "gamepad-2", revision: 1, headRevision: "", activeRevision: "", bindings: {}, bindingVersion: 0,
    deleted: false, createdAt: "2026-10-28T00:00:00Z", updatedAt: "2026-10-28T00:00:00Z" }); };
  const notice = { itemID: "game", runID: "run", title: "Game", notificationID: "west", participantID: "player",
    delivery: "inform", message: "Full notice" };
  const render = () => root.render(createElement(QueryClientProvider, { client }, createElement(WidgetNotificationCard, { event: { notice }, token: "test", sessionID: "s" })));
  try {
    await act(async () => { render(); await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(requests, 1);
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await act(async () => { render(); await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(requests, 1, "a virtual remount must not issue another request");
    await act(async () => { await client.invalidateQueries({ queryKey: studioKeys.detail("game") }); });
    assert.equal(requests, 2, "appearance updates still refetch");
  } finally {
    await act(async () => { root.unmount(); });
    client.clear(); container.remove(); globalThis.fetch = previousFetch;
  }
});

test("notification details mount on demand, survive remount and open the source independently", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  client.setQueryData(studioKeys.detail("game"), { icon: "gamepad-2", iconColor: "red" });
  const states = new Map<string, boolean>();
  const disclosure = { hasState: (key: string) => states.has(key), isOpen: (key: string) => states.get(key) ?? false, setOpen: (key: string, open: boolean) => states.set(key, open) };
  const notice = {
    itemID: "game", runID: "run", title: "斗地主", notificationID: "south", participantID: "player",
    delivery: "inform", audience: { kind: "selected" }, summary: "轮到南席出牌", message: "完整通知正文",
    data: { turn: "South", cards: Array.from({ length: 100 }, (_, i) => i) },
  };
  const before = structuredClone(notice);
  let formats = 0;
  Object.defineProperty(notice.data, "toJSON", { value: () => { formats++; return before.data; } });
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root = createRoot(container);
  const render = () => root.render(createElement(QueryClientProvider, { client }, createElement(WidgetNotificationCard, { event: { notice }, token: "test", sessionID: "s", disclosure })));
  const summary = () => container.querySelector("summary") as HTMLElement;
  const details = () => container.querySelector("details")!;
  const previousFetch = globalThis.fetch;
  let opens = 0;
  globalThis.fetch = async () => { opens++; return Response.json({ error: "Open failed" }, { status: 503 }); };
  try {
    for (const [locale, label] of [["zh-CN", "定向通知"], ["zh-TW", "定向通知"], ["en", "Direct notification"]]) {
      await act(async () => { setLocale(locale); render(); });
      assert.ok(summary().textContent?.includes(label));
    }
    assert.equal(details().open, false);
    assert.equal(summary().tabIndex, 0, "notification expansion must be reachable by Tab");
    assert.equal(container.querySelector("pre"), null, "hidden JSON must not be mounted");
    assert.equal(container.querySelector("[data-widget-notification-details] button"), null, "collapsed notifications have no copy action");
    assert.equal(formats, 0, "hidden JSON must not be formatted");
    await act(async () => { summary().click(); });
    assert.equal(details().open, true);
    assert.deepEqual(JSON.parse(container.querySelector("pre")!.textContent!), notice.data);
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await act(async () => { render(); });
    assert.equal(details().open, true, "virtualized remount must preserve expansion");
    await act(async () => { summary().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    const collapseDeadline = Date.now() + 5000;
    while (details().open && Date.now() < collapseDeadline) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    }
    assert.equal(details().open, false, "keyboard collapse must settle after the exit animation");
    assert.equal(container.querySelector("pre"), null, "collapsed notifications must unmount their payload");
    const formatsBeforeOpen = formats;
    await act(async () => {
      (container.querySelector("[data-widget-notification-open]") as HTMLButtonElement).click();
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    assert.equal(opens, 1);
    assert.equal(details().open, false, "source action must not toggle the notification");
    assert.equal(formats, formatsBeforeOpen, "mutation rerenders must not format hidden JSON");
    assert.ok(container.querySelector('[role="alert"]')?.textContent?.includes("Open failed"));
    assert.deepEqual(notice, before, "presentation must retain the full canonical data");
  } finally {
    await act(async () => { root.unmount(); });
    client.clear(); container.remove(); globalThis.fetch = previousFetch;
  }
});
