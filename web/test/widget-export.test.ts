import test from "node:test";
import assert from "node:assert/strict";
import { widgetExportPayload, maxWidgetExportBytes } from "../src/lib/widgetExportPayload.ts";
import { widgetRequestRejection, maxWidgetExportRequestBytes } from "../src/studio/widgetRequestPolicy.ts";

test("text exports retain UTF-8 compatibility and binary exports retain every byte", () => {
  assert.deepEqual(widgetExportPayload({ filename: "工程.json", content: "音乐 🎵" }).bytes, new TextEncoder().encode("音乐 🎵"));
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  const binary = String.fromCharCode(...bytes);
  assert.deepEqual(widgetExportPayload({ filename: "song.wav", content: btoa(binary), encoding: "base64" }).bytes, bytes);
});

test("bad encodings, malformed padding, noncanonical bits and oversized exports reject", () => {
  for (const content of ["not base64!", "YQ", "YQ=", "YQ===", "YR==", "====", "AA=A"]) {
    assert.throws(() => widgetExportPayload({ filename: "bad.wav", content, encoding: "base64" }), undefined, content);
  }
  assert.throws(() => widgetExportPayload({ filename: "bad", content: "", encoding: null }));
  assert.throws(() => widgetExportPayload({ filename: "bad", content: "x".repeat(500001) }));
  const boundary = Buffer.alloc(maxWidgetExportBytes);
  assert.equal(widgetExportPayload({ filename: "limit.wav", content: boundary.toString("base64"), encoding: "base64" }).bytes.length, maxWidgetExportBytes);
  assert.throws(() => widgetExportPayload({ filename: "large.wav", content: Buffer.alloc(maxWidgetExportBytes + 1).toString("base64"), encoding: "base64" }));
});

test("only local exports receive the larger allowance; visibility guards still apply", () => {
  const request = { method: "exportFile", visible: true, connected: false, bytes: 2 * 1024 * 1024, maxBytes: 1048576 };
  assert.equal(widgetRequestRejection(request), null);
  assert.equal(widgetRequestRejection({ ...request, method: "storageWrite" })?.code, "request_too_large");
  assert.equal(widgetRequestRejection({ ...request, visible: false })?.code, "widget_hidden");
  assert.equal(widgetRequestRejection({ ...request, bytes: maxWidgetExportRequestBytes + 1 })?.code, "request_too_large");
});
