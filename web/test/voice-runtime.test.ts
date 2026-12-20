import assert from "node:assert/strict";
import test from "node:test";
import { voiceRuntimeBlockMessageKey } from "../src/lib/voiceRuntime.ts";

test("voice UI distinguishes unavailable platform support from disabled ASR", () => {
  assert.equal(voiceRuntimeBlockMessageKey({ state: "unsupported", disabled: true }), "voice.platformUnsupported");
  assert.equal(voiceRuntimeBlockMessageKey({ state: "disabled", disabled: true }), "voice.runtimeDisabled");
  for (const state of ["idle", "manifest", "installed"]) {
    assert.equal(voiceRuntimeBlockMessageKey({ state, disabled: false }), undefined);
  }
});

test("Windows conversation capture excludes the chime and tail, while Live streams immediately", async t => {
  let Processor: any;
  class AudioWorkletProcessor {
    blocks: ArrayBuffer[] = [];
    port = { postMessage: (block: ArrayBuffer) => this.blocks.push(block) };
  }
  Object.assign(globalThis, { AudioWorkletProcessor, registerProcessor: (_: string, ctor: unknown) => { Processor = ctor; } });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "AudioWorkletProcessor");
    Reflect.deleteProperty(globalThis, "registerProcessor");
  });
  await import("../src/lib/liveAudioBridge.js");
  const input = new Float32Array(480).fill(0.5);
  const output = new Float32Array(480);
  const tick = (device: any) => device.process([[input]], [[output]]);
  const live = new Processor({ processorOptions: { device: true } });
  tick(live);
  assert.equal(live.blocks.length, 1);
  live.process([[input]], [[new Float32Array(128)]]);
  live.port.onmessage({ data: new Int16Array(480).fill(8192).buffer });
  live.port.onmessage({ data: "input_changed" });
  assert.equal(live.blocks[1], "input_changed");
  live.process([[new Float32Array(480).fill(0.25)]], [[output]]);
  assert.deepEqual(new Int16Array(live.blocks[2]), new Int16Array(480).fill(8192));
  assert.equal(output[0], 0.25, "changing inputs must preserve playback");
  const voice = new Processor({ processorOptions: { device: true, dictation: true } });
  tick(voice);
  voice.port.onmessage({ data: new Int16Array(2880).fill(8192).buffer });
  for (let i = 0; i < 10; i++) {
    output.fill(0);
    tick(voice);
    assert.equal(output[0], i < 6 ? 0.25 : 0);
  }
  assert.equal(voice.blocks.length, 0);
  input.fill(0.125);
  tick(voice);
  assert.deepEqual(new Int16Array(voice.blocks[0]), new Int16Array(480).fill(4096));
});
