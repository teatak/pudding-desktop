import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useRef } from "react";
import { renderToString } from "react-dom/server";
import { useForm } from "react-hook-form";
import { QueryClient } from "@tanstack/react-query";
import { TestProviders } from "./transcript-providers.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLTextAreaElement", "Element", "Node"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { self: dom.window, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { useOverlayStore: overlays } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { nextPromptForTurn, parseNextPrompt, NEXT_PROMPT_TOOL, TURN_TOPIC_TOOL } = await server.ssrLoadModule("/src/state/nextPrompt.ts");
const { ComposerTextArea } = await server.ssrLoadModule("/src/components/ComposerTextArea.tsx");
const { TurnParts, partsFromMessages, partsFromOverlay } = await server.ssrLoadModule("/src/components/transcript/TurnParts.tsx");
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());

const tip = "帮我补上表单校验";
const answer = { type: "text", text: "登录页面已完成。" };
const call = { type: "tool_use", id: "tip-call", name: NEXT_PROMPT_TOOL, args: { text: tip } };
const result = { type: "tool_result", id: "tip-call", name: NEXT_PROMPT_TOOL, ok: true, content: JSON.stringify({ text: tip }) };
function turn(id = "one", parts = [answer, call, result], status = "completed") {
  return { id, sessionID: "a", clientMessageID: id, status, createdAt: "2026-10-14T00:00:00Z", updatedAt: "2026-10-14T00:00:01Z",
    messages: [{ id: "output", sessionID: "a", turnID: id, role: "assistant", parts, createdAt: "2026-10-14T00:00:00Z" }] };
}
function event(fields: Record<string, unknown>) { overlays.getState().applyEvent({ sessionID: "a", turnID: "one", ...fields }); }
function start() {
  overlays.getState().clearSession("a");
  event({ kind: "turn.started", seq: 1, clientMessageID: "one", userMessageID: "user" });
}
function streamTip() {
  event({ kind: "turn.delta", part: "text", delta: answer.text });
  event({ kind: "turn.tool", callID: "tip-call", name: NEXT_PROMPT_TOOL, phase: "ok", ok: true, content: result.content });
}

test("suggestion is published only after successful completion and restored from canonical history", () => {
  start(); streamTip();
  assert.equal(overlays.getState().nextPrompts.a?.text, undefined);
  event({ kind: "turn.completed", seq: 2, assistantMessageID: "output" });
  assert.equal(overlays.getState().nextPrompts.a.text, tip);
  overlays.getState().reconcileTurns("a", [turn("one", [answer], "running")], false);
  assert.equal(overlays.getState().nextPrompts.a.text, tip, "stale running snapshot cannot erase a completed suggestion");
  overlays.getState().markAssistantRevealed("one");
  assert.equal(overlays.getState().nextPrompts.a.text, tip, "overlay cleanup must not remove the tip");
  overlays.getState().clearSession("a");
  overlays.getState().reconcileTurns("a", [turn()], false);
  assert.equal(overlays.getState().nextPrompts.a.text, tip);
});

test("new input clears suggestions and stale snapshots cannot resurrect them", () => {
  start(); streamTip(); event({ kind: "turn.completed", seq: 2 });
  overlays.getState().startSubmittingTurn("a", "two");
  overlays.getState().reconcileTurns("a", [turn()], false);
  assert.equal(overlays.getState().nextPrompts.a?.text, undefined);
  event({ kind: "turn.started", seq: 3, turnID: "two", clientMessageID: "two", userMessageID: "user2" });
  event({ kind: "turn.delta", turnID: "two", part: "text", delta: "没有建议也正常完成。" });
  event({ kind: "turn.completed", seq: 4, turnID: "two" });
  overlays.getState().reconcileTurns("a", [turn()], false);
  assert.equal(overlays.getState().nextPrompts.a?.text, undefined);
  overlays.getState().reconcileTurns("a", [turn(), turn("two", [answer])], false);
  assert.equal(overlays.getState().nextPrompts.a?.text, undefined);
  overlays.getState().reconcileTurns("b", [{ ...turn(), sessionID: "b" }], false);
  assert.equal(overlays.getState().nextPrompts.b.text, tip);
  assert.equal(overlays.getState().nextPrompts.a?.text, undefined);
});

