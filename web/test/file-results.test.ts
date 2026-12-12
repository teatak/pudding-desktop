import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isMissingPathResult } from "../src/lib/fileResult.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
after(() => dom.window.close());
const server = await createTestViteServer();
const { CodeToolDetails } = await server.ssrLoadModule("/src/components/transcript/CodeToolDetails.tsx");
const { TurnParts, partsFromMessages, partsFromOverlay } = await server.ssrLoadModule("/src/components/transcript/TurnParts.tsx");
const { setLocale, translate: t } = await server.ssrLoadModule("/src/i18n/index.ts");

const missing = { ok: false, reason: "path_not_found", exists: false, detail: "lstat /project/missing: no such file or directory" };
const ioFailure = { ok: false, reason: "read_failed", detail: "device I/O error" };
const args = { scope: "project", path: "/project/missing" };
function details(name: string, result: unknown) {
  return JSDOM.fragment(renderToStaticMarkup(createElement(CodeToolDetails, { name, args, result })));
}

test("only explicit unavailable results are classified as missing paths", () => {
  assert.equal(isMissingPathResult(missing), true);
  // Old persisted results have the reason but no existence flag.
  assert.equal(isMissingPathResult({ ok: false, reason: "path_not_found" }), true);
  for (const value of [null, {}, [], ioFailure, { ok: true, exists: false }, { ok: false, reason: "path_not_authorized" }]) {
    assert.equal(isMissingPathResult(value), false);
  }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  test(`${locale}: missing input is a localized unavailable status, execution errors remain alerts`, () => {
    setLocale(locale);
    for (const name of ["builtin_file_read", "builtin_file_search", "builtin_file_slice", "builtin_file_list"]) {
      const fragment = details(name, missing);
      assert.equal(fragment.querySelectorAll('[role="status"]').length, 1);
      assert.equal(fragment.querySelectorAll('[role="alert"]').length, 0);
      assert.ok(fragment.textContent?.includes(t("transcript.codePathNotFoundDetail")));
      assert.ok(fragment.textContent?.includes(t("transcript.codePathNotFoundHint")));
      assert.ok(!fragment.textContent?.includes(missing.detail), "syscall details remain in raw data");
    }
    for (const result of [ioFailure, { ok: false, reason: "path_not_authorized", detail: "denied" }]) {
      const fragment = details("builtin_file_read", result);
      assert.equal(fragment.querySelectorAll('[role="alert"]').length, 1);
      assert.equal(fragment.querySelectorAll('[role="status"]').length, 0);
    }
  });
}

test("file previews distinguish complete reads from partial ranges and preserve old results", () => {
  const output = { ok: true, content: "line", start: 1, end: 1, truncated: false };
  const slice = (extra: object) => details("builtin_file_slice", { ...output, ...extra }).textContent;
  assert.ok(slice({ hasMore: false })?.includes(t("transcript.codeReadOnlySnapshot")));
  for (const extra of [{}, { hasMore: true }, { hasMore: false, start: 4, end: 4 }, { hasMore: false, order: "reverse" }]) {
    assert.ok(slice(extra)?.includes(t("transcript.codePartialContent")));
  }
  assert.ok(details("builtin_file_read", output).textContent?.includes(t("transcript.codeReadOnlySnapshot")));
  assert.ok(details("builtin_file_read", { ...output, truncated: true }).textContent?.includes(t("transcript.codePartialContent")));
});

test("successful existence checks and zero matches carry no warning or error", () => {
  for (const [name, result] of [
    ["builtin_file_stat", { ok: true, exists: false }],
    ["builtin_file_search", { ok: true, matches: [], matchCount: 0, filesScanned: 1, complete: true }],
  ] as const) {
    const fragment = details(name, result);
    assert.equal(fragment.querySelectorAll('[role="alert"], [role="status"]').length, 0);
    assert.ok(fragment.textContent?.trim(), "normal results remain visible");
  }
});

type Outcome = { name: string; result: Record<string, unknown> };
function project(outcomes: Outcome[], live: boolean) {
  const tools = outcomes.map((item, i) => ({ ...item, id: `call-${i}` }));
  if (live) return partsFromOverlay({ sessionID: "files", turnID: "turn", status: "completed", text: "", parts: tools.map(({ name, id, result }) => ({
    type: "tool", callID: id, name, phase: "error", argsText: JSON.stringify(args), resultContent: JSON.stringify(result), resultOk: false,
  })) }, "");
  const messages = [{ id: "reply", sessionID: "files", turnID: "turn", role: "assistant", parts: tools.flatMap(({ name, id, result }) => [
    { type: "tool_use", id, name, args },
    { type: "tool_result", id, name, ok: false, content: JSON.stringify(result) },
  ]) }];
  const before = structuredClone(messages);
  const parts = partsFromMessages(messages);
  assert.deepEqual(messages, before, "warning presentation preserves the unsuccessful canonical result");
  return parts;
}
function transcript(outcomes: Outcome[], live: boolean, open: boolean) {
  const client = new QueryClient();
  try {
    return JSDOM.fragment(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(TurnParts, {
      parts: project(outcomes, live), token: "", disclosureRootKey: "files", displaySettings: { showRawToolInfo: false },
      disclosure: { hasState: () => open, isOpen: () => open, setOpen: () => {} },
    }))));
  } finally { client.clear(); }
}

for (const live of [false, true]) {
  test(`${live ? "live" : "canonical"}: collapsed and expanded missing reads show warnings without reporting execution errors`, () => {
    setLocale("en");
    const outcomes = ["builtin_file_search", "builtin_file_slice"].map(name => ({ name, result: missing }));
    for (const open of [false, true]) {
      const fragment = transcript(outcomes, live, open);
      assert.ok([...fragment.querySelectorAll('[role="img"]')].some(node => node.getAttribute("aria-label") === t("transcript.codePathNotFound")));
      assert.ok(!fragment.textContent?.includes(t("transcript.processHasErrors")));
      assert.equal(fragment.querySelectorAll('[role="alert"]').length, 0);
      if (open) assert.equal(fragment.querySelectorAll('[role="status"]').length, 2);
    }
  });

  test(`${live ? "live" : "canonical"}: missing paths cannot hide an execution failure in the same process group`, () => {
    const outcomes = [{ name: "builtin_file_search", result: missing }, { name: "builtin_file_slice", result: ioFailure }];
    assert.ok(transcript(outcomes, live, false).textContent?.includes(t("transcript.processHasErrors")));
    const opened = transcript(outcomes, live, true);
    assert.equal(opened.querySelectorAll('[role="alert"]').length, 1);
    assert.equal(opened.querySelectorAll('[role="status"]').length, 1);
  });
}
