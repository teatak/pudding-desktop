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
