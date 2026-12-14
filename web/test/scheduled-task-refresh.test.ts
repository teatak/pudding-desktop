import assert from "node:assert/strict";
import { before, test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

async function loadTestModules() {
  const server = await createTestViteServer();
  const { computeNextScheduledTasksInterval, scheduledTasksKey } = await server.ssrLoadModule("/src/lib/scheduledTasks.ts");
  const { openSessionEventSource } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const transport = await server.ssrLoadModule("/src/state/apiTransport.ts");
  return { computeNextScheduledTasksInterval, scheduledTasksKey, openSessionEventSource, useOverlayStore, transport };
}
let modules: Awaited<ReturnType<typeof loadTestModules>>;
before(async () => { modules = await loadTestModules(); });
const now = Date.parse("2026-10-17T12:00:00Z");
const at = (delay: number) => new Date(now + delay).toISOString();
const settle = () => new Promise(resolve => setImmediate(resolve));

test("empty and idle task snapshots keep a bounded reconciliation interval", () => {
  const { computeNextScheduledTasksInterval } = modules;
  for (const tasks of [
    undefined, [],
    [{ state: "paused", nextAt: at(1000) }],
    [{ state: "ended" }],
    [{ state: "enabled" }],
    [{ state: "enabled", nextAt: "invalid" }],
    [{ state: "enabled", nextAt: at(-10_000) }],
  ]) {
    assert.equal(computeNextScheduledTasksInterval(tasks, now), 30_000,
      "other clients can create or change tasks even when this snapshot is idle");
  }
});

test("future schedules reconcile within 30 seconds while retaining the trigger buffer", () => {
  const { computeNextScheduledTasksInterval } = modules;
  for (const delay of [60_000, 24 * 60 * 60_000, 30 * 24 * 60 * 60_000]) {
    assert.equal(computeNextScheduledTasksInterval([{ state: "enabled", nextAt: at(delay) }], now), 30_000);
  }
  assert.equal(computeNextScheduledTasksInterval([
    { state: "paused", nextAt: at(100) },
    { state: "enabled", nextAt: at(20_000) },
    { state: "enabled", nextAt: at(2000) },
  ], now), 3000, "use the nearest enabled schedule plus the one-second trigger buffer");
  assert.equal(computeNextScheduledTasksInterval([{ state: "enabled", nextAt: at(500) }], now), 1500);
});

test("running tasks and just-due schedules retain their short polling intervals", () => {
  const { computeNextScheduledTasksInterval } = modules;
  assert.equal(computeNextScheduledTasksInterval([{ state: "enabled", activeRun: { status: "running" } }], now), 3000);
  for (const delay of [0, -1, -9999]) {
    assert.equal(computeNextScheduledTasksInterval([{ state: "enabled", nextAt: at(delay) }], now), 1000);
  }
});

for (const remote of [false, true]) {
  test(`${remote ? "remote" : "desktop"} schedule tool success and SSE reconnect refresh the active task query`, async (t) => {
    const { scheduledTasksKey, openSessionEventSource, useOverlayStore, transport } = modules;
    const sessionID = `scheduled-refresh-${remote ? "remote" : "desktop"}`;
    const listeners = new Map<string, (event: { data: string }) => void>();
    let eventSource: { onopen?: () => void; onerror?: () => void };
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const previousSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
    const previousAuthentication = transport.usesCookieAuthentication();
    Object.defineProperty(globalThis, "window", { configurable: true, value: {
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    } });
    Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
      onopen?: () => void;
      onerror?: () => void;
      constructor() { eventSource = this; }
      addEventListener(kind: string, listener: (event: { data: string }) => void) { listeners.set(kind, listener); }
      close() {}
    } });
    const turn = { id: "turn", sessionID, clientMessageID: "input", status: "running", createdAt: at(0), updatedAt: at(0), messages: [] };
    t.mock.method(globalThis, "fetch", async input => {
      if (String(input).endsWith("/turns/turn")) return Response.json(turn);
      return String(input).includes("/turns") ? Response.json({ turns: [turn], hasMore: false }) : Response.json({ approvals: [] });
    });
    transport.configureCookieAuthentication(remote);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let canonicalTasks = [{ id: "created-by-tool" }];
    let taskRequests = 0;
    const observer = new QueryObserver(client, {
      queryKey: scheduledTasksKey,
      initialData: { tasks: [] as { id: string }[] },
      staleTime: Infinity,
      queryFn: async () => { taskRequests++; return { tasks: canonicalTasks }; },
    });
    const unsubscribe = observer.subscribe(() => {});
    const source = openSessionEventSource({
      queryClient: client, sessionID, token: remote ? "" : "test", syncMessages: false,
      applyEvent: (event: { kind: string }) => useOverlayStore.getState().applyEvent(event),
    });
    const emitTool = (name: string, phase: string) => listeners.get("turn.tool")!({ data: JSON.stringify({
      kind: "turn.tool", sessionID, turnID: "turn", callID: `${name}-${phase}`, name, phase,
    }) });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      await settle();
      assert.equal(taskRequests, 0);
      for (const phase of ["streaming_args", "running", "output", "error"]) emitTool("builtin_scheduled_task", phase);
      emitTool("builtin_command_run", "ok");
      t.mock.timers.tick(16);
      await settle();
      assert.equal(taskRequests, 0, "partial, failed, and unrelated tool events must not refetch tasks");

      emitTool("builtin_scheduled_task", "ok");
      t.mock.timers.tick(16);
      await settle();
      assert.equal(taskRequests, 1, "successful scheduling refreshes an active, initially empty task list once");
      assert.deepEqual(client.getQueryData(scheduledTasksKey), { tasks: [{ id: "created-by-tool" }] });

      eventSource!.onerror!();
      await settle();
      assert.equal(taskRequests, 1, "a stream error does not repeatedly fetch tasks");
      canonicalTasks = [{ id: "changed-while-disconnected" }];
      eventSource!.onopen!();
      await settle();
      assert.equal(taskRequests, 2);
      assert.deepEqual(client.getQueryData(scheduledTasksKey), { tasks: canonicalTasks },
        "connecting reconciles schedule changes whose transient tool events were missed");
    } finally {
      await Promise.allSettled(client.getQueryCache().getAll().map(query => query.promise));
      source.close(); unsubscribe(); client.clear(); useOverlayStore.getState().clearSession(sessionID);
      transport.configureCookieAuthentication(previousAuthentication);
      if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow); else Reflect.deleteProperty(globalThis, "window");
      if (previousSource) Object.defineProperty(globalThis, "EventSource", previousSource); else Reflect.deleteProperty(globalThis, "EventSource");
    }
  });
}
