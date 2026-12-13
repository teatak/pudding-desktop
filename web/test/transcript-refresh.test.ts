import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";
import type { ConversationTurn } from "../src/api/client.ts";
import type { TurnsInfiniteData } from "../src/components/transcript/useTranscriptTurns.ts";

const server = await createTestViteServer();
const { refreshLatestTurns, upsertTurnIntoPages } = await server.ssrLoadModule("/src/components/transcript/useTranscriptTurns.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function turn(id: string, sessionID: string, minute = 0): ConversationTurn {
  const at = new Date(Date.UTC(2026, 9, 16, 0, minute)).toISOString();
  return { id, sessionID, clientMessageID: id, status: "completed", createdAt: at, updatedAt: at, messages: [] };
}

function fixture(t: TestContext, sessionID: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const old = turn("old", sessionID);
  const reset = turn("reset", sessionID, 1);
  const requests: ReturnType<typeof deferred<Response>>[] = [];
  t.mock.method(globalThis, "fetch", (input) => {
    if (!String(input).includes("/turns")) return Promise.resolve(Response.json({ approvals: [] }));
    assert.equal(new URL(String(input), "http://localhost").searchParams.get("limit"), "5");
    const request = deferred<Response>();
    requests.push(request);
    return request.promise;
  });
  client.setQueryData(queryKeys.turns(sessionID), { pages: [{ turns: [old], hasMore: false }], pageParams: [undefined] });
  t.after(() => client.clear());
  const reply = (index: number, turns = [old, reset]) => requests[index].resolve(Response.json({ turns, hasMore: false }));
  const ids = () => client.getQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID))!.pages.slice().reverse().flatMap(page => page.turns.map(item => item.id));
  const refresh = () => refreshLatestTurns(client, "test", sessionID) as Promise<void>;
  return { client, old, reset, requests, reply, ids, refresh };
}

test("an in-flight pre-reset snapshot gets one trailing refresh for a burst of changes", async (t) => {
  const f = fixture(t, "trailing-refresh");
  const first = f.refresh();
  await tick();
  assert.equal(f.requests.length, 1);
  const pending = f.refresh();
  assert.equal(first, pending);
  assert.equal(f.refresh(), pending);
  assert.equal(f.requests.length, 1, "requests stay serialized");
  let settled = false;
  void pending.then(() => { settled = true; });
  f.reply(0, [f.old]);
  await tick();
  assert.equal(f.requests.length, 2, "reset must not be swallowed by the old response");
  assert.equal(settled, false, "callers wait for the trailing snapshot too");
  f.reply(1);
  await pending;
  await tick();
  assert.equal(f.requests.length, 2, "the burst is coalesced, not replayed once per call");
  assert.deepEqual(f.ids(), ["old", "reset"]);
});

test("a change during the trailing request schedules another serialized refresh", async (t) => {
  const f = fixture(t, "repeated-trailing-refresh");
  const pending = f.refresh();
  await tick();
  f.refresh();
  f.reply(0, [f.old]);
  await tick();
  assert.equal(f.requests.length, 2);
  const newer = turn("reset-again", "repeated-trailing-refresh", 2);
  assert.equal(f.refresh(), pending);
  f.reply(1);
  await tick();
  assert.equal(f.requests.length, 3);
  f.reply(2, [f.old, f.reset, newer]);
  await pending;
  assert.deepEqual(f.ids(), ["old", "reset", "reset-again"]);
});

test("a failed obsolete request does not discard a pending lifecycle refresh", async (t) => {
  const f = fixture(t, "failed-old-refresh");
  const pending = f.refresh();
  const outcome = pending.then(() => null, error => error);
  await tick();
  f.refresh();
  f.requests[0].reject(new Error("connection lost"));
  await tick();
  assert.equal(f.requests.length, 2);
  f.reply(1);
  assert.equal(await outcome, null);
  assert.deepEqual(f.ids(), ["old", "reset"]);
});

test("a final failure rejects all callers and permits a later retry without polling", async (t) => {
  const f = fixture(t, "failed-final-refresh");
  const pending = f.refresh();
  const rejected = assert.rejects(pending, /still offline/);
  await tick();
  assert.equal(f.refresh(), pending);
  f.reply(0, [f.old]);
  await tick();
  assert.equal(f.requests.length, 2);
  f.requests[1].reject(new Error("still offline"));
  await rejected;
  await tick();
  assert.equal(f.requests.length, 2, "no automatic retry without a new signal");
  const retry = f.refresh();
  assert.notEqual(retry, pending);
  await tick();
  f.reply(2);
  await retry;
  assert.deepEqual(f.ids(), ["old", "reset"]);
});

