import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", {url: "http://localhost", pretendToBeVisual: true});
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, {configurable: true, value: dom.window[name]});
}
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { isSubagentContextReset, resetHistoryBoundary, useSubagentResetHistory } = await server.ssrLoadModule("/src/components/transcript/subagentReset.ts");
const { useTranscriptViewModel } = await server.ssrLoadModule("/src/components/transcript/useTranscriptViewModel.ts");
const { TranscriptTurn } = await server.ssrLoadModule("/src/components/transcript/TranscriptTurn.tsx");
const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");
const { message: messageSchema } = await server.ssrLoadModule("/contracts/api.ts");
after(async () => {await server.close(); dom.window.close();});
const at = "2026-10-15T00:00:00Z";
function checkpoint(id = "reset") {
  return {id: id+"-message", sessionID: "child", turnID: id, role: "summary", kind: "summary", text: "", parts: [], turnIndex: 1, createdAt: at,
    metadata: {subagent_reset: {version: 1, parent_session_id: "parent", parent_turn_id: "request", call_id: id, expected_turn_id: "old", request_hash: "hash"}}};
}
function turn(id: string, messages = []) {
  return {id, sessionID: "child", clientMessageID: id, status: "completed", createdAt: at, updatedAt: at, messages};
}
function vm(turns) {
  let result;
  function Probe() {
    result = useTranscriptViewModel({sessionID: "child", sessionRunning: false, turns, assistantOverlays: [], pendingUsers: []});
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return result.turnVMs;
}
const old = () => turn("old", [{id: "old-message", sessionID: "child", turnID: "old", role: "user", kind: "text", text: "PRE_RESET_HISTORY", parts: [{type: "text", text: "PRE_RESET_HISTORY"}], turnIndex: 1, createdAt: at}]);

test("only the canonical versioned reset marker establishes a history boundary", () => {
  const valid = messageSchema.parse(checkpoint());
  assert.equal(isSubagentContextReset(valid), true);
  for (const invalid of [{...valid, role: "user"}, {...valid, role: "tool"}, {...valid, kind: "text"}, {...valid, metadata: {compact: {}}}, {...valid, metadata: {subagent_reset: {version: 1}}}, {...valid, metadata: {...valid.metadata, subagent_reset: {...valid.metadata.subagent_reset, version: 2}}}]) {
    assert.equal(isSubagentContextReset(invalid), false);
  }
});

test("reset is a distinct marker, not an assistant response, failed task or compaction", () => {
  const canonical = [old(), turn("reset", [checkpoint()]), turn("fresh")];
  const original = JSON.stringify(canonical);
  const items = vm(canonical);
  assert.equal(items.length, 3);
  assert.deepEqual(items[1].contextReset, {messageID: "reset-message"});
  assert.equal(items[1].header, undefined);
  assert.equal(items[1].assistant, undefined);
  assert.equal(items[1].compact, undefined);
  assert.equal(JSON.stringify(canonical), original);
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    setLocale(locale);
    const html = renderToStaticMarkup(createElement(TranscriptTurn, {sessionID: "child", token: "", turn: items[1], resetHistory: {turnID: "reset", expanded: false, navigatingHistory: false, toggle() {}}}));
    assert.match(html, /data-subagent-context-reset="reset-message"/);
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /PRE_RESET_HISTORY|data-turn-actions|collaboration\./);
  }
});

test("new reset collapses previous contexts; explicit search/reveal opens their canonical history", async () => {
  setLocale("en");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let current;
  function View({turns, sessionID = "child", revealTurnID = undefined}) {
    current = useSubagentResetHistory(turns, sessionID, revealTurnID);
    return createElement("div", {}, current.visibleTurns.map(item => item.contextReset
      ? createElement(TranscriptTurn, {key: item.key, sessionID, token: "", turn: item, resetHistory: current.resetHistory})
      : createElement("p", {key: item.key, "data-history-row": item.turnID}, item.user?.text || item.turnID)));
  }
  const canonical = [old(), turn("reset", [checkpoint()]), turn("fresh")];
  const items = vm(canonical);
  const render = async (turns = items, fields = {}) => {await act(async () => root.render(createElement(View, {turns, ...fields})));};
  try {
    await render();
    assert.equal(current.canLoadHistory, false);
    assert.doesNotMatch(container.textContent, /PRE_RESET_HISTORY/);
    await act(async () => container.querySelector("button").click());
    assert.equal(current.canLoadHistory, true);
    assert.match(container.textContent, /PRE_RESET_HISTORY/);
    assert.equal(container.querySelector("button").getAttribute("aria-expanded"), "true", "memoized marker updates its control");
    await act(async () => container.querySelector("button").click());
    assert.doesNotMatch(container.textContent, /PRE_RESET_HISTORY/);
    await render(items, {revealTurnID: "old"});
    assert.match(container.textContent, /PRE_RESET_HISTORY/);
    assert.equal(container.querySelector("button").disabled, true, "explicit navigation owns the old target");
    await render(items);
    assert.equal(container.querySelector("button").disabled, false);
    assert.match(container.textContent, /PRE_RESET_HISTORY/, "consuming reveal retains the selected history");
    const newer = vm([...canonical, turn("reset2", [checkpoint("reset2")]), turn("fresh2")]);
    await render(newer);
    assert.equal(current.canLoadHistory, false);
    assert.equal(container.querySelectorAll("[data-subagent-context-reset]").length, 1);
    assert.doesNotMatch(container.textContent, /PRE_RESET_HISTORY/);
    await act(async () => container.querySelector("button").click());
    await render(newer, {sessionID: "another-child"});
    assert.equal(current.canLoadHistory, false, "expansion cannot leak across sessions");
    await render(vm([old(), turn("normal")]));
    assert.equal(current.canLoadHistory, true, "ordinary conversations keep existing history paging");
    assert.equal(current.resetHistory, undefined);
  } finally {await act(async () => root.unmount()); container.remove();}
});

test("history reveal resolves retry attempts behind the reset and paging cannot change the latest boundary", () => {
  const items = vm([old(), turn("reset", [checkpoint()]), turn("fresh")]);
  items[0] = {...items[0], previousAttempts: [{...items[0], turnID: "retry-old"}]};
  assert.equal(resetHistoryBoundary(items, "retry-old").revealingHistory, true);
  assert.equal(resetHistoryBoundary(items, "fresh").revealingHistory, false);
  assert.equal(resetHistoryBoundary([{...items[0], key: "older", turnID: "older"}, ...items]).turnID, "reset");
});
