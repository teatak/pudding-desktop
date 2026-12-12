import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { refreshLatestTurns, upsertTurnIntoPages, turnPagesReadyToReveal } = await server.ssrLoadModule("/src/components/transcript/useTranscriptTurns.ts");
const { getTurn, listTurns } = await server.ssrLoadModule("/src/api/client.ts");

test("history and live turn reads restore compact tool output without overwriting explicit text", async (t) => {
  const sessionID = "tools", turnID = "result", createdAt = "2026-12-01T05:00:00Z";
  const result = {
    id: "tool", sessionID, turnID, role: "tool", kind: "tool_result", createdAt, turnIndex: 0,
    parts: [{ type: "tool_result", id: "call", name: "read", content: "line 1\nline 2", ok: true }],
  };
  const messages = [result, { ...result, id: "other", turnIndex: 1, text: "summary" }];
  const turn = { id: turnID, sessionID, clientMessageID: "input", status: "completed", createdAt, updatedAt: createdAt, messages };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new Headers(init?.headers).get("Accept"), "application/json; format=compact-turns");
    return Response.json(String(url).endsWith("/turns/result") ? turn : { turns: [turn], hasMore: true });
  });
  const expected = [{ ...result, text: result.parts[0].content }, messages[1]];
  const page = await listTurns("test", sessionID, { limit: 5 });
  assert.deepEqual(page.turns[0].messages, expected);
  assert.deepEqual((await getTurn("test", sessionID, turnID)).messages, expected);
});

test("Puddy's history loads the assigned-work receipt and the reply together", async (t) => {
  const sessionID = "puddy";
  const turnID = "wake";
  const createdAt = "2026-12-01T05:00:00Z";
  const messages = [
    { id: "receipt", role: "system", kind: "assistant_task_result", text: "Work completed" },
    { id: "reply", role: "assistant", kind: "text", text: "The answer is 667" },
  ].map((message, turnIndex) => ({
    ...message, sessionID, turnID, turnIndex, createdAt, parts: [{ type: "text", text: message.text }],
  }));
  const turn = { id: turnID, sessionID, clientMessageID: "assigned-work", status: "completed", createdAt, updatedAt: createdAt, messages };
  t.mock.method(globalThis, "fetch", async () => Response.json({ turns: [turn], hasMore: false }));

  const page = await listTurns("test", sessionID, { limit: 20 });
  assert.deepEqual(page.turns[0].messages, messages);
});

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
