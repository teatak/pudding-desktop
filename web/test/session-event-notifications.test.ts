import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { openSessionEventSource, reconcileBackgroundSessionTurn } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");

test("changing approval on another client refreshes the session without disturbing its running turn", async () => {
  const sessionID = "paired-approval";
  const client = new QueryClient();
  const state = useOverlayStore.getState();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  const events = new EventTarget();
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    addEventListener = events.addEventListener.bind(events);
    close() {}
  } });
  const snapshot = (approvalMode: string) => ({ sessions: [{ id: sessionID, approvalMode }] });
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.sessions(), initialData: snapshot("ask"), staleTime: Infinity,
    queryFn: async () => snapshot("full"),
  });
  const unsubscribe = observer.subscribe(() => {});
  const source = openSessionEventSource({ queryClient: client, sessionID, token: "test", syncMessages: true, applyEvent: state.applyEvent });
  try {
    state.applyEvent({ kind: "turn.started", sessionID, seq: 1, turnID: "in-progress", clientMessageID: "input", userMessageID: "message" });
    const kind = "session.approval.changed";
    events.dispatchEvent(new MessageEvent(kind, { data: JSON.stringify({ kind, sessionID }) }));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(observer.getCurrentResult().data, snapshot("full"));
    assert.equal(useOverlayStore.getState().runningTurns[sessionID], "in-progress");
    assert.equal(useOverlayStore.getState().lastEventSeqs[sessionID], 1);
  } finally {
    source.close(); unsubscribe(); client.clear(); state.clearSession(sessionID);
    if (previous) Object.defineProperty(globalThis, "EventSource", previous);
    else Reflect.deleteProperty(globalThis, "EventSource");
  }
});

test("a delayed completion snapshot cannot relight an acknowledged turn or retire its successor", () => {
  const sessionID = "late-completion";
  const client = new QueryClient();
  const state = useOverlayStore.getState();
  state.applyEvent({ kind: "turn.started", sessionID, seq: 1, turnID: "first", clientMessageID: "first-input", userMessageID: "first-message" });
  const first = { id: "first", sessionID, clientMessageID: "first-input", status: "completed", createdAt: "2026-10-29T00:00:00Z", updatedAt: "2026-10-29T00:00:00Z", messages: [] };
  try {
    reconcileBackgroundSessionTurn(client, first);
    assert.equal(useOverlayStore.getState().completedSessions[sessionID], true);
    state.clearSessionCompletion(sessionID);
    reconcileBackgroundSessionTurn(client, first);
    assert.equal(useOverlayStore.getState().completedSessions[sessionID], undefined, "the same terminal receipt is already observed");
    state.applyEvent({ kind: "turn.started", sessionID, seq: 2, turnID: "second", clientMessageID: "second-input", userMessageID: "second-message" });
    reconcileBackgroundSessionTurn(client, first);
    assert.equal(useOverlayStore.getState().runningTurns[sessionID], "second");
    assert.equal(useOverlayStore.getState().completedSessions[sessionID], undefined);
    reconcileBackgroundSessionTurn(client, { ...first, id: "second", clientMessageID: "second-input" }, { markCompletion: false });
    assert.equal(useOverlayStore.getState().runningTurns[sessionID], undefined, "the exact pending turn is retired");
    assert.equal(useOverlayStore.getState().completedSessions[sessionID], undefined, "scheduled snapshot owns its own read acknowledgement");
  } finally { client.clear(); state.clearSession(sessionID); }
});

