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
const { useCancelTurn } = await server.ssrLoadModule("/src/hooks/useCancelTurn.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { useInputFlowStore } = await server.ssrLoadModule("/src/state/inputFlowStore.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const time = "2026-10-13T00:00:00Z";
const turn = (status = "running", id = "turn-a") => ({ id, sessionID: "a", clientMessageID: "message-a", status, createdAt: time, updatedAt: time,
  messages: [{ id: "partial", sessionID: "a", turnID: id, role: "assistant", kind: "text", text: "partial output", parts: [{ type: "text", text: "partial output" }], turnIndex: 0, createdAt: time }] });
const session = (running: boolean) => ({ id: "a", title: "A", provider: "fixture", model: "fixture", activeMode: "chat", modeLease: "session", pinned: false, pinnedOrder: 0, createdAt: time, updatedAt: time, lastActivityAt: time, running, approvalMode: "auto", backgroundProcessCount: 0 });
const target = { sessionID: "a", turnID: "turn-a", parentSessionID: "parent", childSessionIDs: ["child"] };
const question = (sessionID: string, id = sessionID) => ({ sessionID, id, args: {}, createdAt: time, title: id });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

async function panel(post: () => Promise<Response>, read: () => Promise<Response>, locale = "en", originalTarget = target) {
  setLocale(locale);
  useOverlayStore.setState(useOverlayStore.getInitialState(), true);
  useOverlayStore.setState({ runningTurns: { a: "turn-a", b: "turn-b" } });
  useInputFlowStore.setState({ requests: [question("a"), question("child"), question("b")], attentionRequests: [], drafts: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { retry: 3, gcTime: Infinity } } });
  client.setQueryData(queryKeys.turns("a"), { pages: [{ turns: [turn()], hasMore: false }], pageParams: [undefined] });
  const calls: string[] = [], refreshes: string[] = [];
  let refresh: () => Promise<unknown> = async () => ({});
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const method = init?.method || "GET";
    calls.push(`${method} ${input}`);
    return method === "POST" ? post() : read();
  };
  let mutation: any;
  const toastStart = toast.getHistory().length;
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  function View({ currentTarget }: { currentTarget: typeof target }) {
    for (const key of [queryKeys.sessions(), queryKeys.children("parent"), queryKeys.approvals("child"), queryKeys.inputRequest("a", "a"), queryKeys.children("unrelated")]) {
      useQuery({ queryKey: key, queryFn: () => { refreshes.push(JSON.stringify(key)); return refresh(); }, initialData: {} });
    }
    mutation = useCancelTurn("fixture");
    return createElement("button", { disabled: mutation.isPending, onClick: () => mutation.mutate(currentTarget) }, "Stop");
  }
  const render = async (currentTarget = originalTarget) => act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(View, { currentTarget }))));
  await render();
  return {
    calls, refreshes, client, render,
    button: () => container.querySelector("button")!,
    messages: () => toast.getHistory().slice(toastStart).flatMap(item => "title" in item ? [String(item.title)] : []),
    setRefresh: (fn: typeof refresh) => { refresh = fn; },
    click: async () => act(async () => { container.querySelector("button")!.click(); await tick(); }),
    idle: async () => {
      for (let i = 0; i < 200; i++) { await act(tick); if (!mutation.isPending) return; }
      assert.fail("stop mutation did not settle");
    },
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = fetchBefore; toast.dismiss(); },
  };
}

for (const locale of ["zh-CN", "zh-TW", "en"]) for (const fault of ["network", "server", "lost", "ended"]) {
  test(`${locale}: ${fault} stop response has accurate localized feedback and preserves canonical output`, async () => {
    let attempt = 0, status = "running";
    const ui = await panel(async () => {
      attempt++;
      if (attempt > 1) { status = "cancelled"; return Response.json({ status: "cancelling" }, { status: 202 }); }
      if (fault === "lost" || fault === "ended") status = fault === "lost" ? "cancelled" : "completed";
      if (fault === "network" || fault === "lost") throw new TypeError("Failed to fetch");
      return Response.json({ error: fault === "ended" ? "no_running_turn" : "unavailable" }, { status: fault === "ended" ? 409 : 503 });
    }, async () => Response.json(turn(status)), locale);
    try {
      await ui.click(); await ui.idle();
      const ended = fault === "lost" || fault === "ended";
      assert.deepEqual(ui.messages(), [translate(ended ? "composer.stopAlreadyEnded" : "composer.stopStillRunning", locale)]);
      assert.equal(attempt, 1, "no automatic POST retry, even if globally enabled");
      assert.ok(ui.calls.includes("GET /sessions/a/turns/turn-a"));
      assert.ok(ui.refreshes.includes(JSON.stringify(queryKeys.children("parent"))));
      assert.ok(ui.refreshes.includes(JSON.stringify(queryKeys.approvals("child"))));
      assert.ok(!ui.refreshes.includes(JSON.stringify(queryKeys.children("unrelated"))));
      assert.equal(ui.client.getQueryData<any>(queryKeys.turns("a")).pages[0].turns[0].messages[0].text, "partial output");
      assert.equal(useOverlayStore.getState().runningTurns.a, ended ? undefined : "turn-a");
      assert.equal(useOverlayStore.getState().runningTurns.b, "turn-b");
      assert.equal(useInputFlowStore.getState().requests.length, 3, "uncertain POST does not dismiss questions locally");
      if (!ended) {
        assert.equal(ui.button().disabled, false);
        await ui.click(); await ui.idle();
        assert.equal(attempt, 2);
        assert.deepEqual(useInputFlowStore.getState().requests.map(request => request.sessionID), ["b"]);
        assert.equal(ui.messages().length, 1);
      }
    } finally { await ui.cleanup(); }
  });
}

