import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node"] as const)
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { useAIRequestSession } = await server.ssrLoadModule("/src/hooks/useAIRequestSession.ts");
const { useConversationSubmitError } = await server.ssrLoadModule("/src/hooks/useConversationSubmitError.ts");
const { ConversationLoadState } = await server.ssrLoadModule("/src/components/ConversationLoadState.tsx");
const { useAIRequestTargetStore } = await server.ssrLoadModule("/src/state/aiRequestTargetStore.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { APIError } = await server.ssrLoadModule("/src/api/client.ts");
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
after(() => dom.window.close());
const session = (id = "a") => ({ id, title: id, provider: "mock", model: "mock", activeMode: "chat", modeLease: "none", pinned: false, pinnedOrder: 0, createdAt: "2026-10-23T00:00:00Z", updatedAt: "2026-10-23T00:00:00Z", lastActivityAt: "2026-10-23T00:00:00Z", running: false, approvalMode: "auto", backgroundProcessCount: 0 });
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
async function fixture(selection = "a") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  client.setQueryDefaults(queryKeys.assistant(), { staleTime: Infinity });
  client.setQueryData(queryKeys.assistant(), { assistant: null, memories: [] });
  let read = async (path: string): Promise<Response> => Response.json(path === "/sessions" ? { sessions: [] } : path === "/providers" ? { providers: [] } : session(path.split("/").at(-1)));
  const calls: string[] = [], before = globalThis.fetch;
  globalThis.fetch = async url => { const path = new URL(String(url), "http://localhost").pathname; calls.push(path); return read(path); };
  useAIRequestTargetStore.getState().select("studio:workspace", selection);
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let request: any, feedback: any;
  function View({ id }: { id: string }) {
    request = useAIRequestSession({ token: "fixture", resourceKey: "studio:workspace", resourceName: "Fixture" });
    feedback = useConversationSubmitError("fixture", id);
    return request.destination ? createElement("textarea", { defaultValue: "preserved draft" }) : createElement(ConversationLoadState, {
      pending: request.pending, error: request.error, onRetry: request.retry,
    }, createElement("p", { "data-empty": true }, "Choose a conversation"));
  }
  return {
    client, calls, container, request: () => request, feedback: () => feedback,
    read: (fn: typeof read) => { read = fn; },
    render: async (id = "a") => act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(View, { id }))); }),
    settle: async () => { await act(tick); await act(tick); },
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = before; toast.dismiss(); },
  };
}

test("an uncached selected conversation has loading, error and retry states without losing the binding", async () => {
  const f = await fixture(); const load = deferred<Response>();
  f.read(async path => path === "/sessions/a" ? load.promise : Response.json(path === "/sessions" ? { sessions: [] } : { providers: [] }));
  try {
    await f.render(); await f.settle();
    assert.ok(f.container.querySelector("[data-conversation-loading]"));
    assert.equal(f.container.querySelector("[data-empty]"), null);
    load.resolve(Response.json({ error: "offline" }, { status: 503 })); await f.settle();
    assert.ok(f.container.querySelector("[data-conversation-load-error]"));
    assert.equal(f.request().targetID, "a"); assert.equal(f.container.querySelector("[data-empty]"), null);
    f.read(async path => Response.json(path === "/sessions/a" ? session() : path === "/sessions" ? { sessions: [] } : { providers: [] }));
    await act(async () => f.container.querySelector("button")!.click()); await f.settle();
    assert.ok(f.container.querySelector("textarea")); assert.equal(f.request().destination.id, "a");
  } finally { await f.cleanup(); }
});

test("an unselected destination distinguishes loading and list failure from an empty list", async () => {
  const f = await fixture(""); const list = deferred<Response>();
  f.read(async path => path === "/sessions" ? list.promise : Response.json({ providers: [] }));
  try {
    await f.render(); assert.ok(f.container.querySelector("[data-conversation-loading]"));
    list.resolve(Response.json({ error: "offline" }, { status: 503 })); await f.settle();
    assert.ok(f.container.querySelector("[data-conversation-load-error]")); assert.equal(f.container.querySelector("[data-empty]"), null);
    f.read(async path => Response.json(path === "/sessions" ? { sessions: [] } : { providers: [] }));
    await act(async () => f.request().retry()); await f.settle();
    assert.ok(f.container.querySelector("[data-empty]"));
  } finally { await f.cleanup(); }
});

test("refresh failures preserve the existing composer and destination; confirmed archive clears only the binding", async () => {
  const f = await fixture();
  try {
    await f.render(); await f.settle(); const input = f.container.querySelector("textarea");
    assert.ok(input);
    f.read(async () => Response.json({ error: "offline" }, { status: 503 }));
    await act(async () => f.request().retry()); await f.settle();
    assert.equal(f.container.querySelector("textarea"), input); assert.equal(f.request().targetID, "a");
    f.read(async path => Response.json(path === "/sessions/a" ? { ...session(), archivedAt: "2026-10-23" } : { sessions: [] }));
    await act(async () => f.request().retry()); await f.settle();
    assert.equal(f.request().targetID, ""); assert.equal(useAIRequestTargetStore.getState().byResource["studio:workspace"], "");
  } finally { await f.cleanup(); }
});

for (const state of ["active", "missing", "archived", "offline"]) test(`404 submission: ${state} target produces one notification and verifies the session endpoint`, async () => {
  const f = await fixture();
  try {
    await f.render(); await f.settle();
    f.read(async () => state === "missing" ? Response.json({ error: "not_found" }, { status: 404 })
      : state === "offline" ? Response.json({ error: "offline" }, { status: 503 })
      : Response.json({ ...session(), ...(state === "archived" ? { archivedAt: "2026-10-23" } : {}) }));
    await act(async () => f.feedback().report("Original submission failure", new APIError(404, "not_found"))); await f.settle();
    const notices = toast.getToasts().filter((item: any) => item.id === "conversation-submit:a");
    assert.equal(notices.length, 1);
    assert.equal(notices[0].title, ["missing", "archived"].includes(state) ? translate("session.unavailable", "en") : "Original submission failure");
    assert.ok(f.calls.filter(path => path === "/sessions/a").length >= 2);
  } finally { await f.cleanup(); }
});

test("late 404 confirmation cannot replace a later error or the next conversation's feedback", async () => {
  const f = await fixture(); const confirmation = deferred<Response>();
  try {
    await f.render(); await f.settle();
    f.read(async () => confirmation.promise);
    await act(async () => f.feedback().report("First error", new APIError(404, "not_found")));
    await act(async () => f.feedback().report("Second error", new APIError(503, "offline")));
    await f.render("b");
    await act(async () => f.feedback().report("B error", new APIError(503, "offline")));
    confirmation.resolve(Response.json({ error: "not_found" }, { status: 404 })); await f.settle();
    assert.equal(toast.getToasts().find((item: any) => item.id === "conversation-submit:a").title, "Second error");
    assert.equal(toast.getToasts().find((item: any) => item.id === "conversation-submit:b").title, "B error");
  } finally { await f.cleanup(); }
});
