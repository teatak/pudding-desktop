import assert from "node:assert/strict";
import { test } from "node:test";
import { PageEditPreviewDecoder } from "../src/studio/page/editPreview.ts";
const header = '"item_id":"note","action":"commit","operation_id":"op","lease_token":"lease",';
test("tool arguments stream across escapes, Unicode, empty deletion and multiple replacements", () => {
  const decoder = new PageEditPreviewDecoder();
  decoder.append('{'+header+'"replacements":["');
  assert.deepEqual(decoder.preview("note", "op"), [""]);
  for (const c of '中文\\n\\uD83D') decoder.append(c);
  assert.deepEqual(decoder.preview("note", "op"), ["中文\n"]);
  for (const c of '\\uDE42 \\"quoted\\"","", "third') decoder.append(c);
  assert.deepEqual(decoder.preview("note", "op"), ['中文\n🙂 "quoted"', "", "third"]);
  decoder.append('"]}');
  assert.deepEqual(decoder.preview("note", "op"), ['中文\n🙂 "quoted"', "", "third"]);
  assert.equal(decoder.preview("different", "op"), undefined);
});
test("headers can follow replacement; duplicate keys, malformed JSON and oversized streams fail closed", () => {
  const decoder = new PageEditPreviewDecoder();
  decoder.append('{"replacement":"new",');
  assert.equal(decoder.preview("note", "op"), undefined);
  decoder.append(header.slice(0,-1)+'}');
  assert.deepEqual(decoder.preview("note", "op"), ["new"]);
  for (const tail of ['"replacement":"a","replacement":"b"}', '"replacement":"\\q"}', '"replacements":["ok",]}', '"replacement":"ok","replacements":["oops"]}']) {
    const bad=new PageEditPreviewDecoder();bad.append('{'+header+tail);
    assert.equal(bad.preview("note","op"),undefined,tail);
  }
  const large=new PageEditPreviewDecoder();large.append('{'+header+'"replacement":"'+"x".repeat(256*1024));
  assert.equal(large.preview("note","op"),undefined);
});