for (const status of ["failed", "cancelled"]) test(`${status} turns never expose a suggestion`, () => {
  start(); streamTip(); event({ kind: `turn.${status}`, seq: 2, error: "fixture" });
  assert.equal(overlays.getState().nextPrompts.a?.text, undefined);
  assert.equal(nextPromptForTurn(turn("one", [answer, call, result], status)).text, undefined);
});

test("missing, invalid, or nonterminal suggestions are ignored", () => {
  for (const parts of [[answer], [answer, call, { ...result, ok: false }], [answer, call, result, answer],
    [answer, call, result, { type: "tool_use", name: "builtin_time_get_current" }]]) {
    assert.equal(nextPromptForTurn(turn("one", parts)).text, undefined);
  }
  for (const content of [undefined, "{", "null", '{"text":2}', '{"text":" "}', JSON.stringify({ text: "中".repeat(201) })]) {
    assert.equal(parseNextPrompt(content), undefined);
  }
});

test("new canonical history can replace an already reconciled suggestion without SSE", () => {
  overlays.getState().clearSession("a");
  overlays.getState().reconcileTurns("a", [turn()], false);
  overlays.getState().reconcileTurns("a", [turn("two", [answer])], false);
  assert.equal(overlays.getState().nextPrompts.a.text, undefined);
});

test("suggestion calls and their results do not appear in the transcript", () => {
  const client = new QueryClient();
  const html = renderToString(createElement(TestProviders, { client }, createElement(TurnParts, {
    parts: partsFromMessages(turn().messages), token: "", disclosureRootKey: "one", showReasoningContent: false, showRawToolInfo: true,
  })));
  client.clear();
  assert.ok(html.includes(answer.text));
  assert.ok(!html.includes(NEXT_PROMPT_TOOL));
  assert.ok(!html.includes(tip));
});

test("topic markers and suggestions can end together without showing either tool", () => {
  const title = "TOPIC_MARKER_ONLY";
  const topicCall = { type: "tool_use", id: "topic-call", name: TURN_TOPIC_TOOL, args: { title } };
  const topicResult = { type: "tool_result", id: "topic-call", name: TURN_TOPIC_TOOL, ok: true, content: JSON.stringify({ title }) };
  for (const results of [[topicResult, result], [result, topicResult]]) {
    const parts = [answer, topicCall, call, ...results];
    assert.equal(nextPromptForTurn(turn("one", parts)).text, tip);
    start();
    event({ kind: "turn.delta", part: "text", delta: answer.text });
    for (const item of results) event({ kind: "turn.tool", callID: item.id, name: item.name, phase: "ok", ok: true, content: item.content });
    event({ kind: "turn.completed", seq: 2 });
    assert.equal(overlays.getState().nextPrompts.a.text, tip, "topic results cannot suppress the streamed suggestion");
    for (const view of [partsFromMessages(turn("one", parts).messages), partsFromOverlay(overlays.getState().assistants.one, answer.text)]) {
      const client = new QueryClient();
      const html = renderToString(createElement(TestProviders, { client }, createElement(TurnParts, {
        parts: view, token: "", disclosureRootKey: "topic", displaySettings: { showRawToolInfo: true },
      })));
      client.clear();
      assert.ok(html.includes(answer.text));
      assert.ok(!html.includes(title));
      assert.ok(!html.includes(TURN_TOPIC_TOOL));
      assert.ok(!html.includes(NEXT_PROMPT_TOOL));
    }
  }
});

