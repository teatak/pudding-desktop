import assert from "node:assert/strict";
import test from "node:test";
import { isWidgetHistoryPreview } from "../src/studio/widgetRevisionView.ts";

test("opening a widget never shows history while selection loads or fails", () => {
  assert.equal(isWidgetHistoryPreview(undefined, undefined, undefined), false);
  assert.equal(isWidgetHistoryPreview(undefined, undefined, "current"), false);
  assert.equal(isWidgetHistoryPreview(undefined, "current", "current"), false);
  assert.equal(isWidgetHistoryPreview("", undefined, "current"), false);
});

test("explicit history preview remains visible until returning to current content", () => {
  assert.equal(isWidgetHistoryPreview("old", undefined, "current"), true);
  assert.equal(isWidgetHistoryPreview("old", "current", "current"), true);
  assert.equal(isWidgetHistoryPreview(undefined, "current", "current"), false);
  assert.equal(isWidgetHistoryPreview("current", undefined, "current"), false);
  assert.equal(isWidgetHistoryPreview("current", "current", "current"), false);
});

test("a pinned page with an available update is current content, not history", () => {
  assert.equal(isWidgetHistoryPreview(undefined, "pinned", "updated"), false);
  assert.equal(isWidgetHistoryPreview("pinned", "pinned", "updated"), false);
  assert.equal(isWidgetHistoryPreview("updated", "pinned", "updated"), true);
  assert.equal(isWidgetHistoryPreview("draft", undefined, undefined), false);
});
