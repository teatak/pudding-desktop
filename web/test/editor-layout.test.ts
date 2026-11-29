import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeEditorLayout } from '../src/lib/editorLayout.ts';

test('editor layout coalesces sizes, ignores hidden viewports and cancels disposed work', t => {
  let notify!: ResizeObserverCallback;
  const frames = new Map<number, FrameRequestCallback>();
  let serial = 0;
  let disconnected = false;
  const originals = ['ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, {
    ResizeObserver: class { constructor(callback: ResizeObserverCallback) { notify = callback; } observe() {} disconnect() { disconnected = true; } },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++serial, callback); return serial; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
  });
  t.after(() => { for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });
  const host = {} as HTMLElement;
  const calls: { width: number; height: number }[] = [];
  const dispose = observeEditorLayout(host, size => calls.push(size));
  const resize = (width: number, height = 600) => notify([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
  const flush = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback(0)); };
  resize(400); resize(410); resize(420); flush();
  assert.deepEqual(calls, [{ width: 420, height: 600 }], 'only the latest measured viewport is laid out');
  resize(0, 0); flush(); resize(420); flush();
  assert.equal(calls.length, 1, 'hiding and reopening at the same size preserves layout');
  resize(0, 0); resize(520); flush();
  assert.deepEqual(calls.at(-1), { width: 520, height: 600 }, 'reopening with a new viewport relayouts');
  resize(640); dispose(); flush();
  assert.equal(calls.length, 2);
  assert.equal(disconnected, true);
});
