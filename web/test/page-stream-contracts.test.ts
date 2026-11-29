import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const studio = await server.ssrLoadModule("/contracts/studio.ts");
const { turnToolEvent } = await server.ssrLoadModule("/contracts/events.ts");

test("the prepared Core contracts retain precise Page ranges and reconnect argument snapshots", () => {
  const ranges = [{ from: 0, to: 2 }, { from: 5, to: 9 }];
  const operation = studio.pageEditOperation.parse({
    operationID: "operation", itemID: "page", state: "active", from: 0, to: 9, ranges,
    contentHash: "a".repeat(64), author: { kind: "user" },
    createdAt: 1, updatedAt: 1, expiresAt: 1000, sequence: 1,
  });
  assert.deepEqual(operation.ranges, ranges, "core.lock.json must include the streaming range contract");
  const argsText = '{"item_id":"page","action":"commit"';
  const event = turnToolEvent.parse({ kind: "turn.tool", sessionID: "s", turnID: "t", callID: "c", name: "builtin_page_edit", phase: "streaming_args", argsText });
  assert.equal(event.argsText, argsText, "the generated event contract must not strip reconnect snapshots");
});

test("legacy Markdown contract exports remain aliases of the canonical Page schemas", () => {
  assert.equal(studio.documentContent, studio.pageContent);
  assert.equal(studio.noteContent, studio.pageContent);
  assert.equal(studio.documentEditOperation, studio.pageEditOperation);
  assert.equal(studio.noteEditState, studio.pageEditState);
});