for (const syncMessages of [true, false]) {
  test(`${syncMessages ? "mounted" : "background"} conversation keeps completion history and only notifies for replies`, async (t) => {
    const sessionID = `unread-${syncMessages}`;
    const listeners = new Map<string, (event: { data: string }) => void>();
    const notified: string[] = [];
    const createdAt = "2026-10-29T00:00:00Z";
    const turn = { sessionID, status: "completed", createdAt, updatedAt: createdAt };
    const summary = {
      id: "summary", sessionID, turnID: "compact", role: "summary", kind: "summary", text: "Compressed history",
      parts: [{ type: "text", text: "Compressed history" }], turnIndex: 1, createdAt, metadata: { compact: {} },
    };
    const compact = { ...turn, id: "compact", clientMessageID: "custom-request-id", messages: [summary] };
    const reply = {
      id: "reply", sessionID, turnID: "done", role: "assistant", kind: "text", text: "Task complete",
      parts: [{ type: "text", text: "Task complete" }], turnIndex: 2, createdAt,
    };
    const done = { ...turn, id: "done", clientMessageID: "input", messages: [{ ...summary, id: "inline-summary", turnID: "done" }, reply] };
    t.mock.method(globalThis, "fetch", async input => Response.json(String(input).endsWith("/turns/compact") ? compact : done));
    const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
    Object.defineProperty(globalThis, "window", { configurable: true, value: {
      addEventListener() {}, removeEventListener() {},
      puddingElectronDesktop: { notifyIfBackground: async ({ id }: { id: string }) => { notified.push(id); return true; } },
    } });
    Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
      addEventListener(kind: string, listener: (event: { data: string }) => void) { listeners.set(kind, listener); }
      close() {}
    } });
    const client = new QueryClient();
    t.mock.method(client, "invalidateQueries", async () => {});
    client.setQueryData(queryKeys.turns(sessionID), { pages: [{ turns: [], hasMore: false }], pageParams: [undefined] });
    const source = openSessionEventSource({ queryClient: client, token: "test", sessionID, syncMessages,
      applyEvent: (event: unknown) => useOverlayStore.getState().applyEvent(event),
    });
    try {
      listeners.get("turn.completed")!({ data: JSON.stringify({ kind: "turn.completed", sessionID, turnID: "done", assistantMessageID: "reply", seq: 1 }) });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(useOverlayStore.getState().completedSessions[sessionID], true, "event ownership does not imply the user has viewed the conversation");
      useOverlayStore.getState().clearSessionCompletion(sessionID);
      assert.equal(useOverlayStore.getState().completedSessions[sessionID], undefined);
      listeners.get("turn.completed")!({ data: JSON.stringify({ kind: "turn.completed", sessionID, turnID: "done", assistantMessageID: "reply", seq: 1 }) });
      assert.equal(useOverlayStore.getState().completedSessions[sessionID], undefined, "replaying an acknowledged event cannot relight its dot");
      listeners.get("turn.completed")!({ data: JSON.stringify({ kind: "turn.completed", sessionID, turnID: "compact", assistantMessageID: "summary", seq: 2 }) });
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(notified, ["done"], "a reply after inline compaction still notifies, while a standalone summary stays quiet");
      const cached = client.getQueryData<{ pages: { turns: { id: string; messages: typeof compact.messages }[] }[] }>(queryKeys.turns(sessionID))!;
      assert.deepEqual(cached.pages[0].turns.find(item => item.id === "compact")?.messages, syncMessages ? [summary] : undefined);
    } finally {
      await Promise.allSettled(client.getQueryCache().getAll().map(query => query.promise));
      source.close(); client.clear(); useOverlayStore.getState().clearSession(sessionID);
      if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow); else Reflect.deleteProperty(globalThis, "window");
      if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource); else Reflect.deleteProperty(globalThis, "EventSource");
    }
  });
}

