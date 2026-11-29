import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { backgroundEventSessionIDs, scheduledTaskCompletionChanges } = await server.ssrLoadModule("/src/components/session-rail/activity.ts");

function task(id: string, sessionID: string, runID: string, status: string) {
  return { id, sessionID, latestRun: { id: runID, status } };
}

test("a short scheduled run completed outside the current session lights the existing dot", () => {
  const active = new Set(["current"]);
  assert.deepEqual(backgroundEventSessionIDs(
    [{ id: "other", running: false, backgroundProcessCount: 0 }], active, {}, {}, undefined,
  ), [], "an idle session snapshot does not subscribe to the run's SSE events");

  const initial = scheduledTaskCompletionChanges([task("schedule", "other", "old", "completed")], null, active);
  assert.deepEqual([...initial.completedSessionIDs], [], "initial history is not new activity");
  const finished = scheduledTaskCompletionChanges([task("schedule", "other", "new", "completed")], initial.runs, active);
  assert.deepEqual([...finished.completedSessionIDs], ["other"], "a run missed between polls is still noticed");
  assert.deepEqual([...scheduledTaskCompletionChanges([task("schedule", "other", "new", "completed")], finished.runs, active).completedSessionIDs], [], "polling does not re-light an acknowledged run");
  const next = scheduledTaskCompletionChanges([task("schedule", "other", "next", "running")], finished.runs, active);
  assert.deepEqual([...next.startedSessionIDs], ["other"], "a new run clears the previous completion");
  assert.deepEqual([...scheduledTaskCompletionChanges([task("schedule", "other", "skipped", "skipped")], next.runs, active).completedSessionIDs], [], "skipped runs are not successes");
});

test("scheduled completions never mark the currently presented session", () => {
  const active = new Set(["current"]);
  const initial = scheduledTaskCompletionChanges([task("schedule", "current", "run", "running")], null, active);
  const finished = scheduledTaskCompletionChanges([task("schedule", "current", "run", "completed")], initial.runs, active);
  assert.deepEqual([...finished.completedSessionIDs], []);
});

test("remote rail reserves HTTP connections even when many background sessions are running", () => {
  const sessions = Array.from({ length: 12 }, (_, index) => ({
    id: `running-${index}`, running: true, backgroundProcessCount: 0,
  }));
  const active = new Set(["running-0"]);
  assert.equal(backgroundEventSessionIDs(sessions, active, {}, {}, undefined).length, 11,
    "desktop retains background event subscriptions");
  assert.deepEqual(backgroundEventSessionIDs(sessions, active, {}, {}, undefined, false), [],
    "remote does not consume the browser's connection pool with background streams");
});

test("the fixed assistant stays subscribed while idle, with no duplicate visible or remote stream", () => {
  const assistant = { id: "assistant", running: false, backgroundProcessCount: 0 };
  const ordinary = { id: "ordinary", running: false, backgroundProcessCount: 0 };
  assert.deepEqual(backgroundEventSessionIDs([ordinary, assistant], new Set([ordinary.id]), {}, {}, undefined, true, assistant.id), [assistant.id]);
  assert.deepEqual(backgroundEventSessionIDs([ordinary, assistant], new Set([assistant.id]), {}, {}, undefined, true, assistant.id), []);
  assert.deepEqual(backgroundEventSessionIDs([ordinary, assistant], new Set(), {}, {}, undefined, false, assistant.id), []);
});

test("missed scheduled endings reconcile the exact turn without treating history or cancellation as new success", () => {
  const previous = scheduledTaskCompletionChanges([task("schedule", "assistant", "run", "running")], null, new Set()).runs;
  const completed = { ...task("schedule", "assistant", "run", "completed"), latestRun: { id: "run", status: "completed", turnID: "exact-turn" } };
  const changed = scheduledTaskCompletionChanges([completed], previous, new Set());
  assert.deepEqual([...changed.completedSessionIDs], ["assistant"]);
  assert.equal(changed.settledRuns[0].turnID, "exact-turn");
  assert.deepEqual(scheduledTaskCompletionChanges([completed], changed.runs, new Set()).settledRuns, []);
  const cancelled = { ...completed, latestRun: { ...completed.latestRun, status: "cancelled" } };
  const stopped = scheduledTaskCompletionChanges([cancelled], previous, new Set());
  assert.deepEqual([...stopped.completedSessionIDs], []);
  assert.equal(stopped.settledRuns[0].turnID, "exact-turn");
});