test("failed status reads leave running overlays and questions intact and report uncertainty", async () => {
  const ui = await panel(async () => Response.json({ error: "unavailable" }, { status: 503 }), async () => { throw new TypeError("offline"); });
  try {
    await ui.click(); await ui.idle();
    assert.deepEqual(ui.messages(), [translate("composer.stopUnconfirmed", "en")]);
    assert.equal(useOverlayStore.getState().runningTurns.a, "turn-a");
    assert.equal(useInputFlowStore.getState().requests.length, 3);
  } finally { await ui.cleanup(); }
});

test("a stop accepted by Core with a failed refresh is not presented as a confirmed terminal state", async () => {
  const ui = await panel(async () => Response.json({ status: "cancelling" }, { status: 202 }), async () => Response.json(turn()));
  ui.setRefresh(async () => { throw new TypeError("offline"); });
  try {
    await ui.click(); await ui.idle();
    assert.deepEqual(ui.messages(), [translate("composer.stopRefreshFailed", "en")]);
    assert.equal(useOverlayStore.getState().runningTurns.a, "turn-a");
  } finally { await ui.cleanup(); }
});

test("an unobserved turn uses a fresh session snapshot instead of interpreting 409 as success", async () => {
  const ui = await panel(async () => Response.json({ error: "no_running_turn" }, { status: 409 }), async () => Response.json(session(true)), "en", { ...target, turnID: undefined });
  try {
    await ui.click(); await ui.idle();
    assert.ok(ui.calls.includes("GET /sessions/a"));
    assert.deepEqual(ui.messages(), [translate("composer.stopStillRunning", "en")]);
  } finally { await ui.cleanup(); }
});

test("access failures ask for reconnection and do not automatically repeat a stop", async () => {
  for (const status of [401, 403]) {
    const ui = await panel(async () => Response.json({ error: "unauthorized" }, { status }), async () => Response.json({ error: "unauthorized" }, { status }));
    try {
      await ui.click(); await ui.idle();
      assert.deepEqual(ui.messages(), [translate("composer.stopAccessFailed", "en")]);
      assert.equal(ui.calls.filter(call => call.startsWith("POST")).length, 1);
    } finally { await ui.cleanup(); }
  }
});

test("a delayed response stays bound to its original turn after navigation and never clears newer work", async () => {
  let release!: (response: Response) => void;
  const ui = await panel(async () => new Promise(resolve => { release = resolve; }), async () => Response.json(turn("completed")));
  try {
    await ui.click();
    assert.equal(ui.button().disabled, true);
    await ui.render({ sessionID: "b", turnID: "turn-b", parentSessionID: "other-parent", childSessionIDs: [] });
    useOverlayStore.setState({ runningTurns: { a: "new-turn", b: "turn-b" } });
    await act(async () => { release(Response.json({ error: "no_running_turn" }, { status: 409 })); await tick(); });
    await ui.idle();
    assert.deepEqual(ui.calls, ["POST /sessions/a/cancel", "GET /sessions/a/turns/turn-a"]);
    assert.equal(useOverlayStore.getState().runningTurns.a, "new-turn");
    assert.equal(useOverlayStore.getState().runningTurns.b, "turn-b");
    assert.deepEqual(ui.messages(), [translate("composer.stopAlreadyEnded", "en")]);
  } finally { await ui.cleanup(); }
});

test("Stop remains busy until the authoritative refresh finishes", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ui = await panel(async () => Response.json({ error: "unavailable" }, { status: 503 }), async () => Response.json(turn()));
  ui.setRefresh(async () => { await gate; return {}; });
  try {
    await ui.click();
    assert.equal(ui.button().disabled, true);
    assert.deepEqual(ui.messages(), []);
    await act(async () => { release(); await tick(); }); await ui.idle();
    assert.equal(ui.button().disabled, false);
    assert.deepEqual(ui.messages(), [translate("composer.stopStillRunning", "en")]);
  } finally { await ui.cleanup(); }
});