for (const trigger of ["lifecycle", "reconnect", "background"] as const) {
  test(`subagent reset ${trigger} reconciles history without completion notifications`, async (t) => {
    const sessionID = `reset-${trigger}`;
    const at = "2026-10-16T00:00:00Z";
    const old = {id: "old", sessionID, clientMessageID: "old", status: "completed", createdAt: at, updatedAt: at, messages: []};
    const reset = {id: "reset", sessionID, clientMessageID: "reset", status: "completed", createdAt: at, updatedAt: at,
      messages: [{id: "reset-message", sessionID, turnID: "reset", role: "summary", kind: "summary", text: "Context reset", parts: [{type: "text", text: "Context reset"}], turnIndex: 1, createdAt: at,
        metadata: {subagent_reset: {version: 1, parent_session_id: "parent", parent_turn_id: "request", call_id: "reset", expected_turn_id: "old", request_hash: "hash"}}}]};
    let historyRequests = 0;
    t.mock.method(globalThis, "fetch", async (input) => {
      if (String(input).includes("/turns")) {
        historyRequests++;
        return Response.json({turns: [old, reset], hasMore: false});
      }
      return Response.json({approvals: []});
    });
    const listeners = new Map<string, (event: {data: string}) => void>();
    let eventSource: {onopen?: () => void};
    const notifications: unknown[] = [];
    const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
    Object.defineProperty(globalThis, "window", {configurable: true, value: {
      addEventListener() {}, removeEventListener() {},
      puddingElectronDesktop: {notifyIfBackground: async (request: unknown) => {notifications.push(request); return true;}},
    }});
    Object.defineProperty(globalThis, "EventSource", {configurable: true, value: class {
      onopen?: () => void;
      constructor() {eventSource = this;}
      addEventListener(kind: string, listener: (event: {data: string}) => void) {listeners.set(kind, listener);}
      close() {}
    }});
    const client = new QueryClient();
    const invalidations = t.mock.method(client, "invalidateQueries", async () => {});
    client.setQueryData(queryKeys.turns(sessionID), {pages: [{turns: [old], hasMore: false}], pageParams: [undefined]});
    const received: string[] = [];
    const source = openSessionEventSource({queryClient: client, sessionID, token: "test", syncMessages: trigger !== "background",
      applyEvent: (event: {kind: string}) => {received.push(event.kind); useOverlayStore.getState().applyEvent(event);},
    });
    try {
      if (trigger === "reconnect" || trigger === "background") eventSource!.onopen!();
      if (trigger !== "reconnect") listeners.get("collaboration.changed")!({data: JSON.stringify({kind: "collaboration.changed", sessionID, seq: 1})});
      await new Promise(resolve => setImmediate(resolve));
      const cached = client.getQueryData<{pages: {turns: typeof old[]}[]}>(queryKeys.turns(sessionID))!;
      assert.equal(historyRequests, trigger === "background" ? 0 : 1);
      assert.deepEqual(cached.pages.flatMap(page => page.turns.map(turn => turn.id)), trigger === "background" ? ["old"] : ["old", "reset"]);
      assert.deepEqual(notifications, [], "maintenance must never announce task completion");
      assert.equal(received.includes("turn.completed"), false);
      if (trigger === "lifecycle") {
        assert.ok(invalidations.mock.calls.some(call => JSON.stringify(call.arguments[0]) === JSON.stringify({queryKey: queryKeys.sessionUsage(sessionID)})), "reset invalidates the old context usage");
      }
    } finally {
      await Promise.allSettled(client.getQueryCache().getAll().map(query => query.promise));
      source.close(); client.clear(); useOverlayStore.getState().clearSession(sessionID);
      if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow); else Reflect.deleteProperty(globalThis, "window");
      if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource); else Reflect.deleteProperty(globalThis, "EventSource");
    }
  });
}

