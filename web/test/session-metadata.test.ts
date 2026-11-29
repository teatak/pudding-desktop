import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { useSessionMetadata } = await server.ssrLoadModule("/src/hooks/useSessionMetadata.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const time = "2026-10-13T00:00:00Z";
const session = (id: string) => ({ id, title: id.toUpperCase(), provider: "mock", model: "mock", activeMode: "chat", modeLease: "none", pinned: false, pinnedOrder: 0, createdAt: time, updatedAt: time, lastActivityAt: time, running: false, approvalMode: "auto", backgroundProcessCount: 0 });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }

async function panel(locale = "en") {
  setLocale(locale);
  const state: Record<string, ReturnType<typeof session>> = { a: session("a"), b: session("b") };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { retry: 3, gcTime: Infinity } } });
  client.setQueryData(queryKeys.sessions(), { sessions: Object.values(state) });
  for (const id of ["a", "b"]) client.setQueryData(queryKeys.session(id), state[id]);
  let patch = async (id: string, change: any) => { state[id] = { ...state[id], ...change }; return Response.json(state[id]); };
  let read = async (path: string): Promise<any> => path === "/sessions" ? { sessions: Object.values(state) } : state[path.split("/").at(-1)!];
  const calls: string[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push(`${init?.method || "GET"} ${url}`); return init?.method === "PATCH" ? patch(String(url).split("/").at(-1)!, JSON.parse(String(init.body))) : Response.json(await read(String(url))); };
  let mutation: any;
  const toastStart = toast.getHistory().length;
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  function View({ selected }: { selected: string }) {
    useQuery({ queryKey: queryKeys.sessions(), queryFn: () => read("/sessions") });
    useQuery({ queryKey: queryKeys.session(selected), queryFn: () => read(`/sessions/${selected}`) });
    mutation = useSessionMetadata("fixture"); return null;
  }
  const render = async (selected = "a") => act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(View, { selected }))));
  await render();
  return {
    state, client, calls, render,
    patch: (fn: typeof patch) => { patch = fn; }, read: (fn: typeof read) => { read = fn; },
    change: (value: any): Promise<boolean> => mutation.mutateAsync(value).then(() => true, () => false),
    messages: () => toast.getHistory().slice(toastStart).flatMap(item => "title" in item ? [String(item.title)] : []),
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = before; toast.dismiss(); },
  };
}

for (const locale of ["zh-CN", "zh-TW", "en"]) for (const operation of ["rename", "pin", "unpin"]) for (const fault of ["network", "api"]) {
  test(`${locale}: ${operation} ${fault} failure reports the action, refreshes canonical state and allows retry`, async () => {
    const ui = await panel(locale);
    const change = operation === "rename" ? { title: "Renamed" } : { pinned: operation === "pin", pinnedOrder: operation === "pin" ? 3 : 0 };
    let count = 0;
    ui.patch(async (id, patch) => {
      count++;
      if (count === 1) {
        if (fault === "network") throw new TypeError("offline");
        return Response.json({ error: "unavailable" }, { status: 503 });
      }
      ui.state[id] = { ...ui.state[id], ...patch }; return Response.json(ui.state[id]);
    });
    ui.state.a = { ...ui.state.a, pinned: operation === "unpin", pinnedOrder: operation === "unpin" ? 2 : 0 };
    try {
      await act(async () => assert.equal(await ui.change({ id: "a", ...change }), false));
      assert.equal(count, 1, "do not silently repeat PATCH even with global retry enabled");
      assert.deepEqual(ui.messages(), [translate(`session.${operation}Failed`, locale)]);
      assert.deepEqual(ui.client.getQueryData<any>(queryKeys.sessions()).sessions, Object.values(ui.state));
      assert.deepEqual(ui.client.getQueryData(queryKeys.session("a")), ui.state.a);
      await act(async () => assert.equal(await ui.change({ id: "a", ...change }), true));
      assert.equal(count, 2); assert.deepEqual(ui.client.getQueryData(queryKeys.session("a")), ui.state.a);
      assert.deepEqual(ui.client.getQueryData<any>(queryKeys.sessions()).sessions, Object.values(ui.state));
    } finally { await ui.cleanup(); }
  });
}