test("refresh coalescing is scoped to the QueryClient that owns the cache", async (t) => {
  const sessionID = "separate-cache-refresh";
  const f = fixture(t, sessionID);
  const other = new QueryClient();
  t.after(() => other.clear());
  other.setQueryData(queryKeys.turns(sessionID), { pages: [{ turns: [f.old], hasMore: false }], pageParams: [undefined] });
  const first = f.refresh();
  const second = refreshLatestTurns(other, "test", sessionID);
  await tick();
  assert.equal(f.requests.length, 2);
  f.reply(0);
  f.reply(1);
  await Promise.all([first, second]);
  assert.deepEqual(f.ids(), ["old", "reset"]);
  assert.deepEqual(other.getQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID))!.pages.flatMap(page => page.turns.map(item => item.id)), ["old", "reset"]);
});

test("trailing refresh keeps loaded history and does not overwrite a newer terminal turn", async (t) => {
  const sessionID = "refresh-history-preservation";
  const f = fixture(t, sessionID);
  const older = turn("older", sessionID, -1);
  const completed = { ...f.old, updatedAt: "2026-10-16T00:00:30Z" };
  f.client.setQueryData(queryKeys.turns(sessionID), {
    pages: [{ turns: [completed], hasMore: true }, { turns: [older], hasMore: true }],
    pageParams: [undefined, "old"],
  });
  const pending = f.refresh();
  await tick();
  f.refresh();
  f.reply(0, [{ ...f.old, status: "running" }]);
  await tick();
  assert.equal(f.requests.length, 2);
  f.reply(1);
  await pending;
  const cached = f.client.getQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID))!;
  assert.deepEqual(f.ids(), ["older", "old", "reset"]);
  assert.equal(cached.pages.at(-1)!.hasMore, true);
  const retained = cached.pages.flatMap(page => page.turns).find(item => item.id === "old")!;
  assert.equal(retained.status, "completed");
  assert.equal(retained.updatedAt, completed.updatedAt);
});

test("a live turn keeps earlier history when the paged snapshots overlap", async (t) => {
  const sessionID = "live-with-overlap";
  const f = fixture(t, sessionID);
  const key = queryKeys.turns(sessionID);
  const live = turn("live", sessionID, 2);
  f.client.setQueryData(key, { pages: [{ turns: [f.old, f.reset], hasMore: false }], pageParams: [undefined] });
  f.client.setQueryData<TurnsInfiniteData>(key, previous => upsertTurnIntoPages(previous, live));
  const pending = f.refresh();
  await tick();
  f.requests[0].resolve(Response.json({ turns: [f.reset, live], hasMore: true }));
  await pending;
  assert.deepEqual(f.ids(), ["old", "reset", "live"]);
  assert.equal(f.client.getQueryData<TurnsInfiniteData>(key)!.pages.at(-1)!.hasMore, false);
});

for (const recovered of [3, 7]) {
  test(`a recovered t${recovered} cannot hide the history gap before the latest page`, async (t) => {
    const sessionID = `background-history-gap-${recovered}`;
    const f = fixture(t, sessionID);
    const key = queryKeys.turns(sessionID);
    const latest = [3, 4, 5, 6, 7].map(i => turn(`t${i}`, sessionID, i));
    // A background recovery may be the first or last turn of the next snapshot.
    f.client.setQueryData<TurnsInfiniteData>(key, previous => upsertTurnIntoPages(previous, latest[recovered - 3]));
    const pending = f.refresh();
    await tick();
    const turns = recovered === 7 ? [...latest.slice(0, 4), { ...latest[4], status: "running" }] : latest;
    f.requests[0].resolve(Response.json({ turns, hasMore: true }));
    await pending;
    const { pages } = f.client.getQueryData<TurnsInfiniteData>(key)!;
    assert.equal(pages.at(-1)!.hasMore, true);
    assert.equal(pages.at(-1)!.turns[0].id, "t3", "the next history request must include t2");
    assert.deepEqual(f.ids(), latest.map(item => item.id));
    assert.equal(pages[0].turns.at(-1)!.status, "completed");
  });
}

test("a refresh with no transcript cache does not create background history", async (t) => {
  const sessionID = "refresh-without-cache";
  const f = fixture(t, sessionID);
  f.client.clear();
  const pending = f.refresh();
  await tick();
  f.reply(0);
  await pending;
  assert.equal(f.client.getQueryData(queryKeys.turns(sessionID)), undefined);
});

test("a completed refresh releases its slot for the next independent request", async (t) => {
  const f = fixture(t, "refresh-slot-release");
  const first = f.refresh();
  await tick();
  f.reply(0);
  await first;
  const second = f.refresh();
  assert.notEqual(first, second);
  await tick();
  assert.equal(f.requests.length, 2);
  f.reply(1);
  await second;
});

