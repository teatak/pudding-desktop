import assert from "node:assert/strict";
import { test } from "node:test";

import { recentShortcutLimit, useStudioTabsStore } from "../src/state/studioTabsStore.ts";
import { recentStudioItems } from "../src/studio/sidebarItems.ts";

test("a widget visit moves it to the front without changing Studio tabs and survives closing", (t) => {
  const before = useStudioTabsStore.getState();
  t.after(() => useStudioTabsStore.setState(before));
  const { recordWidgetOpen, close, prune } = before;
  useStudioTabsStore.setState({ tabs: ["a"], lastSelectedID: "a", recentWidgets: [{ id: "a", openedAt: 1 }] });
  recordWidgetOpen("b");
  recordWidgetOpen("a");
  const state = useStudioTabsStore.getState();
  assert.deepEqual(state.tabs, ["a"]);
  assert.equal(state.lastSelectedID, "a");
  assert.deepEqual(state.recentWidgets.map(visit => visit.id), ["a", "b"]);
  assert.ok(state.recentWidgets[0].openedAt > 1);
  close("a");
  assert.deepEqual(useStudioTabsStore.getState().recentWidgets, state.recentWidgets);
  prune(["a"]);
  assert.deepEqual(useStudioTabsStore.getState().recentWidgets.map(visit => visit.id), ["a"]);
  for (let i = 0; i < recentShortcutLimit; i++) recordWidgetOpen(String(i));
  assert.equal(useStudioTabsStore.getState().recentWidgets.length, recentShortcutLimit);
  assert.equal(useStudioTabsStore.getState().recentWidgets.at(-1)?.id, "0");
});

test("recent Studio items exclude open tabs and favorites, restoring their time order after removal", () => {
  const items = ["newest", "favorite", "older", "opened", "oldest"].map(id => ({ id, title: id }));
  const recent = recentStudioItems(items, ["opened", "newest", "stale-tab"], ["favorite", "newest", "stale-favorite"]);
  assert.deepEqual(recent.map(item => item.id), ["older", "oldest"]);
  assert.equal(recent[0], items[2]);
  assert.deepEqual(recentStudioItems(items, ["newest"], ["favorite"]).map(item => item.id), ["older", "opened", "oldest"]);
  assert.deepEqual(recentStudioItems(items, ["newest"], []).map(item => item.id), ["favorite", "older", "opened", "oldest"]);
  assert.deepEqual(recentStudioItems(items, [], []), items);
  assert.deepEqual(recentStudioItems(items, items.map(item => item.id), []), []);
  assert.deepEqual(recentStudioItems([], ["opened"], ["favorite"]), []);
  assert.deepEqual(items.map(item => item.id), ["newest", "favorite", "older", "opened", "oldest"]);
});

test("dragging a canvas tab onto another takes that tab's place in either direction", () => {
  const { move } = useStudioTabsStore.getState();
  useStudioTabsStore.setState({ tabs: ["a", "b", "c"] });
  move("a", "b");
  assert.deepEqual(useStudioTabsStore.getState().tabs, ["b", "a", "c"]);
  move("a", "c");
  assert.deepEqual(useStudioTabsStore.getState().tabs, ["b", "c", "a"]);
  move("a", "b");
  assert.deepEqual(useStudioTabsStore.getState().tabs, ["a", "b", "c"]);
  move("missing", "a");
  move("a", "a");
  assert.deepEqual(useStudioTabsStore.getState().tabs, ["a", "b", "c"]);
});

test("pruning canvas tabs removes stale IDs and falls back lastSelectedID to remaining valid tabs", () => {
  const { prune } = useStudioTabsStore.getState();
  useStudioTabsStore.setState({ tabs: ["document_old", "note_1", "document_old_2"], lastSelectedID: "document_old_2" });
  prune(["note_1", "sheet_1"]);
  assert.deepEqual(useStudioTabsStore.getState().tabs, ["note_1"]);
  assert.equal(useStudioTabsStore.getState().lastSelectedID, "note_1");

  prune([]);
  assert.deepEqual(useStudioTabsStore.getState().tabs, []);
  assert.equal(useStudioTabsStore.getState().lastSelectedID, undefined);
});