for (const response of ["error", "success"]) test(`delayed ${response} after navigation never restores old metadata or overwrites another session`, async () => {
  const ui = await panel(), gate = deferred<Response>();
  ui.patch(async (id, change) => {
    if (change.title === "Old response") { ui.state[id] = { ...ui.state[id], ...change }; return gate.promise; }
    ui.state[id] = { ...ui.state[id], ...change }; return Response.json(ui.state[id]);
  });
  try {
    let first!: Promise<boolean>;
    await act(async () => { first = ui.change({ id: "a", title: "Old response" }); await tick(); });
    const oldSnapshot = { ...ui.state.a };
    await ui.render("b");
    await act(async () => {
      await ui.change({ id: "a", title: "Latest title" });
      await ui.change({ id: "a", pinned: true, pinnedOrder: 7 });
      await ui.change({ id: "b", title: "Other session success" });
    });
    await act(async () => { gate.resolve(response === "error" ? Response.json({ error: "unavailable" }, { status: 503 }) : Response.json(oldSnapshot)); await first; });
    assert.equal(ui.client.getQueryData<any>(queryKeys.session("a")).title, "Latest title");
    assert.equal(ui.client.getQueryData<any>(queryKeys.session("a")).pinned, true);
    assert.equal(ui.client.getQueryData<any>(queryKeys.session("b")).title, "Other session success");
    assert.deepEqual(ui.client.getQueryData<any>(queryKeys.sessions()).sessions, Object.values(ui.state));
  } finally { await ui.cleanup(); }
});

test("a lost PATCH acknowledgement refreshes committed state and never rolls back the server's changes", async () => {
  const ui = await panel();
  ui.patch(async (id, change) => { ui.state[id] = { ...ui.state[id], ...change }; throw new TypeError("lost ACK"); });
  try {
    await act(async () => assert.equal(await ui.change({ id: "a", title: "Committed" }), false));
    assert.equal(ui.client.getQueryData<any>(queryKeys.session("a")).title, "Committed");
    assert.equal(ui.client.getQueryData<any>(queryKeys.sessions()).sessions[0].title, "Committed");
  } finally { await ui.cleanup(); }
});

test("late snapshot reads are cancelled when a later write requires fresh state", async () => {
  const ui = await panel(), gate = deferred<any>();
  let held = false;
  ui.read(async path => {
    const snapshot = structuredClone(path === "/sessions" ? { sessions: Object.values(ui.state) } : ui.state.a);
    if (path === "/sessions" && !held) { held = true; return gate.promise; }
    return snapshot;
  });
  try {
    let first!: Promise<boolean>;
    await act(async () => { first = ui.change({ id: "a", title: "Earlier" }); await tick(); });
    const old = structuredClone({ sessions: Object.values(ui.state) });
    await act(async () => { await ui.change({ id: "a", title: "Later" }); });
    await act(async () => { gate.resolve(old); await first; });
    assert.equal(ui.client.getQueryData<any>(queryKeys.sessions()).sessions[0].title, "Later");
  } finally { await ui.cleanup(); }
});

for (const accepted of [false, true]) test(`failed refresh after ${accepted ? "accepted" : "failed"} PATCH preserves cached sessions and reports uncertainty`, async () => {
  const ui = await panel();
  if (!accepted) ui.patch(async () => { throw new TypeError("offline"); });
  ui.read(async () => { throw new TypeError("offline"); });
  try {
    await act(async () => assert.equal(await ui.change({ id: "a", title: "New" }), accepted));
    assert.deepEqual(ui.client.getQueryData<any>(queryKeys.sessions()).sessions, [session("a"), session("b")]);
    assert.deepEqual(ui.messages(), [translate(accepted ? "session.metadataRefreshFailed" : "session.renameFailed", "en")]);
  } finally { await ui.cleanup(); }
});
