import test from "node:test";
import assert from "node:assert/strict";
import { widgetRequestRejection, widgetQueuedRunRejection, executePreparedWidgetAction } from "../src/studio/widgetRequestPolicy.ts";

const request = {
  method: "interactionCandidates",
  visible: false,
  connected: false,
  bytes: 100,
  maxBytes: 1048576,
};
test("a newly mounted hidden widget can read candidates before its viewport appears", () => {
  assert.equal(widgetRequestRejection(request), null);
});

test("only a host-approved action can execute without a confirmation prompt", async () => {
  for (const action of [{}, { confirmationRequired: true }, { confirmationRequired: false }]) {
    const calls: string[] = [];
    const result = await executePreparedWidgetAction(action, new AbortController().signal,
      async () => { calls.push("confirm"); return "confirmed"; },
      async () => { calls.push("execute"); return "executed"; });
    assert.deepEqual(calls, [action.confirmationRequired === false ? "execute" : "confirm"]);
    assert.equal(result, action.confirmationRequired === false ? "executed" : "confirmed");
  }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(executePreparedWidgetAction({confirmationRequired:false}, controller.signal,
    async () => assert.fail("closed widget requested confirmation"),
    async () => assert.fail("closed widget dispatched a write")), /abort/i);
});
test("hidden writes remain blocked and request limits have precise errors", () => {
  assert.equal(
    widgetRequestRejection({ ...request, method: "interactionConnect" })?.code,
    "widget_hidden",
  );
  assert.equal(
    widgetRequestRejection({ ...request, bytes: 1048577 })?.code,
    "request_too_large",
  );
  assert.equal(
    widgetRequestRejection({
      ...request,
      connected: true,
      method: "stateWrite",
    }),
    null,
  );
});

import { createWidgetRequestQueue } from "../src/studio/widgetRequestQueue.ts";
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
test("host request queue executes a bounded FIFO and returns each result to its caller", async () => {
  const queue = createWidgetRequestQueue(4), started: number[] = [], release = new Map<number, (value: number) => void>();
  let active = 0, peak = 0;
  const pending = Array.from({length: 12}, (_, i) => queue.run(String(i), async () => {
    peak = Math.max(peak, ++active);
    try { return await new Promise<number>(resolve => release.set(i, resolve)); }
    finally { active--; }
  }, () => { started.push(i); }));
  await tick(); assert.deepEqual(started, [0,1,2,3]);
  for (let i = 0; i < 12; i++) { release.get(i)!(i); await tick(); }
  assert.deepEqual(await Promise.all(pending), Array.from({length:12}, (_, i) => i));
  assert.equal(peak, 4); assert.deepEqual(started, Array.from({length:12}, (_, i) => i));
});
test("queued cancellation never executes, and running cancellation keeps its slot until settled", async () => {
  const queue = createWidgetRequestQueue(1);
  let finish!: () => void, runningSignal!: AbortSignal, latestStarted = false;
  const running = queue.run("running", async signal => { runningSignal=signal; await new Promise<void>(resolve=>{finish=resolve}); }, () => {});
  const queued = queue.run("queued", async()=>assert.fail("cancelled queued request executed"),()=>assert.fail("cancelled request announced execution"));
  const queuedResult = assert.rejects(queued, /abort/i);
  const latest = queue.run("latest", async()=>"latest",()=>{latestStarted=true});
  await tick(); queue.cancel("queued"); queue.cancel("running"); await queuedResult;
  assert.equal(runningSignal.aborted,true); assert.equal(latestStarted,false);
  finish(); await running; assert.equal(await latest,"latest");
});
test("queue bounds and teardown retain real failures and never start stale requests", async () => {
  const queue = createWidgetRequestQueue(1,1); let rejectRunning!: (error: Error) => void;
  const running = queue.run("running",()=>new Promise<never>((_,reject)=>{rejectRunning=reject}),()=>{});
  const failure = assert.rejects(running,/real failure/);
  const waiting = queue.run("waiting",async()=>assert.fail("stale request executed"),()=>{});
  const cancelled = assert.rejects(waiting,/abort/i);
  await assert.rejects(queue.run("excess",async()=>{},()=>{}),{code:"request_queue_full"});
  await tick(); queue.cancelAll(); await cancelled;
  rejectRunning(new Error("real failure")); await failure;
  assert.equal(await queue.run("fresh",async()=>"fresh",()=>{}),"fresh");
});

test("queued activity changes retain their original run while ordinary reads remain independent", () => {
  for (const method of ["interactionNotify","interactionRequests","interactionControl","interactionConnect"]) {
    assert.equal(widgetQueuedRunRejection(method,"old","new")?.code,"widget_run_changed");
    assert.equal(widgetQueuedRunRejection(method,"old","old"),null);
  }
  assert.equal(widgetQueuedRunRejection("query","old","new"),null);
  assert.equal(widgetQueuedRunRejection("query","old","new","old")?.code,"widget_run_changed");
  assert.equal(widgetQueuedRunRejection("interactionConnect",undefined,undefined),null);
});
