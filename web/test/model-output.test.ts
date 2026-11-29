import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { bindModelOutput, renderModelOutput, prefixModelOutput, widgetResultPresentation, modelOutputMCPResult } from "../src/lib/modelOutput.ts";

test("declared texts keep real line breaks, literal escapes and separate source identities", () => {
  const canonical = { "a/b": { "~key": "first\r\nsecond\t\\n\n" }, items: [{ text: "same\n" }, { text: "same\n" }] };
  const original = JSON.stringify(canonical);
  const spec = { version: 1, textFields: [{ path: "/a~1b/~0key" }, { each: "/items", path: "/text" }] };
  const text = renderModelOutput(canonical, spec);
  assert.ok(text.includes("first\r\nsecond\t\\n\n"));
  assert.equal(text.split("same\n").length - 1, 2);
  assert.ok(text.includes('"/items/0/text"'));
  assert.ok(text.includes('"/items/1/text"'));
  assert.equal(JSON.stringify(canonical), original);
  assert.equal(modelOutputMCPResult(canonical, spec, false).content[0].text, original);
  for (const enabled of [false, true]) {
    const result = modelOutputMCPResult(canonical, spec, enabled);
    assert.equal("structuredContent" in result, false);
    assert.equal(result.content.length, 1);
    assert.deepEqual(result._meta?.pudding.canonical, canonical);
  }
});

test("display and transport share the same text bindings without changing canonical data", () => {
  const canonical = { data: { board: { text: "A B\nX .", size: 2 } } };
  const before = structuredClone(canonical);
  const spec = { version: 1, textFields: [{ path: "/data/board/text", title: "Board" }] };
  const bound = bindModelOutput(canonical, spec);
  assert.deepEqual(bound.blocks, [{ id: "t1", path: "/data/board/text", title: "Board", text: "A B\nX ." }]);
  assert.deepEqual(bound.projection, { data: { board: { text: { $text_ref: "t1" }, size: 2 } } });
  assert.ok(renderModelOutput(canonical, spec).includes(bound.blocks[0].text));
  assert.deepEqual(canonical, before);
});

test("invalid or duplicate fields preserve the action result instead of throwing", () => {
  const canonical = { ok: false, exitCode: 7, stdout: "data\n" };
  for (const spec of [
    { version: 2, textFields: [] },
    { version: 1, textFields: [{ path: "/exitCode", optional: true }] },
    { version: 1, textFields: [{ path: "/stdout" }, { path: "/stdout" }] },
    { version: 1, textFields: [{ path: "/stdout", title: "fake\nheader" }] },
  ]) {
    const result = modelOutputMCPResult(canonical, spec, true);
    assert.ok(result.content[0].text.startsWith(JSON.stringify(canonical)));
    assert.match(result.content[0].text, /Presentation unavailable/);
  }
  assert.match(renderModelOutput({ text: "" }, { version: 1, textFields: [{ path: "/missing", optional: true }, { path: "/text" }] }), /end text t1/);
});

test("invoke and aggregated notices rebase fields without sharing text references", () => {
  const declared = { version: 1, textFields: [{ path: "/board/text", title: "Board", overflow: "whole" }] };
  const invocation = widgetResultPresentation({ result: { board: { text: "A B\n. ." } }, stateVersion: 3, modelOutput: prefixModelOutput(declared, "/result") });
  assert.match(modelOutputMCPResult(invocation.canonical, invocation.spec, true).content[0].text, /\/result\/board\/text/);
  const noticeSpec = prefixModelOutput(declared, "/data");
  const notices = widgetResultPresentation({ notifications: [
    { seq: 3, data: { board: { text: "A B\n. ." } }, modelOutput: noticeSpec },
    { seq: 4, data: { board: { text: "A B\nX ." } }, modelOutput: noticeSpec },
  ] }, true);
  const output = modelOutputMCPResult(notices.canonical, notices.spec, true);
  assert.match(output.content[0].text, /\/notifications\/0\/data\/board\/text/);
  assert.match(output.content[0].text, /\/notifications\/1\/data\/board\/text/);
  assert.ok(output.content[0].text.includes("A B\nX ."));
  assert.equal(notices.spec?.textFields[1].overflow, "whole");
});

test("JSON pointer keys cannot mutate prototypes and source paths cannot forge labels", () => {
  const canonical = JSON.parse('{"__proto__":"value","line\\nbreak":"text"}');
  const result = renderModelOutput(canonical, { version: 1, textFields: [{ path: "/__proto__" }, { path: "/line\nbreak" }] });
  assert.match(result, /"__proto__":\{"\$text_ref":"t1"\}/);
  assert.ok(result.includes('"/line\\nbreak"'));
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
});

// Generated from Core's internal/modeloutput/testdata/presentation.json.
const contractCorpus = readFileSync(new URL("./fixtures/model-output.json", import.meta.url), "utf8");
test("Go and TypeScript presentation contract corpus stays synchronized", () => {
  if (process.env.PUDDING_CORE_DIR) assert.equal(contractCorpus, readFileSync(resolve(process.env.PUDDING_CORE_DIR, "internal/modeloutput/testdata/presentation.json"), "utf8"));
  for (const fixture of JSON.parse(contractCorpus)) {
    if (fixture.invalid) {
      assert.throws(() => renderModelOutput(fixture.canonical, fixture.spec), fixture.name);
    } else {
      const output = renderModelOutput(fixture.canonical, fixture.spec);
      const split = output.indexOf("\n\n");
      assert.deepEqual(JSON.parse(split < 0 ? output : output.slice(0, split)), fixture.projection, fixture.name);
      assert.equal(split < 0 ? "" : output.slice(split), fixture.text, fixture.name);
    }
  }
});