test("background completion and approval notifications use list-only sessions without interrupting SSE application", async (t) => {
  const listeners = new Map<string, (event: { data: string }) => void>();
  let eventSource: { onopen?: () => void };
  const notifications: { title: string }[] = [];
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ approvals: [] })));
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    addEventListener() {}, removeEventListener() {},
    puddingElectronDesktop: { notifyIfBackground: async (request: { title: string }) => { notifications.push(request); return true; } },
  } });
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    onopen?: () => void;
    constructor() { eventSource = this; }
    addEventListener(kind: string, listener: (event: { data: string }) => void) { listeners.set(kind, listener); }
    close() {}
  } });
  const client = new QueryClient();
  const invalidations = t.mock.method(client, "invalidateQueries", async () => {});
  const sessionID = "background-notification-regression";
  client.setQueryData(queryKeys.sessions(), { sessions: [{ id: sessionID, title: "Background title" }] });
  assert.equal(client.getQueryData(queryKeys.session(sessionID)), undefined);
  const received: string[] = [];
  const source = openSessionEventSource({ queryClient: client, sessionID, token: "test", syncMessages: false,
    applyEvent: (event: { kind: string }) => { received.push(event.kind); useOverlayStore.getState().applyEvent(event); },
  });
  try {
    eventSource!.onopen!();
    assert.ok(invalidations.mock.calls.some((call) =>
      JSON.stringify(call.arguments[0]) === JSON.stringify({ queryKey: ["studio"] })),
    "connecting reconciles Studio changes from turns that already ended before the stream opened");
    for (const event of [
      { kind: "turn.started", sessionID, turnID: "turn", seq: 1, clientMessageID: "input" },
      { kind: "turn.completed", sessionID, turnID: "turn", seq: 2, assistantMessageID: "assistant" },
      { kind: "approval.requested", sessionID, turnID: "next", approvalID: "approval", approvalKind: "capability", title: "Allow command" },
      { kind: "turn.failed", sessionID, turnID: "next", seq: 3, error: "Provider error" },
      { kind: "turn.cancelled", sessionID, turnID: "cancelled", seq: 4 },
    ]) {
      const before = invalidations.mock.callCount();
      listeners.get(event.kind)!({ data: JSON.stringify(event) });
      assert.ok(invalidations.mock.callCount() > before, `${event.kind} invalidates after notification`);
      if (["turn.completed", "turn.failed", "turn.cancelled"].includes(event.kind)) {
        assert.ok(invalidations.mock.calls.slice(before).some((call) =>
          JSON.stringify(call.arguments[0]) === JSON.stringify({ queryKey: ["studio"] })),
        "completion reconciles Studio snapshots even when transient tool events were missed before SSE connected");
      }
    }
    assert.deepEqual(received, ["turn.started", "turn.completed", "approval.requested", "turn.failed", "turn.cancelled"]);
    assert.deepEqual(notifications.map(item => item.title), ["Background title", "Background title"]);
    assert.equal(useOverlayStore.getState().lastEventSeqs[sessionID], 4);
    listeners.get("turn.started")!({data:JSON.stringify({kind:"turn.started",sessionID,seq:5,turnID:"own-work",clientMessageID:"own-input",userMessageID:"own-message"})});
    const beforeNotice=useOverlayStore.getState();
    client.setQueryData(queryKeys.sessions(),{sessions:[{id:sessionID,title:"Background title",running:true,lastActivityAt:"2000-01-01T00:00:00Z"}]});
    listeners.get("widget.notice")!({data:JSON.stringify({kind:"widget.notice",sessionID,seq:6,turnID:"notice",clientMessageID:"widget-notice",userMessageID:"notice-message"})});
    const afterNotice=useOverlayStore.getState();
    assert.equal(afterNotice.runningTurns[sessionID],"own-work");
    assert.equal(afterNotice.assistants,beforeNotice.assistants,"notice must not replace live output");
    assert.equal(afterNotice.pendingUsers,beforeNotice.pendingUsers,"notice is not a new pending user input");
    assert.equal(afterNotice.lastEventSeqs[sessionID],6);
    const listed=client.getQueryData<{sessions:{running:boolean;lastActivityAt:string}[]}>(queryKeys.sessions())!.sessions[0];
    assert.equal(listed.running,true);
    assert.notEqual(listed.lastActivityAt,"2000-01-01T00:00:00Z");
    assert.equal(notifications.length,2,"inform must not send an OS completion notification");
  } finally {
    source.close(); client.clear(); useOverlayStore.getState().clearSession(sessionID);
    if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow); else Reflect.deleteProperty(globalThis, "window");
    if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource); else Reflect.deleteProperty(globalThis, "EventSource");
  }
});

