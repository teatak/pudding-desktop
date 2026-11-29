import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { changeAudioInput } = await server.ssrLoadModule("/src/lib/audioInput.ts");
const { useAutomaticTranscriptionStore: attempts, reconcileAutomaticTranscription } = await server.ssrLoadModule("/src/state/audioInputStore.ts");
const { openSessionEventSource } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
const key = ["audio", "bindings"];
const bindings = (inputOwner = "a", inputMode = "raw") => ({ inputOwner, inputMode, inputLevel: 0 });
const change = { sessionID: "a", enabled: true, mode: "transcribe", onlyIfRaw: true };
const pending = () => {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
};
beforeEach(() => attempts.setState({ attemptedOwner: undefined }));

for (const failure of ["api", "network", "lost"]) test(`${failure}: one write, fresh binding reconciliation and no optimistic rollback`, async t => {
  const client = new QueryClient(); t.after(() => client.clear());
  client.setQueryData(key, { bindings: bindings() }); attempts.setState({ attemptedOwner: "a" });
  let current = bindings(), writes = 0, reads = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    if (init?.method === "POST") {
      writes++;
      assert.equal(client.getQueryData(key).bindings.inputMode, "raw", "pending intent must not become binding truth");
      if (failure === "api") return Response.json({ error: "audio_binding_failed" }, { status: 500 });
      if (failure === "lost") current = bindings("a", "transcribe");
      throw new TypeError("offline");
    }
    reads++; return Response.json({ bindings: current });
  });
  await assert.rejects(changeAudioInput(client, "token", change));
  assert.equal(writes, 1); assert.equal(reads, 2);
  assert.deepEqual(client.getQueryData(key).bindings, current);
  assert.equal(attempts.getState().attemptedOwner, failure === "lost" ? undefined : "a");
});

for (const outcome of ["success", "failure"]) test(`late ${outcome} cannot overwrite another microphone owner`, async t => {
  const client = new QueryClient(); t.after(() => client.clear());
  client.setQueryData(key, { bindings: bindings() });
  const held = pending(); let current = bindings(), writes = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    if (init?.method === "POST") { writes++; return held.promise; }
    return Response.json({ bindings: current });
  });
  const running = changeAudioInput(client, "token", change); const settled = running.catch(error => error);
  await setImmediate(); assert.equal(writes, 1);
  current = bindings("b", "raw"); client.setQueryData(key, { bindings: current });
  held.resolve(outcome === "success" ? Response.json({ ok: true, bindings: bindings("a", "transcribe") }) : Response.json({ error: "audio_binding_failed" }, { status: 500 }));
  await settled;
  assert.deepEqual(client.getQueryData(key).bindings, current);
});

for (const next of [bindings("b"), bindings("a", "transcribe"), bindings("", "")]) test(`preflight skips obsolete automatic switch: ${next.inputOwner}/${next.inputMode}`, async t => {
  const client = new QueryClient(); t.after(() => client.clear());
  client.setQueryData(key, { bindings: bindings() }); let writes = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    if (init?.method === "POST") writes++;
    return Response.json({ bindings: next });
  });
  await changeAudioInput(client, "token", change);
  assert.equal(writes, 0); assert.deepEqual(client.getQueryData(key).bindings, next);
});

test("failed preflight never claims the microphone; failed readback never publishes a POST snapshot", async t => {
  const client = new QueryClient(); t.after(() => client.clear());
  const latest = bindings("b"); client.setQueryData(key, { bindings: latest }); let writes = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    if (init?.method === "POST") { writes++; return Response.json({ ok: true, bindings: bindings("a", "transcribe") }); }
    throw new TypeError("offline readback");
  });
  await assert.rejects(changeAudioInput(client, "token", change)); assert.equal(writes, 0);
  await assert.rejects(changeAudioInput(client, "token", { ...change, onlyIfRaw: false })); assert.equal(writes, 1);
  assert.deepEqual(client.getQueryData(key).bindings, latest);
});

test("a binding SSE cancels an older readback and supplies the current owner", async t => {
  const client = new QueryClient(); t.after(() => client.clear());
  client.setQueryData(key, { bindings: bindings() }); const held = pending(); let reads = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    if (init?.method === "POST") return Response.json({ ok: true, bindings: bindings("a", "transcribe") });
    reads++; return held.promise;
  });
  const listeners = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    addEventListener(kind, listener) { listeners.set(kind, listener); } close() {}
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "EventSource", previous); else Reflect.deleteProperty(globalThis, "EventSource"); });
  const source = openSessionEventSource({ queryClient: client, sessionID: "a", token: "test", syncMessages: false, applyEvent() {} }); t.after(() => source.close());
  attempts.setState({ attemptedOwner: "a" });
  const running = changeAudioInput(client, "test", { ...change, onlyIfRaw: false });
  await setImmediate(); assert.equal(reads, 1);
  const latest = bindings("b", "raw");
  listeners.get("audio.bindings")({ data: JSON.stringify({ kind: "audio.bindings", sessionID: "a", seq: 10, ...latest }) });
  held.resolve(Response.json({ bindings: bindings("a", "transcribe") })); await running; await setImmediate();
  assert.deepEqual(client.getQueryData(key).bindings, latest); assert.equal(attempts.getState().attemptedOwner, undefined);
});

test("input levels do not permit automatic retries; real owner/mode changes start a new episode", () => {
  for (let level = 0; level < 3; level++) {
    attempts.setState({ attemptedOwner: "a" }); reconcileAutomaticTranscription({ ...bindings(), inputLevel: level / 3 });
    assert.equal(attempts.getState().attemptedOwner, "a");
  }
  for (const next of [bindings("b"), bindings("a", "transcribe"), bindings("", "")]) {
    attempts.setState({ attemptedOwner: "a" }); reconcileAutomaticTranscription(next);
    assert.equal(attempts.getState().attemptedOwner, undefined);
  }
});
