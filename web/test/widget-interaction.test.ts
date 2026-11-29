import test from "node:test";
import assert from "node:assert/strict";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { registerWidgetTarget, listWidgetTargets, runWidgetInteraction } = await server.ssrLoadModule("/src/studio/interactionRuntime.ts");

const target = {
  targetID: "run-1",
  sessionID: "session-1",
  itemID: "widget-1",
  revisionHash: "revision",
  bindingVersion: 1,
  title: "Tasks",
};
const observe = { action: "observe" as const, include: ["text" as const, "interfaces" as const] };
const allowed = async () => {};
test("interaction scope, visibility, queue order and closed target validation", async () => {
  let visible = true;
  const calls: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const unregister = registerWidgetTarget(
    target,
    () => visible,
    async () => {
      calls.push("start");
      await pending;
      calls.push("end");
      return true;
    },
  );
  assert.deepEqual(listWidgetTargets("another-session"), []);
  await assert.rejects(
    runWidgetInteraction("another-session", target.targetID, observe, allowed),
    /unavailable|expired/,
  );
  assert.equal(listWidgetTargets(target.sessionID).length, 1);
  visible = false;
  assert.equal(listWidgetTargets(target.sessionID).length, 0);
  await assert.rejects(
    runWidgetInteraction(target.sessionID, target.targetID, observe, allowed),
    /unavailable|expired/,
  );
  visible = true;
  const first = runWidgetInteraction(
    target.sessionID,
    target.targetID,
    observe,
    allowed,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const second = runWidgetInteraction(
    target.sessionID,
    target.targetID,
    observe,
    allowed,
  );
  const rejected = assert.rejects(second, /unavailable|expired/);
  const firstRejected = assert.rejects(first, /unavailable|expired/);
  unregister();
  release();
  await firstRejected;
  await rejected;
  assert.deepEqual(calls, ["start", "end"]);
  await assert.rejects(
    runWidgetInteraction(target.sessionID, target.targetID, observe, allowed),
    /unavailable|expired/,
  );
});

test("authorization is checked again for queued work and after asynchronous authorization", async () => {
  let executed = 0;
  const unregister = registerWidgetTarget(
    target,
    () => true,
    async () => ++executed,
  );
  await assert.rejects(
    runWidgetInteraction(
      target.sessionID,
      target.targetID,
      observe,
      async () => {
        throw new Error("mount revoked");
      },
    ),
    /revoked/,
  );
  await assert.rejects(
    runWidgetInteraction(
      target.sessionID,
      target.targetID,
      observe,
      async () => {
        unregister();
      },
    ),
    /unavailable|expired/,
  );
  assert.equal(executed, 0);
});

test("page operations and interface invocations use one queue", async () => {
  const calls: string[] = [];
  const unregister = registerWidgetTarget(
    target,
    () => true,
    async (operation) => {
      calls.push(operation.action + ":start");
      await new Promise((resolve) => setTimeout(resolve, 5));
      calls.push(operation.action + ":end");
    },
  );
  await Promise.all([
    runWidgetInteraction(
      target.sessionID,
      target.targetID,
      { action: "click", selector: "button" },
      allowed,
    ),
    runWidgetInteraction(
      target.sessionID,
      target.targetID,
      {
        action: "invoke",
        name: "addTodo",
        input: { title: "Review" },
        expectedStateVersion: 0,
      },
      allowed,
    ),
  ]);
  assert.deepEqual(calls, [
    "click:start",
    "click:end",
    "invoke:start",
    "invoke:end",
  ]);
  unregister();
});

test("cross-session operations still serialize on the same shared guest", async () => {
  const events: string[] = [];
  const unregister = registerWidgetTarget(
    { ...target, targetID: "shared", runID: "run" },
    () => true,
    async (_op, sessionID, actor) => {
      events.push(`start:${sessionID}:${actor?.participantID}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
      events.push(`end:${sessionID}`);
    },
  );
  const auth = (id: string) => async () => ({
    runID: "run",
    participantID: id,
  });
  try {
    await Promise.all([
      runWidgetInteraction("a", "shared", observe, auth("pa")),
      runWidgetInteraction("b", "shared", observe, auth("pb")),
    ]);
    assert.deepEqual(events, ["start:a:pa", "end:a", "start:b:pb", "end:b"]);
  } finally {
    unregister();
  }
});

test("Studio conversation grants are item-scoped and survive guest reload but revoke on session switch or hiding", async (t) => {
  const { registerStudioWidgetSession } = await server.ssrLoadModule("/src/studio/interactionRuntime.ts");
  const library = { ...target, sessionID: "library", targetID: "library-old" };
  const release = registerStudioWidgetSession(library.itemID, "studio-session");
  t.after(release);
  let close = registerWidgetTarget(library, () => true, async () => "ok");
  t.after(() => close());
  assert.equal(listWidgetTargets("studio-session").length, 1);
  assert.deepEqual(listWidgetTargets("stranger"), []);
  assert.equal(await runWidgetInteraction("studio-session", library.targetID, observe, allowed), "ok");
  close();
  close = registerWidgetTarget({ ...library, targetID: "library-new" }, () => true, async () => "reloaded");
  assert.equal(listWidgetTargets("studio-session")[0].targetID, "library-new");
  await assert.rejects(runWidgetInteraction("studio-session", library.targetID, observe, allowed), /expired/);
  assert.equal(await runWidgetInteraction("studio-session", "library-new", observe, allowed), "reloaded");
  release();
  assert.deepEqual(listWidgetTargets("studio-session"), []);
  await assert.rejects(runWidgetInteraction("studio-session", "library-new", observe, allowed), /unavailable/);
  t.after(registerStudioWidgetSession("another-item", "studio-session"));
  assert.deepEqual(listWidgetTargets("studio-session"), []);
  const next = registerStudioWidgetSession(library.itemID, "next-session");
  assert.equal(listWidgetTargets("next-session").length, 1);
  await assert.rejects(runWidgetInteraction("next-session", "library-new", observe, async () => { next(); }), /unavailable/);
});

test("starting a seated activity during page authorization cannot inherit ordinary-page access", async t => {
  const { bindWidgetTarget } = await server.ssrLoadModule('/src/studio/interactionRuntime.ts');
  const page = { ...target, targetID:'starting-activity', sessionID:'library' };
  let executed = false;
  t.after(registerWidgetTarget(page,()=>true,async()=>{executed=true;}));
  await assert.rejects(runWidgetInteraction('external-agent',page.targetID,observe,async()=>{
    bindWidgetTarget(page.targetID,'new-run');
  },'external'),/participation changed/);
  assert.equal(executed,false);
});
