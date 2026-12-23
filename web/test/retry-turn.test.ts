import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient } from "@tanstack/react-query";
import { TestProviders } from "./transcript-providers.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { useTranscriptViewModel } = await server.ssrLoadModule("/src/components/transcript/useTranscriptViewModel.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { upsertTurnIntoPages } = await server.ssrLoadModule("/src/components/transcript/useTranscriptTurns.ts");
const { sessionEvent } = await server.ssrLoadModule("/contracts/events.ts");
const { TranscriptTurn } = await server.ssrLoadModule("/src/components/transcript/TranscriptTurn.tsx");
const { TurnErrorRow } = await server.ssrLoadModule("/src/components/transcript/TurnErrorRow.tsx");
const { TooltipProvider } = await server.ssrLoadModule("/src/components/ui/tooltip.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("zh-CN");
const sessionID = "retry-test";
const time = "2026-09-20T00:00:00Z";

const user = { id: "user", sessionID, turnID: "root", clientMessageID: "input", role: "user", parts: [{ type: "text", text: "original request" }], createdAt: time };
const root = { id: "root", sessionID, clientMessageID: "input", status: "failed", error: "503", createdAt: time, updatedAt: time, messages: [user] };
const attempt = { ...root, id: "retry", retryOfTurnID: "root", clientMessageID: "retry-input", messages: [], createdAt: "2026-09-20T00:01:00Z" };
function apply(data) { useOverlayStore.getState().applyEvent(sessionEvent.parse({ sessionID, ...data })); }
function view(turns, pendingUsers = []) {
  let result;
  function Probe() {
    const state = useOverlayStore.getState();
    result = useTranscriptViewModel({ sessionID, sessionRunning: true, turns, assistantOverlays: Object.values(state.assistants), pendingUsers, turnPhase: state.turnPhases[sessionID] });
    return null;
  }
  renderToString(React.createElement(Probe));
  return result.turnVMs;
}

function turnHTML(turn) {
  return renderToString(React.createElement(TestProviders, { client: new QueryClient() },
    React.createElement(TooltipProvider, null, React.createElement(TranscriptTurn, { turn, sessionID, token: "" }))));
}

test("retry actions share one row while the latest error stays outside history after the partial answer", () => {
  useOverlayStore.getState().clearSession(sessionID);
  const partial = { ...user, id: "partial", role: "assistant", turnID: "retry", parts: [{ type: "text", text: "保留本轮已输出的正文" }] };
  for (const turns of [[root], [root, { ...attempt, error: "status 429 private error detail", messages: [partial] }]]) {
    const html = turnHTML(view(turns)[0]);
    assert.equal((html.match(/data-turn-actions=/g) || []).length, 1);
    assert.equal((html.match(/data-turn-header=/g) || []).length, 1, "duration keeps its own title row");
    assert.ok(!html.includes("data-turn-details="));
    assert.ok(!html.includes("data-retry-history="));
    assert.ok(!html.includes('role="alert"'), "all errors start folded");
    assert.ok(!html.includes("private error detail"));
    assert.equal((html.match(/data-current-turn-error=/g) || []).length, 1, "latest error stays visible with history closed");
    assert.equal((html.match(/data-turn-error-row=/g) || []).length, 1, "history does not duplicate the latest error");
    assert.ok(html.includes("请求失败"));
    assert.ok(html.includes("original request"));
    assert.ok(html.includes(`aria-label="${translate("transcript.retryTurn")}"`));
    if (turns.length > 1) {
      assert.ok(html.includes('data-retry-disclosure='));
      assert.equal((html.match(/<details/g) || []).length, 2, "history uses the shared disclosure like the latest error");
      assert.ok(!/<details[^>]*\bopen=/.test(html));
      assert.ok(html.includes("已重试 1 次"));
      assert.ok(html.includes("保留本轮已输出的正文"));
      assert.ok(html.indexOf("保留本轮已输出的正文") < html.indexOf("data-current-turn-error="));
    } else {
      assert.ok(html.includes("请求失败"));
      assert.equal((html.match(/<details/g) || []).length, 1, "the first failure needs only its error disclosure");
      assert.ok(!html.includes('data-retry-disclosure'));
    }
  }
});

test("retry keeps a failed attempt's saved reasoning and tools visible", () => {
  useOverlayStore.getState().clearSession(sessionID);
  const thought = { ...user, id: "saved-thought", role: "assistant", parts: [{ type: "thought", text: "分析旧轮次" }] };
  const tool = { ...user, id: "saved-tool", role: "assistant", parts: [{ type: "tool_use", id: "call-1", name: "builtin_file_patch", args: { scope: "widget" } }] };
  const result = { ...user, id: "saved-result", role: "tool", parts: [{ type: "tool_result", id: "call-1", name: "builtin_file_patch", ok: true, content: "saved" }] };
  const text = { ...user, id: "saved-text", role: "assistant", parts: [{ type: "text", text: "旧轮次的部分结果" }] };
  const original = { ...root, error: "openai: stream ended without [DONE]", messages: [user, thought, tool, result, text] };
  const latest = { ...attempt, status: "completed", error: undefined, messages: [{ ...text, id: "latest-text", turnID: "retry", parts: [{ type: "text", text: "重拾后的结果" }] }] };
  const grouped = view([original, latest])[0];
  assert.deepEqual(grouped.previousAttempts[0].assistant.messages.map((message) => message.id),
    ["saved-thought", "saved-tool", "saved-result", "saved-text"]);
  const html = turnHTML(grouped);
  assert.match(html, /data-retry-history/);
  assert.match(html, /修改文件/);
  assert.match(html, /旧轮次的部分结果/);
  assert.match(html, /重拾后的结果/);
  assert.match(html, /请求失败/);
  assert.equal((html.match(/data-transcript-attempt-id=/g) || []).length, 2);
});

test("an error row starts with its icon, then failure and duration, hiding raw details until expanded", () => {
  const error = 'openai: status 429: {"error":"rate limited"}\nretry shortly';
  const html = renderToString(React.createElement(TurnErrorRow, { turn: {
    key: "attempt", turnID: "attempt", kind: "canonical",
    header: { status: "failed", startedAt: time, endedAt: "2026-09-20T00:00:02Z" },
    assistant: { kind: "canonical", messages: [], error },
  } }));
  assert.match(html, /data-turn-error-row/);
  assert.match(html, /请求失败 \(429\)/);
  assert.match(html, /2秒/);
  assert.ok(!html.includes("rate limited"));
  assert.ok(!html.includes("retry shortly"));
  assert.ok(!/<pre|data-turn-header|data-retry-disclosure/.test(html));
  assert.equal((html.match(/<details/g) || []).length, 1, "one disclosure for this error, without an intermediate details wrapper");
  assert.ok(html.indexOf("lucide-circle-alert") < html.indexOf("请求失败"));
  assert.ok(html.indexOf("请求失败") < html.indexOf("2秒"));
  assert.ok(html.indexOf("2秒") < html.indexOf("lucide-chevron-right"));
});

test("retry uses one stable row from SSE through canonical reconciliation and reload", () => {
  useOverlayStore.getState().clearSession(sessionID);
  const original = view([root])[0];
  assert.equal(original.canRetry, true);
  apply({ kind: "turn.started", seq: 3, turnID: "retry", retryOfTurnID: "root", clientMessageID: "retry-input" });
  const live = view([root]);
  assert.equal(live.length, 1);
  assert.equal(live[0].key, original.key);
  assert.deepEqual(live[0].user, original.user);
  assert.equal(live[0].previousAttempts.length, 1);
  assert.equal(live[0].previousAttempts[0].user, undefined);
  assert.equal(live[0].canRetry, undefined);
  assert.equal(useOverlayStore.getState().pendingUsers[sessionID]?.length || 0, 0);
  apply({ kind: "turn.failed", seq: 4, turnID: "retry", error: "503" });
  const failed = view([root, attempt])[0];
  assert.equal(failed.canRetry, true);
  assert.equal(failed.key, original.key);
  useOverlayStore.getState().clearSession(sessionID);
  const restored = view([root, attempt])[0];
  assert.equal(restored.key, original.key);
  assert.deepEqual(restored.user, original.user);
  assert.equal(restored.previousAttempts.length, 1);
  assert.equal(restored.turnID, "retry");
  assert.equal(restored.canRetry, true);
});

test("only the newest failed attempt of an idle session offers retry", () => {
  useOverlayStore.getState().clearSession(sessionID);
  for (const status of ["running", "completed", "cancelled"]) {
    const items = view([root, { ...attempt, status }]);
    assert.equal(items.length, 1);
    assert.equal(Boolean(items[0].canRetry), false);
    assert.equal(items[0].previousAttempts[0].canRetry, false);
  }
  const newer = { ...attempt, id: "new", retryOfTurnID: undefined, status: "completed" };
  assert.ok(view([root, newer]).every(item => !item.canRetry));
  assert.ok(view([root], [{ sessionID, clientMessageID: "queued", text: "later", status: "queued", createdAt: time }]).every(item => !item.canRetry));
});

test("questions answered during a retry stay inside the same row, including after reload", () => {
  useOverlayStore.getState().clearSession(sessionID);
  apply({ kind: "turn.started", seq: 3, turnID: "retry", retryOfTurnID: "root", clientMessageID: "retry-input" });
  apply({ kind: "turn.delta", turnID: "retry", part: "text", delta: "before question" });
  apply({ kind: "input.steered", seq: 4, turnID: "retry", clientMessageID: "answer", userMessageID: "answer-message", text: "yes" });
  const live = view([root], useOverlayStore.getState().pendingUsers[sessionID]);
  assert.equal(live.length, 1, "steering must retain the retry parent before refetch");
  assert.equal(live[0].previousAttempts.length, 1);
  useOverlayStore.getState().clearSession(sessionID);
  const before = { ...user, id: "before", turnID: "retry", role: "assistant", clientMessageID: undefined, parts: [{ type: "text", text: "before question" }] };
  const answer = { ...user, id: "answer-message", turnID: "retry", clientMessageID: "answer", parts: [{ type: "text", text: "yes" }] };
  const after = { ...before, id: "after", parts: [{ type: "text", text: "after answer" }] };
  const restored = view([root, { ...attempt, status: "completed", error: undefined, messages: [before, answer, after] }])[0];
  assert.equal(restored.user.text, "original request");
  assert.equal(restored.sequence.length, 3);
  assert.equal(restored.sequence[0].assistant.messages[0].id, "before");
  assert.equal(restored.sequence[1].user.text, "yes");
  assert.equal(restored.sequence[2].assistant.messages[0].id, "after");
});

test("a late event from the previous attempt cannot replace a running retry", () => {
  useOverlayStore.getState().clearSession(sessionID);
  apply({ kind: "turn.started", seq: 1, turnID: "root", clientMessageID: "input" });
  apply({ kind: "turn.failed", seq: 2, turnID: "root", error: "503" });
  apply({ kind: "turn.started", seq: 3, turnID: "retry", retryOfTurnID: "root", clientMessageID: "retry-input" });
  for (const event of [
    { kind: "turn.failed", seq: 2, turnID: "root", error: "503" },
    { kind: "turn.started", seq: 1, turnID: "root", clientMessageID: "input" },
    { kind: "turn.delta", turnID: "root", part: "text", delta: "late" },
  ]) {
    const before = useOverlayStore.getState();
    apply(event);
    const after = useOverlayStore.getState();
    assert.equal(after.runningTurns[sessionID], "retry");
    assert.equal(after.turnPhases[sessionID], before.turnPhases[sessionID]);
    assert.equal(after.assistants, before.assistants);
  }
});

test("upserting more than one page of retries keeps the original message", () => {
  let pages = { pages: [{ turns: [], hasMore: false }], pageParams: [undefined] };
  for (let i = 0; i < 25; i++) {
    pages = upsertTurnIntoPages(pages, { ...root, id: `turn-${i}`, retryOfTurnID: i ? `turn-${i - 1}` : undefined, createdAt: new Date(Date.parse(time) + i * 1000).toISOString() });
  }
  assert.equal(pages.pages[0].turns.length, 25);
  assert.equal(pages.pages[0].turns[0].id, "turn-0");
});

test("interrupted tool turns keep partial content and offer the existing retry action", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    setLocale(locale);
    useOverlayStore.getState().clearSession(sessionID);
    const messages = [{ id: "saved", sessionID, turnID: "limited", role: "assistant", parts: [{ type: "text", text: "saved partial content" }], createdAt: time }];
    for (const [code, key] of [["output_limit_exceeded", "transcript.errorOutputLimit"], ["repeated_tool_failure", "transcript.errorRepeatedToolFailure"]]) {
      const html = turnHTML(view([{ ...root, id: "limited", error: `${code}: incomplete`, messages }])[0]);
      assert.ok(html.includes(translate(key)));
      assert.ok(html.includes("saved partial content"));
      assert.ok(html.includes(`aria-label="${translate("transcript.retryTurn")}"`));
    }
  }
  setLocale("zh-CN");
});