test("reconnecting and leaving the app surface pending approvals from the canonical snapshot", async (t) => {
  const sessionID = "missed-approval-owner";
  const approval = { id: "missed-approval", sessionID, turnID: "waiting-turn", callID: "call",
    approvalKind: "tool_call", title: "Approve tool call", reason: "Run **git status**", risk: "low", payload: {}, createdAt: new Date().toISOString() };
  let approvals = [approval];
  const requests = t.mock.method(globalThis, "fetch", async () => Response.json({ approvals }));
  const events = new Map<string, () => void>();
  const notifications: { kind: string; id: string; sessionID: string; body: string }[] = [];
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  let eventSource: { onopen?: () => void };
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    addEventListener: (kind: string, fn: () => void) => events.set(kind, fn),
    removeEventListener: (kind: string) => events.delete(kind),
    puddingElectronDesktop: { notifyIfBackground: async (request: typeof notifications[number]) => { notifications.push(request); return true; } },
  } });
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    onopen?: () => void;
    constructor() { eventSource = this; }
    addEventListener() {}
    close() {}
  } });
  const client = new QueryClient();
  // A visible approval list with cached data makes a duplicate invalidation
  // cancel the reconnect snapshot, losing the native notification.
  const observer = new QueryObserver(client, {
    queryKey: queryKeys.approvals(sessionID), initialData: { approvals: [] }, staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  client.setQueryData(queryKeys.sessions(), { sessions: [{ id: sessionID, title: "每日新闻搜索任务" }] });
  const source = openSessionEventSource({ queryClient: client, sessionID, token: "test", syncMessages: false,
    applyEvent: (event: { kind: string }) => useOverlayStore.getState().applyEvent(event),
  });
  try {
    eventSource!.onopen!();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.mock.callCount(), 1, "reuse the snapshot to refresh the visible approval list");
    assert.equal(observer.getCurrentResult().data?.approvals.length, 1);
    assert.ok(notifications.some(item => item.kind === "approval" && item.id === approval.id && item.sessionID === sessionID),
      "a request missed while disconnected must reach native notification delivery");
    notifications.length = 0;
    events.get("blur")!();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(notifications.length, 1, "foreground suppression can be reconsidered when the app goes into the background");
    assert.equal(notifications[0].body, approval.reason, "describe the operation instead of the generic English approval title");
    notifications.length = 0;
    approvals = [{...approval, id: "hidden-child-approval", sessionID: "hidden-child"}];
    events.get("blur")!();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(notifications.map(item => [item.id, item.sessionID]), [["hidden-child-approval", sessionID]],
      "an undisplayed child approval is found through the parent's canonical snapshot and opens its parent conversation");
    source.close();
    assert.equal(events.has("blur"), false);
  } finally {
    unsubscribe();
    source.close(); client.clear(); useOverlayStore.getState().clearSession(sessionID);
    if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow); else Reflect.deleteProperty(globalThis, "window");
    if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource); else Reflect.deleteProperty(globalThis, "EventSource");
  }
});

test("ACP steering failures and context notices leave the active turn running", async (t) => {
  const sessionID = "acp-context", turnID = "turn";
  const at = "2026-11-25T00:00:00Z";
  const turn = { id: turnID, sessionID, clientMessageID: "input", status: "running", createdAt: at, updatedAt: at, messages: [],
    localAgentContext: { reason: "directory_changed" } };
  const listeners = new Map<string, (event: {data: string}) => void>();
  const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", {configurable: true, value: class {
    addEventListener(kind: string, listener: (event: {data: string}) => void) { listeners.set(kind, listener); }
    close() {}
  }});
  let requests = 0;
  t.mock.method(globalThis, "fetch", async input => {
    assert.ok(String(input).endsWith(`/sessions/${sessionID}/turns/${turnID}`));
    requests++;
    return Response.json(turn);
  });
  const client = new QueryClient();
  client.setQueryData(queryKeys.turns(sessionID), { pages: [{ turns: [{ ...turn, localAgentContext: undefined }], hasMore: false }], pageParams: [undefined] });
  const state = useOverlayStore.getState();
  state.applyEvent({kind: "turn.started", sessionID, turnID, seq: 1, clientMessageID: "input"});
  const source = openSessionEventSource({queryClient: client, sessionID, token: "test", syncMessages: true, applyEvent: state.applyEvent});
  try {
    const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
    const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
    const failure = t.mock.method(toast, "error", () => {});
    listeners.get("input.steer_failed")!({ data: JSON.stringify({kind: "input.steer_failed", sessionID, turnID}) });
    assert.equal(failure.mock.calls[0].arguments[0], translate("composer.steerFailed"));
    assert.equal(useOverlayStore.getState().runningTurns[sessionID], turnID);
    listeners.get("turn.local_agent_context")!({ data: JSON.stringify({kind: "turn.local_agent_context", sessionID, turnID, seq: 2, payload: turn.localAgentContext}) });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests, 1);
    const cached = client.getQueryData<{pages: {turns: typeof turn[]}[]}>(queryKeys.turns(sessionID));
    assert.deepEqual(cached?.pages.flatMap(page => page.turns)[0].localAgentContext, turn.localAgentContext);
    assert.equal(useOverlayStore.getState().runningTurns[sessionID], turnID);
    assert.equal(useOverlayStore.getState().completedSessions[sessionID], undefined);
  } finally {
    source.close(); client.clear(); state.clearSession(sessionID);
    if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource); else Reflect.deleteProperty(globalThis, "EventSource");
  }
});