test("plan updates show progress in history and result-only streams without exposing raw steps", () => {
  const name = "builtin_plan_update";
  const plan = [{ step: "LEGACY_PLAN_ONLY", status: "in_progress" }, { step: "later", status: "pending" }];
  const parts = [answer,
    { type: "tool_use", id: "old-plan", name, args: { plan } },
    { type: "tool_result", id: "old-plan", name, ok: true, content: JSON.stringify({ plan, currentStep: 1, totalSteps: 2 }) },
  ];
  start();
  event({ kind: "turn.delta", part: "text", delta: answer.text });
  event({ kind: "turn.tool", callID: "old-plan", name, phase: "ok", ok: true, content: parts[2].content });
  const before = structuredClone(parts);
  for (const view of [partsFromMessages(turn("one", parts).messages), partsFromOverlay(overlays.getState().assistants.one, answer.text)]) {
    const client = new QueryClient();
    const html = renderToString(createElement(TestProviders, { client }, createElement(TurnParts, {
      parts: view, token: "", disclosureRootKey: "plan", displaySettings: { showRawToolInfo: true },
    })));
    client.clear();
    assert.ok(html.includes(answer.text));
    assert.ok(html.includes(translate("transcript.toolAgentSteps")));
    assert.ok(html.includes(translate("transcript.toolAgentStepsProgress", { done: 0, total: 2 })));
    assert.ok(!html.includes(name));
    assert.ok(!html.includes("LEGACY_PLAN_ONLY"));
  }
  assert.deepEqual(parts, before, "rendering preserves original history");
  assert.equal(Object.hasOwn(overlays.getState(), "activeTurnPlans"), false);
});

async function composer(initialText = "", extra: Record<string, unknown> = {}) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  let form: ReturnType<typeof useForm>;
  let draft = initialText;
  let submissions = 0;
  const noop = () => {};
  function View() {
    form = useForm({ defaultValues: { text: initialText } });
    const textAreaRef = useRef<HTMLTextAreaElement>(null);
    return createElement(ComposerTextArea, {
      control: form.control, textField: form.register("text"), textAreaRef, mentionReferences: [], slashCommands: [],
      placeholder: "默认提示", nextPrompt: tip, sessionID: "a", hasAttachments: false, hasLocalFolders: false,
      hasProjectReferences: false, hasPendingAttachments: false, hasFailedAttachments: false, uploadedAttachmentsCount: 0,
      formSetValue: form.setValue, setSessionDraftText: (_id: string, text: string) => { draft = text; },
      onCanSendChange: noop, onHasContentChange: noop, onMentionMenuOpenChange: noop, onSlashMenuOpenChange: noop,
      onDraftSlashCommandChange: noop, onAction: noop, onSlashCommandSelect: noop, onGuideQueueHead: noop, onEnter: () => { submissions++; },
      onPaste: noop, onClearError: noop, ...extra,
    });
  }
  await act(async () => root.render(createElement(View)));
  const textarea = container.querySelector("textarea")!;
  await act(async () => textarea.focus());
  return {
    textarea, draft: () => draft, value: () => form!.getValues("text"), submissions: () => submissions,
    key: async (key: string, options: KeyboardEventInit = {}) => {
      const event = new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
      await act(async () => { textarea.dispatchEvent(event); });
      return event;
    },
    cleanup: async () => { await act(async () => root.unmount()); container.remove(); },
  };
}

test("Tab fills the empty composer and saved draft, without submitting", async () => {
  const ui = await composer();
  try {
    assert.equal(ui.textarea.placeholder, tip);
    assert.equal((await ui.key("Tab")).defaultPrevented, true);
    assert.equal(ui.textarea.value, tip);
    assert.equal(ui.value(), tip);
    assert.equal(ui.draft(), tip);
    assert.equal(ui.textarea.selectionStart, tip.length);
    assert.equal(ui.submissions(), 0);
  } finally { await ui.cleanup(); }
});

for (const options of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) {
  test(`Tab preserves modifiers and IME: ${JSON.stringify(options)}`, async () => {
    const ui = await composer();
    try {
      assert.equal((await ui.key("Tab", options)).defaultPrevented, false);
      assert.equal(ui.value(), "");
    } finally { await ui.cleanup(); }
  });
}

for (const [text, extra] of [["已有草稿", {}], [" ", {}], ["", { hasAttachments: true }], ["", { nextPrompt: undefined }]] as const) {
  test(`Tab does not replace a draft or a default placeholder: ${JSON.stringify([text, extra])}`, async () => {
    const ui = await composer(text, extra);
    try {
      assert.equal(ui.textarea.placeholder, "默认提示");
      assert.equal((await ui.key("Tab")).defaultPrevented, false);
      assert.equal(ui.value(), text);
    } finally { await ui.cleanup(); }
  });
}
