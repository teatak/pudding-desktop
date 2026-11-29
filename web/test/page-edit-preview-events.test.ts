import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { useOverlayStore: store } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { sessionEvent } = await server.ssrLoadModule("/contracts/events.ts");
test("reconnect snapshots replace partial tool arguments and preserve subsequent deltas", () => {
  const send = (fields: object) => store.getState().applyEvent(sessionEvent.parse({ kind: "turn.tool", sessionID: "stream", turnID: "turn", callID: "call", name: "builtin_page_edit", phase: "streaming_args", ...fields }));
  const args = () => store.getState().assistants.turn.parts[0].argsText;
  store.getState().clearSession("stream");
  send({argsDelta: '{"item_id":"note"'});
  send({argsText: '{"item_id":"note","replacement":"new'});
  assert.equal(args(), '{"item_id":"note","replacement":"new');
  send({argsDelta: ' text"}'});
  assert.equal(args(), '{"item_id":"note","replacement":"new text"}');
  send({argsText: args()});
  assert.equal(JSON.parse(args()).replacement, "new text");
  store.getState().applyEvent({kind:"turn.cancelled",sessionID:"stream",turnID:"turn",seq:1});
  send({argsText:'late snapshot'});
  assert.equal(JSON.parse(args()).replacement,"new text", "terminal overlays cannot be resurrected");
});

test("begin events expose the caret immediately without keeping lease credentials in the query cache", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  const { receivePageEditOperation } = await server.ssrLoadModule("/src/studio/page/editEvents.ts");
  const client = new QueryClient();
  const op = { operationID:"begin",itemID:"page",state:"active",from:0,to:0,
    contentHash:"a".repeat(64),author:{kind:"user"},createdAt:1,updatedAt:1,expiresAt:100,sequence:1,
    leaseToken:"private",target:"text",ranges:[{from:0,to:0,target:"text"}] };
  assert.equal(receivePageEditOperation(client, op), true);
  const read = () => client.getQueryData<any>(["studio","page","edit-operations"]);
  assert.equal(read().operations[0].state,"active");
  assert.equal(read().operations[0].leaseToken, undefined);
  assert.equal(read().operations[0].target, undefined);
  assert.equal(read().operations[0].ranges[0].target, undefined);
  receivePageEditOperation(client, {...op,state:"cancelled",sequence:2});
  receivePageEditOperation(client, op);
  assert.equal(read().operations[0].state,"cancelled", "old reconnect replies cannot revive a cancelled edit");
  client.clear();
});

test("commit replies publish final anchors with the saved body hash before content refresh", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  const { receivePageEditOperation } = await server.ssrLoadModule("/src/studio/page/editEvents.ts");
  const client = new QueryClient();
  const op = { operationID:"write",itemID:"page",state:"active",from:0,to:0,
    contentHash:"a".repeat(64),author:{kind:"user"},createdAt:1,updatedAt:1,expiresAt:100,sequence:1 };
  receivePageEditOperation(client, op);
  const committed = {...op,state:"committed",to:20,sequence:2,leaseToken:"private",target:"private"};
  const final = {contentHash:"b".repeat(64),operations:[committed]};
  assert.equal(receivePageEditOperation(client, {itemID:"page",editState:final}),true);
  const read = () => client.getQueryData<any>(["studio","page","edit-operations"]);
  assert.equal(read().contentHash,final.contentHash);
  assert.equal(read().operations[0].state,"committed");
  assert.equal(read().operations[0].to,20);
  assert.equal(read().operations[0].leaseToken,undefined);
  assert.equal(read().operations[0].target,undefined);
  receivePageEditOperation(client, {itemID:"page",editState:{...final,operations:[op]}});
  assert.equal(read().operations[0].state,"committed","a stale reconnect snapshot cannot restore the old anchors");
  client.clear();
});
