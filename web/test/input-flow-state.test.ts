import assert from "node:assert/strict";
import test from "node:test";
import {dismissInputFlow, inputFlowRequestKey, selectConversationInputFlow, showInputFlow, useInputFlowStore} from "../src/state/inputFlowStore.ts";

test("copied question identities never dismiss another session's panel", () => {
  useInputFlowStore.setState({requests: [], attentionRequests: [], drafts: {}});
  const question = {id: "copied-turn:question", title: "test", args: {}};
  const first = showInputFlow({...question, sessionID: "first"});
  const second = showInputFlow({...question, sessionID: "second"});
  useInputFlowStore.getState().setDraft(first, "textValue", "first draft");
  useInputFlowStore.getState().setDraft(second, "textValue", "second draft");
  assert.equal(useInputFlowStore.getState().drafts[inputFlowRequestKey(first)]?.textValue, "first draft");
  useInputFlowStore.getState().clearDraft(second);
  assert.equal(useInputFlowStore.getState().drafts[inputFlowRequestKey(first)]?.textValue, "first draft");
  dismissInputFlow(second);
  assert.deepEqual(useInputFlowStore.getState().requests, [first]);
});

test("main conversation presents unopened child questions without changing answer ownership", () => {
  useInputFlowStore.setState({requests: [], attentionRequests: [], drafts: {}});
  const question = {id: "turn:question", title: "Choose a plan", args: {}};
  const unrelated = showInputFlow({...question, sessionID: "unrelated"});
  const first = showInputFlow({...question, sessionID: "child-a"});
  const second = showInputFlow({...question, sessionID: "child-b"});
  const select = () => selectConversationInputFlow(useInputFlowStore.getState().requests, "main", ["child-a", "child-b"]);
  assert.equal(select(), first);
  assert.equal(select()?.sessionID, "child-a", "answer must still target the child");
  useInputFlowStore.getState().setDraft(second, "textValue", "second answer");
  dismissInputFlow(first);
  assert.equal(select(), second);
  assert.equal(useInputFlowStore.getState().drafts[inputFlowRequestKey(second)]?.textValue, "second answer");
  dismissInputFlow(second);
  assert.equal(select(), undefined);
  assert.deepEqual(useInputFlowStore.getState().requests, [unrelated]);
});
