import assert from "node:assert/strict";
import { test } from "node:test";
import { createFloatingLayers } from "../src/lib/floatingLayers.ts";

test("nested floating layers retain the guest shield until the final owner releases it", () => {
  const layers = createFloatingLayers();
  const snapshots: boolean[] = [];
  const unsubscribe = layers.subscribe(() => snapshots.push(layers.getSnapshot()));
  const parent = layers.register(() => {});
  const child = layers.register(() => {});
  assert.equal(layers.getSnapshot(), true);
  child(); child();
  assert.equal(layers.getSnapshot(), true);
  parent(); parent();
  assert.equal(layers.getSnapshot(), false);
  assert.deepEqual(snapshots, [true, true, true, false], "duplicate cleanup cannot release a different owner");
  unsubscribe();
  layers.register(() => {})();
  assert.equal(snapshots.length, 4);
});

test("native deactivation dismisses nested layers inside-out and removes the listener after cleanup", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const nativeWindow = new EventTarget();
  Object.defineProperty(globalThis, "window", { value: nativeWindow, configurable: true });
  try {
    const layers = createFloatingLayers();
    const closed: string[] = [];
    const parent = layers.register(() => { closed.push("parent"); parent(); });
    const child = layers.register(() => { closed.push("child"); child(); });
    const tooltip = layers.register(() => { closed.push("tooltip"); tooltip(); }, false);
    nativeWindow.dispatchEvent(new Event("blur"));
    assert.deepEqual(closed, ["tooltip", "child", "parent"]);
    assert.equal(layers.getSnapshot(), false);
    const tooltipOnly = layers.register(() => { closed.push("tooltip-only"); tooltipOnly(); }, false);
    assert.equal(layers.getSnapshot(), false, "tooltips dismiss on blur without shielding native guests");
    nativeWindow.dispatchEvent(new Event("blur"));
    assert.deepEqual(closed, ["tooltip", "child", "parent", "tooltip-only"]);
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
