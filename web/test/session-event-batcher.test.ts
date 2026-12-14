import assert from "node:assert/strict";
import { test } from "node:test";

import { createSessionEventBatcher } from "../src/lib/sessionEventBatcher.ts";

const delta = (text: string, part: "text" | "thought" = "text", sessionID = "session") => ({
  kind: "turn.delta" as const, sessionID, turnID: "turn", part, delta: text,
});

test("continuous deltas flush on a fixed deadline without dropping content", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const received = [];
  const batch = createSessionEventBatcher((event) => received.push(event));
  batch.push(delta("一"));
  t.mock.timers.tick(30);
  batch.push(delta("二"));
  t.mock.timers.tick(19);
  assert.equal(received.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(received, [delta("一二")]);
  batch.push(delta("三"));
  batch.flush(); // Disconnect/unmount must retain the last partial response.
  t.mock.timers.tick(100);
  assert.deepEqual(received, [delta("一二"), delta("三")]);
});

test("a burst of tools is deferred together, preserving every phase, result and boundary", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const received = [];
  const batch = createSessionEventBatcher((event) => received.push(event));
  const tools = Array.from({ length: 132 }, (_, i) => ({
    kind: "turn.tool" as const, sessionID: "session", turnID: "turn", callID: String(Math.floor(i / 4)),
    phase: (["streaming_args", "running", "output", "ok"] as const)[i % 4], content: String(i),
  }));
  batch.push(tools[0]);
  t.mock.timers.tick(15);
  tools.slice(1).forEach(batch.push);
  assert.deepEqual(received, []);
  t.mock.timers.tick(1);
  assert.deepEqual(received, tools);

  const interrupted = { ...tools[0], phase: "error" as const, summaryKind: "handoff_steered" };
  const steer = { kind: "input.steered" as const, sessionID: "session", turnID: "turn", seq: 2, clientMessageID: "guide", userMessageID: "guide", text: "update" };
  batch.push(interrupted);
  batch.push(steer);
  assert.deepEqual(received.slice(tools.length), [interrupted, steer]);
  const next = { ...tools[0], callID: "next" };
  batch.push(next);
  batch.flush(); // disconnect
  t.mock.timers.tick(100);
  assert.deepEqual(received, [...tools, interrupted, steer, next]);
});

test("session, part, tool and steering boundaries retain event order", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const received = [];
  const batch = createSessionEventBatcher((event) => received.push(event));
  const events = [
    delta("思考", "thought"), delta("答案"), delta("另一个会话", "text", "other"),
    { ...delta("另一轮"), turnID: "other-turn" },
    { kind: "turn.tool" as const, sessionID: "session", turnID: "turn", callID: "call", phase: "running" as const },
    delta("调用后"),
    { kind: "input.steered" as const, sessionID: "session", turnID: "turn", seq: 2, clientMessageID: "guide", userMessageID: "guide", text: "引导" },
  ];
  events.forEach(batch.push);
  assert.deepEqual(received, events);
  t.mock.timers.tick(100);
  assert.deepEqual(received, events);
});

for (const kind of ["turn.completed", "turn.cancelled", "turn.failed"] as const) {
  test(`${kind} flushes the last text before canonical reconciliation`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const received = [];
    const batch = createSessionEventBatcher((event) => received.push(event));
    const terminal = { kind, sessionID: "session", turnID: "turn", seq: 3, assistantMessageID: "message", error: "failed" };
    batch.push(delta("最后"));
    batch.push(terminal);
    assert.deepEqual(received, [delta("最后"), terminal]);
    t.mock.timers.tick(100);
    assert.equal(received.length, 2);
  });
}
