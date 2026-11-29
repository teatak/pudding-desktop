import assert from "node:assert/strict";
import test from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { inputFlowNeedsReply, inputFlowConversationID } = await server.ssrLoadModule("/src/lib/inputFlowAttention.ts");
const { sessionGroupActivity } = await server.ssrLoadModule("/src/components/session-rail/activity.ts");
const { showInputFlow, dismissInputFlow, useInputFlowStore } = await server.ssrLoadModule("/src/state/inputFlowStore.ts");

test("reply attention follows backend status, including asynchronous questions and ended model waits", () => {
  for (const status of ["waiting", "awaiting_user", "timeout"]) assert.equal(inputFlowNeedsReply(status), true);
  for (const status of [undefined, "answered", "dismissed", "failed", "cancelled"]) assert.equal(inputFlowNeedsReply(status), false);
});

test("panel collapse retains attention identities; explicit acknowledgement is scoped to the exact question", () => {
  useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });
  const first = showInputFlow({ id: "turn:question", sessionID: "first", args: {}, title: "First" });
  const second = showInputFlow({ id: "turn:question", sessionID: "second", args: {}, title: "Second" });
  dismissInputFlow(first);
  assert.deepEqual(useInputFlowStore.getState().attentionRequests, [{ id: first.id, sessionID: first.sessionID }, { id: second.id, sessionID: second.sessionID }]);
  useInputFlowStore.getState().acknowledgeAttention(second);
  assert.deepEqual(useInputFlowStore.getState().attentionRequests, [{ id: first.id, sessionID: first.sessionID }]);
  showInputFlow(first);
  assert.equal(useInputFlowStore.getState().attentionRequests.length, 1, "reopening does not duplicate a subscription");
});

test("questions belong to their canonical root conversation, including child requests", () => {
  const sessions = [{ id: "parent" }, { id: "other" }];
  const children = new Map([["parent", [{ session: { id: "child" } }]]]);
  assert.equal(inputFlowConversationID({ sessionID: "parent", id: "q" }, sessions, children), "parent");
  assert.equal(inputFlowConversationID({ sessionID: "child", id: "q" }, sessions, children), "parent");
  assert.equal(inputFlowConversationID({ sessionID: "unknown", id: "q" }, sessions, children), undefined);
});

test("collapsed groups prioritize waiting for reply over running and completed sessions", () => {
  const sessions = [{ id: "question", running: false }, { id: "running", running: true }, { id: "completed", running: false }];
  const completed = { completed: true }, attention = new Set(["question"]);
  assert.equal(sessionGroupActivity(sessions, {}, {}, completed, attention), "waiting");
  assert.equal(sessionGroupActivity(sessions, {}, {}, completed, new Set()), "running");
  assert.equal(sessionGroupActivity([sessions[0], sessions[2]], {}, {}, completed, new Set()), "completed");
  assert.equal(sessionGroupActivity([sessions[0]], {}, {}, {}, new Set()), undefined);
});
