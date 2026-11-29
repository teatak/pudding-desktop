import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { reconcileBackgroundSessionTurn } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { isSessionTurnRunning } = await server.ssrLoadModule("/src/components/session-rail/activity.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const sessionID = "background-snapshot";
const createdAt = "2026-10-07T00:00:00Z";

function snapshot(status: string, id = "turn", clientMessageID = "input") {
  return { id, sessionID, clientMessageID, status, createdAt, updatedAt: createdAt,
    messages: [{ id: "user", sessionID, turnID: id, role: "user", clientMessageID, text: "test", createdAt }] };
}
function start(id = "turn", clientMessageID = "input", seq = 1) {
  const state = useOverlayStore.getState();
  state.startSubmittingTurn(sessionID, clientMessageID);
  state.acceptSubmittingTurn(sessionID, clientMessageID, id);
  state.applyEvent({ kind: "turn.started", sessionID, turnID: id, seq, clientMessageID, userMessageID: "user", text: "test" });
}
function running() {
  const state = useOverlayStore.getState();
  return isSessionTurnRunning({ id: sessionID, running: false }, state.runningTurns, state.turnPhases);
}

for (const status of ["completed", "failed", "cancelled"]) {
  test(`a background ${status} snapshot retires activity when no terminal SSE arrives`, t => {
    const client = new QueryClient();
    const state = useOverlayStore.getState();
    state.clearSession(sessionID);
    t.after(() => { client.clear(); useOverlayStore.getState().clearSession(sessionID); });
    state.addPendingUser({ sessionID, clientMessageID: "input", status: "submitting", text: "test", createdAt });
    start();
    client.setQueryData(queryKeys.turns(sessionID), { pages: [{ turns: [snapshot("running")], hasMore: false }], pageParams: [undefined] });
    assert.equal(running(), true, "a refreshed idle list alone cannot reconcile the old SSE overlay");
    const terminal = snapshot(status);
    reconcileBackgroundSessionTurn(client, terminal);
    assert.equal(running(), false);
    assert.equal(Boolean(useOverlayStore.getState().completedSessions[sessionID]), status === "completed");
    assert.deepEqual(useOverlayStore.getState().pendingUsers[sessionID], []);
    assert.equal(useOverlayStore.getState().lastEventSeqs[sessionID], 1, "REST must not fabricate an SSE cursor");
    assert.equal(client.getQueryData(queryKeys.turns(sessionID)).pages[0].turns[0].status, status);
    state.acceptSubmittingTurn(sessionID, "input", "turn");
    assert.equal(running(), false, "a late submit ACK must not revive the completed activity");
    state.clearSessionCompletion(sessionID);
    reconcileBackgroundSessionTurn(client, terminal);
    assert.equal(Boolean(useOverlayStore.getState().completedSessions[sessionID]), false, "an acknowledged result cannot re-light on repeated snapshots");
  });
}

test("a still-running canonical turn cannot be ended by an older idle session list", t => {
  const client = new QueryClient();
  useOverlayStore.getState().clearSession(sessionID);
  t.after(() => { client.clear(); useOverlayStore.getState().clearSession(sessionID); });
  start();
  const before = useOverlayStore.getState();
  reconcileBackgroundSessionTurn(client, snapshot("running"));
  assert.equal(useOverlayStore.getState(), before);
  for (const turns of [[], [snapshot("running")]]) {
    useOverlayStore.getState().reconcileTurns(sessionID, turns, false);
    assert.equal(useOverlayStore.getState().runningTurns[sessionID], "turn");
  }
  assert.equal(running(), true);
});

for (const started of [false, true]) {
  test(`an old completion cannot clear a newer ${started ? "streaming" : "unacknowledged"} submission`, t => {
    const client = new QueryClient();
    const state = useOverlayStore.getState();
    state.clearSession(sessionID);
    t.after(() => { client.clear(); useOverlayStore.getState().clearSession(sessionID); });
    start();
    state.startSubmittingTurn(sessionID, "next-input");
    if (started) start("next-turn", "next-input", 2);
    const before = useOverlayStore.getState();
    reconcileBackgroundSessionTurn(client, snapshot("completed"));
    assert.equal(useOverlayStore.getState(), before);
    assert.equal(running(), true);
    assert.equal(client.getQueryData(queryKeys.turns(sessionID)), undefined);
  });
}

test("an accepted background submission completes even before its start event was received", t => {
  const client = new QueryClient();
  const state = useOverlayStore.getState();
  state.clearSession(sessionID);
  t.after(() => { client.clear(); useOverlayStore.getState().clearSession(sessionID); });
  state.startSubmittingTurn(sessionID, "input");
  state.acceptSubmittingTurn(sessionID, "input", "turn");
  assert.equal(running(), true);
  reconcileBackgroundSessionTurn(client, snapshot("completed"));
  assert.equal(running(), false);
  assert.equal(useOverlayStore.getState().completedSessions[sessionID], true);
});
