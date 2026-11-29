import assert from "node:assert/strict";
import test from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { closeWidgetPreview, getWidgetPreviews, showWidgetPreview, withWidgetPreviewInspection,
  withWidgetInteractionPreview, closeWidgetInteractionPreview } =
  await server.ssrLoadModule('/src/studio/previewRuntime.ts');

test("widget previews and in-flight inspections remain scoped to their own sessions", async () => {
  const first = { sessionID: "first", id: "canvas-a", mountID: "mount-a", revisionHash: "revision-a" };
  const second = { sessionID: "second", id: "canvas-b", mountID: "mount-b", revisionHash: "revision-b" };
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  try {
    showWidgetPreview(first);
    const inspection = withWidgetPreviewInspection(first, () => held);
    showWidgetPreview(second);
    assert.equal(getWidgetPreviews().first.phase, "inspecting");
    assert.equal(getWidgetPreviews().second.id, second.id);
    await withWidgetPreviewInspection(second, async () => {});
    assert.equal(getWidgetPreviews().second.phase, "complete");
    assert.equal(getWidgetPreviews().first.phase, "inspecting");
    release();
    await inspection;
    assert.equal(getWidgetPreviews().first.phase, "complete");
    closeWidgetPreview(second.id);
    assert.equal(getWidgetPreviews().second, undefined);
    assert.equal(getWidgetPreviews().first.id, first.id);
  } finally { release(); closeWidgetPreview(); }
});

const interaction = { sessionID: "first", ownerSessionID: "library", id: "board", revisionHash: "hash", bindingVersion: 1, targetID: "target", title: "Board" };
test("shared interaction preview follows the caller without creating an authoring preview and expires after completion", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => closeWidgetPreview());
  await withWidgetInteractionPreview(interaction, async () => {
    assert.equal(getWidgetPreviews().first.kind, "interaction");
    assert.equal(getWidgetPreviews().first.ownerSessionID, "library");
    t.mock.timers.tick(35_000);
    assert.equal(getWidgetPreviews().first.phase, "interacting");
  });
  t.mock.timers.tick(29_000);
  assert.equal(getWidgetPreviews().first.phase, "complete");
  await withWidgetInteractionPreview({ ...interaction, sessionID: "second" }, async () => {});
  assert.equal(getWidgetPreviews().first, undefined, "one native guest has one PiP presentation");
  assert.equal(getWidgetPreviews().second.targetID, interaction.targetID);
  t.mock.timers.tick(29_999);
  assert.ok(getWidgetPreviews().second);
  t.mock.timers.tick(1);
  assert.equal(getWidgetPreviews().second, undefined);
});

test("closing or replacing a target clears only its preview and late completion cannot restore it", async (t) => {
  t.after(() => closeWidgetPreview());
  let release!: () => void;
  const task = withWidgetInteractionPreview(interaction, () => new Promise<void>(resolve => { release = resolve; }));
  closeWidgetInteractionPreview("target");
  assert.equal(getWidgetPreviews().first, undefined);
  await withWidgetInteractionPreview({ ...interaction, targetID: "new-target" }, async () => {});
  release();
  await task;
  assert.equal(getWidgetPreviews().first.targetID, "new-target");
  closeWidgetInteractionPreview("target");
  assert.equal(getWidgetPreviews().first.targetID, "new-target");
  closeWidgetInteractionPreview("new-target");
  assert.deepEqual(getWidgetPreviews(), {});
});
