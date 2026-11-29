import assert from "node:assert/strict";
import test from "node:test";
import { recoverWidgetActivity, recoveredPlayersConnected } from "../src/studio/widgetRunRecovery.ts";
import type { WidgetRun } from "../contracts/widget.ts";
import { inspectWidget, notifyWidgetInspectorReady, registerWidgetInspector, listWidgetRuntimes, reloadWidgetRuntime, waitForWidgetRuntime } from "../src/studio/runtime.ts";
const emptyInspection = async () => ({ text: "", controls: [], errors: [], requests: [],
  layout: { viewportWidth: 1, viewportHeight: 1, documentWidth: 1, horizontalOverflow: false } });

test("automatic recovery preserves a live lease and its status without replaying work", async () => {
  const running = { id: "existing", status: "running", participants: [{ id: "player" }] } as WidgetRun;
  const restored = await recoverWidgetActivity({
    read: async () => running,
    reopen: async () => { throw new Error("must not replace a live activity"); },
    unavailable: () => false,
  });
  assert.equal(restored.id, running.id);
  assert.equal(restored.status, "running");
  assert.deepEqual(restored.participants, running.participants);
});

test("only an expired activity is reopened as paused; transport and authorization failures propagate", async () => {
  const expired = new Error("expired"), denied = new Error("denied"), offline = new Error("offline");
  const paused = { id: "replacement", status: "paused", receipts: [] } as unknown as WidgetRun;
  let opens = 0;
  const operations = {
    read: async (): Promise<WidgetRun> => { throw expired; },
    reopen: async () => { opens++; return paused; },
    unavailable: (error: unknown) => error === expired,
  };
  assert.equal(await recoverWidgetActivity(operations), paused);
  assert.equal(opens, 1);
  await assert.rejects(recoverWidgetActivity({ ...operations, read: async () => { throw offline; } }), error => error === offline);
  assert.equal(opens, 1, "network failures do not create replacement leases");
  await assert.rejects(recoverWidgetActivity({ ...operations, reopen: async () => { throw denied; } }), error => error === denied);
  await assert.rejects(recoverWidgetActivity({ ...operations, reopen: async () => null }), /could not be restored/);
});

test("recovery waits for the original external players, without waiting for human or internal session players", () => {
  const run = { participants: [{ id: "human" }, { id: "session", sessionID: "chat" },
    { id: "black", externalID: "agent-a" }, { id: "white", externalID: "agent-b" }] } as WidgetRun;
  assert.equal(recoveredPlayersConnected(run, []), false);
  assert.equal(recoveredPlayersConnected(run, [{ id: "agent-a", connected: true }, { id: "agent-b", connected: false }]), false);
  assert.equal(recoveredPlayersConnected(run, [{ id: "replacement", connected: true }, { id: "agent-b", connected: true }]), false);
  assert.equal(recoveredPlayersConnected(run, [{ id: "agent-a", connected: true }, { id: "agent-b", connected: true }]), true);
  assert.equal(recoveredPlayersConnected({ ...run, participants: run.participants.slice(0, 2) }, []), true);
});

test("inspection selects the visible widget when the same revision is open in multiple sessions", async () => {
  const hidden = registerWidgetInspector("canvas-1:revision-1:1", async () => ({
    text: "hidden", controls: [], errors: [], requests: [],
  }), () => false);
  const visible = registerWidgetInspector("canvas-1:revision-1:1", async () => ({
    text: "visible", controls: [], errors: [], requests: [],
  }), () => true);
  try {
    assert.equal((await inspectWidget("canvas-1", "revision-1")).text, "visible");
    visible();
    await assert.rejects(inspectWidget("canvas-1", "revision-1"), /Open the exact widget revision/);
  } finally {
    hidden();
    visible();
  }
});

test("readiness waits for the requested session and promotion from preview to interactive page", async () => {
  let interactive = false;
  const wrong = registerWidgetInspector("ready:hash:1", emptyInspection, () => true, () => true, "other",
    { state: () => ({ targetID: "wrong", interactive: true }), reload: () => {} });
  const own = registerWidgetInspector("ready:hash:1", emptyInspection, () => true, () => true, "owner",
    { state: () => ({ targetID: "correct", interactive }), reload: () => {} });
  try {
    let settled = false;
    const waiting = waitForWidgetRuntime("ready", "hash", "owner", 100, true).then(state => { settled = true; return state; });
    await Promise.resolve();
    assert.equal(settled, false, "a connected read-only preview is not an interactive page");
    interactive = true;
    notifyWidgetInspectorReady();
    assert.equal((await waiting).targetID, "correct");
  } finally { wrong(); own(); }
});

