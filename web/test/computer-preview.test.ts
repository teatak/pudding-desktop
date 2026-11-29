import assert from "node:assert/strict";
import test from "node:test";
import { createComputerPreviewAcknowledgements, updateComputerPreviews } from "../src/lib/automationPreview.ts";
import type { DesktopComputerPreviewFrame } from "../src/lib/desktopBridge.ts";

const frame = (appID: string, activityVersion: number, expiresAt = 31_000): DesktopComputerPreviewFrame => ({
  sessionID:"session",turnID:"turn",appID,windowID:activityVersion,pid:123,version:activityVersion,
  activityVersion,expiresAt,status:"live",imageURL:"data:image/png;base64,YQ==",
});

function animationFrames() {
  let nextID = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  return {
    requestAnimationFrame(callback: FrameRequestCallback) {
      const id = ++nextID; callbacks.set(id, callback); return id;
    },
    cancelAnimationFrame(id: number) { callbacks.delete(id); },
    flush() {
      const pending = [...callbacks.values()]; callbacks.clear();
      for (const callback of pending) callback(0);
    },
  };
}

test("lost or failed ACKs retry only the latest receipt, including loading and unavailable packets", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const status of ["live", "loading", "unavailable"] as const) {
    const animation = animationFrames();
    const attempts: number[] = [];
    const acknowledgements = createComputerPreviewAcknowledgements(receipt => {
      assert.deepEqual(Object.keys(receipt).sort(), ["sessionID", "turnID", "version"]);
      attempts.push(receipt.version);
      if (attempts.length === 1) throw new Error("ACK transport failed");
    }, animation);
    t.after(() => acknowledgements.stop());
    const next = { ...frame("A", 1), status };
    acknowledgements.receive(next);
    animation.flush();
    assert.deepEqual(attempts, [1]);
    t.mock.timers.tick(2_000);
    assert.deepEqual(attempts, [1, 1]);
    acknowledgements.receive(frame("B", 2));
    animation.flush();
    t.mock.timers.tick(2_000);
    assert.deepEqual(attempts, [1, 1, 2, 2], 'a second app replaces the old retry target');
    acknowledgements.stop();
  }
});

test("a responsive renderer acknowledges when animation stalls; stopping cancels every callback", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const animation = animationFrames();
  const attempts: number[] = [];
  const acknowledgements = createComputerPreviewAcknowledgements(receipt => attempts.push(receipt.version), animation);
  acknowledgements.receive(frame("A", 1));
  assert.deepEqual(attempts, [], 'without executing renderer callbacks no ACK is sent');
  t.mock.timers.tick(2_000);
  assert.deepEqual(attempts, [1], 'a live renderer can recover without an animation callback');
  acknowledgements.stop();
  animation.flush(); t.mock.timers.tick(10_000);
  acknowledgements.receive(frame("B", 2)); animation.flush();
  assert.deepEqual(attempts, [1], 'hide, turn change and unmount cleanup leave no ACK source');
});

test("no loading, failed or expired frame is a renderable preview", () => {
  const first = frame("A", 1);
  for (const status of ["loading", "unavailable"] as const) {
    const update = {...first, status, imageURL:undefined};
    assert.deepEqual(updateComputerPreviews([], update, 1_000), []);
    assert.deepEqual(updateComputerPreviews([first], update, 1_000), []);
  }
  assert.deepEqual(updateComputerPreviews([], first, 31_000), []);
});

test("activity controls stacking; ordinary frames neither reorder nor extend other apps", () => {
  const a = frame("A", 1), b = frame("B", 2, 41_000);
  let previews = updateComputerPreviews([a], b, 1_000);
  assert.deepEqual(previews.map(f => f.appID), ["B", "A"]);
  previews = updateComputerPreviews(previews, {...a,version:9}, 2_000);
  assert.deepEqual(previews.map(f => f.appID), ["B", "A"]);
  assert.equal(previews[1].expiresAt, 31_000);
  previews = updateComputerPreviews(previews, {...a,activityVersion:10,version:10,expiresAt:50_000}, 20_000);
  assert.deepEqual(previews.map(f => f.appID), ["A", "B"]);
  assert.equal(previews[1].expiresAt, 41_000);
  previews = updateComputerPreviews(previews, {...b,status:"unavailable",imageURL:undefined}, 21_000);
  assert.deepEqual(previews.map(f => f.appID), ["A"]);
});

test("expired apps and previews from other sessions or turns cannot survive updates", () => {
  const a = frame("A", 1), b = frame("B", 2, 41_000);
  assert.deepEqual(updateComputerPreviews([a], b, 31_000).map(f => f.appID), ["B"]);
  for (const update of [{...b,sessionID:"other"}, {...b,turnID:"other"}]) {
    assert.deepEqual(updateComputerPreviews([a], update, 1_000), [update]);
  }
});