test("completion notifications use the last non-empty assistant text segment across live steps, steering, and canonical recovery", async (t) => {
  const sessionID = "last-text-summary";
  const listeners = new Map<string, (event: { data: string }) => void>();
  const notifications: Array<{ kind: string; id: string; body: string }> = [];
  const createdAt = "2026-12-04T00:00:00Z";
  const canonicalTurn = {
    id: "turn-canonical",
    sessionID,
    clientMessageID: "c-canonical",
    status: "completed",
    createdAt,
    updatedAt: createdAt,
    messages: [
      {
        id: "m-thought",
        sessionID,
        turnID: "turn-canonical",
        role: "assistant",
        kind: "thought",
        text: "Internal reasoning",
        parts: [{ type: "thought", text: "Internal reasoning" }],
        turnIndex: 1,
        createdAt,
      },
      {
        id: "m-first",
        sessionID,
        turnID: "turn-canonical",
        role: "assistant",
        kind: "text",
        text: "先核对一下现有代码结构。",
        parts: [
          { type: "text", text: "先核对一下现有代码结构。" },
          { type: "tool_use", id: "tool-1", name: "builtin_file_read", args: {} },
          { type: "text", text: "第一条回复末尾结论。" },
        ],
        turnIndex: 2,
        createdAt,
      },
      {
        id: "m-last",
        sessionID,
        turnID: "turn-canonical",
        role: "assistant",
        kind: "text",
        text: "已经修好了，最后一段正文在这里。",
        parts: [
          { type: "text", text: "第二条过程说明。" },
          { type: "tool_use", id: "tool-2", name: "builtin_command_run", args: {} },
          { type: "text", text: "已经修好了，最后一段正文在这里。" },
          { type: "text", text: "   \n  " },
        ],
        turnIndex: 3,
        createdAt,
      },
    ],
  };
  t.mock.method(globalThis, "fetch", async (input) => {
    if (String(input).endsWith("/turns/turn-canonical")) {
      return Response.json(canonicalTurn);
    }
    return Response.json({ approvals: [] });
  });
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener() {},
      removeEventListener() {},
      puddingElectronDesktop: {
        notifyIfBackground: async (request: { kind: string; id: string; body: string }) => {
          notifications.push(request);
          return true;
        },
      },
    },
  });
  Object.defineProperty(globalThis, "EventSource", {
    configurable: true,
    value: class {
      addEventListener(kind: string, listener: (event: { data: string }) => void) {
        listeners.set(kind, listener);
      }
      close() {}
    },
  });
  const client = new QueryClient();
  t.mock.method(client, "invalidateQueries", async () => {});
  client.setQueryData(queryKeys.session(sessionID), { id: sessionID, title: "通知摘要测试" });
  const emit = (event: Record<string, unknown>) => {
    listeners.get(String(event.kind))!({ data: JSON.stringify(event) });
  };
  const source = openSessionEventSource({
    queryClient: client,
    token: "test",
    sessionID,
    syncMessages: false,
    applyEvent: (event) => useOverlayStore.getState().applyEvent(event),
  });
  try {
    // 1. 多步实时流式 turn：返回最后一次工具调用之后的结论正文
    emit({ kind: "turn.started", sessionID, turnID: "turn-multi", seq: 1, clientMessageID: "c1" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-multi", part: "text", delta: "先查看相关文件上下文。" });
    emit({ kind: "turn.tool", sessionID, turnID: "turn-multi", callID: "call-1", name: "builtin_file_read", phase: "ok", ok: true, content: "{}" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-multi", part: "text", delta: "正在修改核心代码。" });
    emit({ kind: "turn.tool", sessionID, turnID: "turn-multi", callID: "call-2", name: "builtin_file_patch", phase: "ok", ok: true, content: "{}" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-multi", part: "text", delta: "已经修好了！这是最后结论。" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-multi", part: "text", delta: "   \n" });
    emit({ kind: "turn.completed", sessionID, turnID: "turn-multi", assistantMessageID: "a1", seq: 2 });

    // 2a. 末尾仅有工具调用（无新正文）时，保留最后一段非空正文
    emit({ kind: "turn.started", sessionID, turnID: "turn-trailing-tool", seq: 3, clientMessageID: "c2" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-trailing-tool", part: "text", delta: "第一步提示。" });
    emit({ kind: "turn.tool", sessionID, turnID: "turn-trailing-tool", callID: "call-3", name: "builtin_file_read", phase: "ok", ok: true, content: "{}" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-trailing-tool", part: "text", delta: "完成前最后一段正文。" });
    emit({ kind: "turn.tool", sessionID, turnID: "turn-trailing-tool", callID: "call-4", name: "builtin_command_run", phase: "ok", ok: true, content: "{}" });
    emit({ kind: "turn.completed", sessionID, turnID: "turn-trailing-tool", assistantMessageID: "a2", seq: 4 });

    // 2b. input.steered 后仅执行工具无新正文时，回溯 previousSegments 返回最后一段非空正文
    emit({ kind: "turn.started", sessionID, turnID: "turn-steered", seq: 5, clientMessageID: "c3" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-steered", part: "text", delta: "早期分段。" });
    emit({ kind: "turn.tool", sessionID, turnID: "turn-steered", callID: "call-5", name: "builtin_file_read", phase: "ok", ok: true, content: "{}" });
    emit({ kind: "turn.delta", sessionID, turnID: "turn-steered", part: "text", delta: "被引导前最后一段正文。" });
    emit({ kind: "input.steered", sessionID, turnID: "turn-steered", seq: 6, clientMessageID: "c3-steer", userMessageID: "u3-steer", text: "继续" });
    emit({ kind: "turn.tool", sessionID, turnID: "turn-steered", callID: "call-6", name: "builtin_command_run", phase: "ok", ok: true, content: "{}" });
    emit({ kind: "turn.completed", sessionID, turnID: "turn-steered", assistantMessageID: "a3", seq: 7 });

    // 3. 后台/重连 verifyCompletion 路径（无 live overlay）：从 canonical turn.messages 提取最后一段 text
    emit({ kind: "turn.completed", sessionID, turnID: "turn-canonical", assistantMessageID: "m-last", seq: 8 });
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(
      notifications.map((item) => [item.id, item.body]),
      [
        ["turn-multi", "已经修好了！这是最后结论。"],
        ["turn-trailing-tool", "完成前最后一段正文。"],
        ["turn-steered", "被引导前最后一段正文。"],
        ["turn-canonical", "已经修好了，最后一段正文在这里。"],
      ],
    );
  } finally {
    await Promise.allSettled(client.getQueryCache().getAll().map((query) => query.promise));
    source.close();
    client.clear();
    useOverlayStore.getState().clearSession(sessionID);
    if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource);
    else Reflect.deleteProperty(globalThis, "EventSource");
  }
});
