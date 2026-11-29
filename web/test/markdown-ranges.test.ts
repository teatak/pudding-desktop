import assert from "node:assert/strict";
import { test } from "node:test";
import { byteRangeToSource, mapSourceRange, mergeMarkdownDraft } from "../src/components/markdown/sourceRanges.ts";

test("disjoint Chinese/emoji/CRLF changes rebase without losing either author", () => {
  const base = "人类🙂\r\n\r\nAI 段落。\r\n\r\n结尾\r\n";
  assert.equal(mergeMarkdownDraft(base, base.replace("人类", "用户补充"), base.replace("AI 段落", "AI 完成")), base.replace("人类", "用户补充").replace("AI 段落", "AI 完成"));
  const from = new TextEncoder().encode(base.slice(0, base.indexOf("AI"))).length;
  const to = from + new TextEncoder().encode("AI 段落。").length;
  assert.deepEqual(byteRangeToSource(base, from, to), { from: base.indexOf("AI"), to: base.indexOf("AI") + "AI 段落。".length });
  assert.equal(byteRangeToSource(base, 1, to), undefined);
});

test("overlap and edge changes conflict; exact same edits converge", () => {
  const base = "Before\n\nTarget\n\nAfter";
  const from = base.indexOf("Target"), to = from + 6;
  for (const next of [base.replace("Target", "Changed"), base.slice(0, from)+"X"+base.slice(from), base.slice(0,to)+"X"+base.slice(to), ""]) {
    assert.equal(mapSourceRange(base, next, from, to), undefined);
  }
  assert.equal(mergeMarkdownDraft(base, base.replace("Target", "Local"), base.replace("Target", "Remote")), undefined);
  assert.equal(mergeMarkdownDraft(base, "same", "same"), "same");
});

test("repeated text is mapped by snapshot position rather than fuzzy search", () => {
  const base = "Same\n\nMiddle\n\nSame\n";
  assert.deepEqual(mapSourceRange(base, "prefix\n\n"+base, base.lastIndexOf("Same"), base.lastIndexOf("Same")+4), { from: 8+base.lastIndexOf("Same"), to: 12+base.lastIndexOf("Same") });
});