test("reload waits for a replacement target and does not reload another scope", async () => {
  let ready = true, targetID = "old", reloads = 0;
  const off = registerWidgetInspector("reload:hash:1", emptyInspection, () => true, () => ready, "owner", {
    state: () => ({ targetID, interactive: true }),
    reload: () => { ready = false; reloads++; notifyWidgetInspectorReady(); },
  });
  try {
    assert.equal(reloadWidgetRuntime("reload", "hash", "other"), false);
    assert.equal(reloads, 0);
    assert.equal(reloadWidgetRuntime("reload", "hash", "owner"), true);
    assert.equal(listWidgetRuntimes().find(p => p.itemID === "reload")?.status, "initializing");
    const waiting = waitForWidgetRuntime("reload", "hash", "owner", 100);
    targetID = "new"; ready = true; notifyWidgetInspectorReady();
    assert.equal((await waiting).targetID, "new");
    assert.equal(reloads, 1);
  } finally { off(); }
});

test("initialization failure and an unfinished mount return explicit states", async () => {
  const off = registerWidgetInspector("failed:hash:1", emptyInspection, () => true, () => false, "owner", {
    state: () => ({ targetID: "failed-target", interactive: true, error: "Core page open failed" }), reload: () => {},
  });
  try {
    const failed = await waitForWidgetRuntime("failed", "hash", "owner", 100);
    assert.equal(failed.status, "failed");
    assert.equal(failed.message, "Core page open failed");
    const pending = await waitForWidgetRuntime("not-mounted", "hash", "owner", 0);
    assert.equal(pending.status, "initializing");
    assert.equal(pending.targetID, undefined);
  } finally { off(); }
});

test("inspection waits for the exact preview frame to connect", async () => {
  let ready = false;
  const unregister = registerWidgetInspector("canvas-2:revision-2:1", async () => ({
    text: "ready", controls: [], errors: [], requests: [],
  }), () => true, () => ready);
  try {
    const result = inspectWidget("canvas-2", "revision-2", 100);
    ready = true;
    notifyWidgetInspectorReady();
    assert.equal((await result).text, "ready");
  } finally {
    unregister();
  }
});

test("inspection selects its owning session when another session displays the same revision", async () => {
  const main = registerWidgetInspector("canvas-3:revision-3:1", async () => ({
    text: "other session", controls: [], errors: [], requests: [],
  }), () => true);
  const preview = registerWidgetInspector("canvas-3:revision-3:1", async () => ({
    text: "target session", controls: [], errors: [], requests: [],
  }), () => true, () => true, "session-target");
  try {
    assert.equal((await inspectWidget("canvas-3", "revision-3", 0, "session-target")).text, "target session");
  } finally {
    main();
    preview();
  }
});

test("a read-only ready page is not reported as still initializing after waiting for promotion", async () => {
  const off = registerWidgetInspector("preview:hash:1", emptyInspection, () => true, () => true, "owner", {
    state: () => ({ targetID: "preview", interactive: false }), reload: () => {},
  });
  try {
    const state = await waitForWidgetRuntime("preview", "hash", "owner", 0, true);
    assert.equal(state.status, "ready");
    assert.equal(state.interactive, false);
  } finally { off(); }
});

test("inspection reports initialization failure both before and during its wait", async () => {
  let error: string | undefined;
  const off = registerWidgetInspector("broken:hash:1", emptyInspection, () => true, () => false, "owner", {
    state: () => ({ targetID: "broken", interactive: false, error }), reload: () => {},
  });
  try {
    const waiting = inspectWidget("broken", "hash", 10000, "owner");
    error = "Page service disconnected";
    notifyWidgetInspectorReady();
    await assert.rejects(waiting, /Page service disconnected/);
    await assert.rejects(inspectWidget("broken", "hash", 0, "owner"), /Page service disconnected/);
  } finally { off(); }
});

test("a failed interaction does not block read-only inspection of a connected page", async () => {
  const off = registerWidgetInspector("diagnostic:hash:1", emptyInspection, () => true, () => true, "owner", {
    state: () => ({ targetID: "revoked", interactive: true, error: "Interaction timed out" }), reload: () => {},
  });
  try {
    assert.deepEqual(await inspectWidget("diagnostic", "hash", 0, "owner"), await emptyInspection());
  } finally { off(); }
});
