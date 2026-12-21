import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "self", "document", "navigator", "HTMLElement", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterContextProvider } = await import("@tanstack/react-router");
const server = await createTestViteServer();
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { CollaborationActivitySection } = await server.ssrLoadModule("/src/components/CollaborationActivitySection.tsx");
const { ConversationActivityCard } = await server.ssrLoadModule("/src/components/ConversationActivityCard.tsx");
const { useChildSessions } = await server.ssrLoadModule("/src/hooks/useChildSessions.ts");
const { TooltipProvider } = await server.ssrLoadModule("/src/components/ui/tooltip.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const time = "2026-10-13T00:00:00Z";
function child(id: string, archived = false, blocked = false) {
  return { session: { id, title: id, provider: "mock", model: "model", activeMode: "work", modeLease: "session", pinned: false, pinnedOrder: 0,
    createdAt: time, updatedAt: time, lastActivityAt: time, running: false, approvalMode: "auto", backgroundProcessCount: 0 },
    taskTitle: id, status: "completed", pendingApprovals: 0, pendingUserInputs: blocked ? 1 : 0, resultCollected: true,
    canArchive: !archived && !blocked, archivedAt: archived ? time : undefined };
}

for (const locale of ["zh-CN", "zh-TW", "en"]) test(`${locale}: archive, discover and restore subtasks without hiding pending work`, async () => {
  setLocale(locale);
  let children = [{...child("done"), status: "failed"}, child("question", false, true), {...child("old", true), status: "cancelled"}];
  let fail = false;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { gcTime: 0 } } });
  const posts: string[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.method, "POST");
    const path = String(input);
    posts.push(path);
    if (fail) return Response.json({ error: "subtask_archive_busy" }, { status: 409 });
    const match = /\/children(?:\/([^/]+))?\/(archive|restore)$/.exec(path)!;
    assert.ok(match);
    children = children.map((item) => {
      if (match[1] ? item.session.id !== match[1] : !item.canArchive) return item;
      return { ...item, archivedAt: match[2] === "archive" ? time : undefined, canArchive: match[2] === "restore" };
    });
    return Response.json({ children });
  };
  function View({ presentation = "overview" }: { presentation?: "overview" | "rail" | "dock" }) {
    const { data } = useQuery({ queryKey: queryKeys.children("parent"), queryFn: async () => ({ children }), initialData: { children } });
    if (presentation !== "overview") {
      return createElement(ConversationActivityCard, {
        sessionID: "parent", token: "fixture", children: data.children, outputs: [],
        preview: presentation === "dock", onPreviewImage: assert.fail,
      });
    }
    return createElement(CollaborationActivitySection, { children: data.children, sessionID: "parent", token: "fixture", presentation });
  }
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const routeRoot = createRootRoute();
  const route = createRoute({ getParentRoute: () => routeRoot, path: "/" });
  const router = createRouter({ routeTree: routeRoot.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/"] }), isServer: false });
  await router.load();
  const render = async (presentation: "overview" | "rail" | "dock" = "overview") => act(async () => {
    root.render(createElement(RouterContextProvider, { router }, createElement(QueryClientProvider, { client },
      createElement(TooltipProvider, {}, createElement(View, { presentation })))));
  });
  const label = (key: string) => translate(`collaboration.${key}`, locale);
  const button = (name: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.getAttribute("aria-label") === name || item.textContent === name);
  const click = async (name: string) => {
    const target = button(name); assert.ok(target, name);
    await act(async () => { target.click(); await new Promise(resolve => setTimeout(resolve, 30)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  };
  const visible = () => [...container.querySelectorAll<HTMLElement>("[data-child-session-id]")].map(item => item.dataset.childSessionId);
  try {
    for (const presentation of ["rail", "dock"] as const) {
      await render(presentation);
      assert.deepEqual(visible(), ["question", "done"], "pending work comes first in the rail and toolbar preview");
      const heading = label("title") + label("count").replace("{done}", "1").replace("{total}", "2");
      assert.equal(container.querySelector("h2")?.textContent, heading);
      assert.equal(button(heading)?.getAttribute("aria-expanded"), "true");
      assert.ok(button(`${label("openConversation")} · done · ${label("failed")}`));
      assert.equal(button(label("archiveCompleted")), undefined);
      assert.equal(button(label("showArchived").replace("{count}", "1")), undefined);
      assert.equal(button(`${label("archive")} · done`), undefined);
    }
    await render();
    assert.deepEqual(visible(), ["question", "done"]);
    assert.equal(button(`${label("archive")} · question`), undefined);
    await click(`${label("archive")} · done`);
    assert.deepEqual(visible(), ["question"]);
    await click(label("showArchived").replace("{count}", "2"));
    assert.equal(container.querySelector("h2")?.textContent, label("archivedTitle"));
    await click(label("expandArchived"));
    assert.deepEqual(visible(), ["done", "old"]);
    await click(`${label("restore")} · done`);
    assert.deepEqual(visible(), ["old"]);
    await click(label("hideArchived"));
    assert.deepEqual(visible(), ["question", "done"]);
    fail = true;
    await click(label("archiveCompleted"));
    assert.deepEqual(visible(), ["question", "done"], "failed action preserves the canonical list");
    fail = false;
    await click(label("archiveCompleted"));
    assert.deepEqual(visible(), ["question"]);
    assert.deepEqual(posts, ["/sessions/parent/children/done/archive", "/sessions/parent/children/done/restore", "/sessions/parent/children/archive", "/sessions/parent/children/archive"]);
    // Background reuse can restore archived tasks; the next snapshot reveals it.
    children = children.map(item => item.session.id === "done" ? child("done") : item);
    await act(async () => { client.setQueryData(queryKeys.children("parent"), { children }); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.deepEqual(visible(), ["question", "done"]);

    // When all children are archived:
    children = [child("done", true), child("old", true)];
    await act(async () => { client.setQueryData(queryKeys.children("parent"), { children }); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    for (const presentation of ["rail", "dock"] as const) {
      await render(presentation);
      assert.equal(container.innerHTML, "");
    }
    await render("overview");
    assert.deepEqual(visible(), []);
    assert.equal(container.textContent?.includes(label("activeEmpty")), false);
    assert.equal(container.textContent?.includes("0/0"), false);
    assert.ok(button(label("showArchived").replace("{count}", "2")));
  } finally {
    await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = previousFetch; toast.dismiss();
  }
});

test("useChildSessions only polls when active or when children have unfinished work", async () => {
  let children = [child("done")];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.children("poll-parent"), { children });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ children });
  function Probe({ active }: { active: boolean }) {
    useChildSessions("fixture", "poll-parent", true, active);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const interval = () => {
    const query = client.getQueryCache().find({ queryKey: queryKeys.children("poll-parent") })!;
    const refetchInterval = query.observers[0]?.options.refetchInterval as ((q: typeof query) => number | false) | undefined;
    return typeof refetchInterval === "function" ? refetchInterval(query) : refetchInterval;
  };
  try {
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(Probe, { active: false })));
    });
    assert.equal(interval(), false, "idle session with only completed children should not poll");

    children = [{ ...child("running-child"), status: "running" }];
    await act(async () => {
      client.setQueryData(queryKeys.children("poll-parent"), { children });
    });
    assert.equal(interval(), 3000, "running child should enable 3s polling");

    children = [child("done")];
    await act(async () => {
      client.setQueryData(queryKeys.children("poll-parent"), { children });
    });
    assert.equal(interval(), false, "polling stops again once all children settle");

    await act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(Probe, { active: true })));
    });
    assert.equal(interval(), 3000, "active parent session should enable 3s polling");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    globalThis.fetch = previousFetch;
  }
});
