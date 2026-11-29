import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { refreshLatestTurns, upsertTurnIntoPages, turnPagesReadyToReveal } = await server.ssrLoadModule("/src/components/transcript/useTranscriptTurns.ts");

test("revealing a page boundary waits for leading history and counts retries as one row", () => {
  const turns = [
    { id: "first" }, { id: "retry-1", retryOfTurnID: "first" }, { id: "retry-2", retryOfTurnID: "retry-1" },
    { id: "second" }, { id: "third" }, { id: "fourth" },
  ];
  const recent = { turns, hasMore: true };
  for (const id of ["first", "retry-2", "second", "third"]) assert.equal(turnPagesReadyToReveal([recent], id), false);
  assert.equal(turnPagesReadyToReveal([recent], "fourth"), true);
  assert.equal(turnPagesReadyToReveal([recent], "missing"), false);
  assert.equal(turnPagesReadyToReveal([recent, { turns: [{ id: "older" }], hasMore: true }], "first"), true);
  assert.equal(turnPagesReadyToReveal([{ ...recent, hasMore: false }], "first"), true);
});

test("refreshing an empty conversation preserves the page that receives later canonical turns", async (t) => {
  const client = new QueryClient();
  const key = ["session", "empty-session", "turns", "pages"];
  const empty = { pages: [{ turns: [], hasMore: false }], pageParams: [undefined] };
  client.setQueryData(key, empty);
  t.mock.method(globalThis, "fetch", async () => Response.json({ turns: [], hasMore: false }));
  try {
    await refreshLatestTurns(client, "test-token", "empty-session");
    assert.deepEqual(client.getQueryData(key), empty);
    const notice = { id: "notice", status: "completed", createdAt: "2026-10-09T00:00:00Z", updatedAt: "2026-10-09T00:00:00Z", messages: [] };
    client.setQueryData(key, (previous) => upsertTurnIntoPages(previous, notice));
    const reply = { ...notice, id: "reply", createdAt: "2026-10-09T00:00:01Z" };
    client.setQueryData(key, (previous) => upsertTurnIntoPages(previous, reply));
    // An empty response started before SSE must not erase newer canonical turns.
    await refreshLatestTurns(client, "test-token", "empty-session");
    assert.deepEqual(client.getQueryData(key).pages[0].turns.map(turn => turn.id), ["notice", "reply"]);
  } finally {
    client.clear();
  }
});