for (const addedTurn of [false, true]) {
  test(`first connection checks the outline before reloading a fresh page (new turn: ${addedTurn})`, async (t) => {
    const { openSessionEventSource } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
    const sessionID = "initial-stream-" + addedTurn;
    const f = fixture(t, sessionID);
    f.client.removeQueries({ queryKey: queryKeys.turns(sessionID) });
    const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
    let stream!: { onopen: () => void; onerror: () => void };
    Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
      onopen!: () => void;
      onerror!: () => void;
      constructor() { stream = this; }
      addEventListener() {}
      close() {}
    } });
    t.after(() => {
      if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource);
      else Reflect.deleteProperty(globalThis, "EventSource");
    });
    const source = openSessionEventSource({ queryClient: f.client, sessionID, token: "test", syncMessages: true, applyEvent() {} });
    t.after(() => source.close());
    f.client.setQueryData(queryKeys.turns(sessionID), { pages: [{ turns: [f.old], hasMore: false }], pageParams: [undefined] });
    const outline = new QueryObserver(f.client, {
      queryKey: queryKeys.turnOutline(sessionID), staleTime: 30_000,
      initialData: { turns: [f.old] },
      queryFn: async () => ({ turns: addedTurn ? [f.old, f.reset] : [f.old] }),
    });
    t.after(outline.subscribe(() => {}));
    stream.onopen();
    await tick();
    assert.equal(f.requests.length, addedTurn ? 1 : 0);
    if (!addedTurn) {
      stream.onerror();
      stream.onopen();
      await tick();
      assert.equal(f.requests.length, 1, "reconnect always recovers history");
    }
    f.reply(0);
    await tick();
    assert.deepEqual(f.ids(), ["old", "reset"]);
  });
}

test("reconnect replay refreshes reset history and context usage without completion alerts", async (t) => {
  const { openSessionEventSource } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const sessionID = "reconnect-reset-race";
  const f = fixture(t, sessionID);
  f.reset.messages = [{ id: "reset-message", sessionID, turnID: f.reset.id, role: "summary", kind: "summary", text: "Context reset", parts: [{ type: "text", text: "Context reset" }], turnIndex: 1, createdAt: f.reset.createdAt,
    metadata: { subagent_reset: { version: 1, parent_session_id: "parent", parent_turn_id: "request", call_id: "reset", expected_turn_id: "old", request_hash: "hash" } } }];
  const listeners = new Map<string, (event: { data: string }) => void>();
  let eventSource!: { onopen: () => void; onerror: () => void };
  const notifications: unknown[] = [];
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const priorSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    addEventListener() {}, removeEventListener() {},
    puddingElectronDesktop: { notifyIfBackground: async (request: unknown) => { notifications.push(request); return true; } },
  } });
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    onopen!: () => void;
    onerror!: () => void;
    constructor() { eventSource = this; }
    addEventListener(kind: string, listener: (event: { data: string }) => void) { listeners.set(kind, listener); }
    close() {}
  } });
  const usageKey = queryKeys.sessionUsage(sessionID);
  let usageRequests = 0;
  const usage = new QueryObserver(f.client, {
    queryKey: usageKey,
    initialData: { contextEstimatedTokens: 9000 },
    queryFn: async () => { usageRequests++; return { contextEstimatedTokens: 128 }; },
    staleTime: 5_000,
  });
  const unsubscribe = usage.subscribe(() => {});
  const source = openSessionEventSource({ queryClient: f.client, sessionID, token: "test", syncMessages: true,
    applyEvent: useOverlayStore.getState().applyEvent,
  });
  try {
    eventSource.onopen();
    await tick();
    assert.equal(f.requests.length, 1);
    eventSource.onerror();
    // The reset commits while disconnected; replay arrives during the old GET.
    eventSource.onopen();
    listeners.get("collaboration.changed")!({ data: JSON.stringify({ kind: "collaboration.changed", sessionID, seq: 1 }) });
    await tick();
    f.reply(0, [f.old]);
    await tick();
    assert.equal(f.requests.length, 2);
    f.reply(1);
    await tick();
    assert.deepEqual(f.ids(), ["old", "reset"]);
    assert.ok(usageRequests > 0);
    assert.equal(f.client.getQueryData<{ contextEstimatedTokens: number }>(usageKey)!.contextEstimatedTokens, 128);
    assert.deepEqual(notifications, []);
  } finally {
    source.close();
    unsubscribe();
    useOverlayStore.getState().clearSession(sessionID);
    if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow); else Reflect.deleteProperty(globalThis, "window");
    if (priorSource) Object.defineProperty(globalThis, "EventSource", priorSource); else Reflect.deleteProperty(globalThis, "EventSource");
  }
});
