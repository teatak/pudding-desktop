import assert from "node:assert/strict";
import { test } from "node:test";

const values = new Map([
  ["pudding.aiRequestTargets", JSON.stringify({ "studio:restored": "chosen-session", "studio:cleared": "", invalid: 42 })],
]);
Object.defineProperty(globalThis, "window", { value: {
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  },
} });
const { useAIRequestTargetStore } = await import("../src/state/aiRequestTargetStore.ts");

test("resource destinations restore from UI preferences without persisting request content", () => {
  assert.deepEqual(useAIRequestTargetStore.getState().byResource, { "studio:restored": "chosen-session", "studio:cleared": "" });
});

test("explicit changes replace only that resource's destination and persist immediately", () => {
  const { select } = useAIRequestTargetStore.getState();
  select("studio:one", "first");
  select("studio:two", "second");
  select("studio:one", "replacement");
  assert.deepEqual(JSON.parse(values.get("pudding.aiRequestTargets")!), {
    "studio:restored": "chosen-session",
    "studio:cleared": "",
    "studio:one": "replacement",
    "studio:two": "second",
  });
  assert.deepEqual(useAIRequestTargetStore.getState().byResource, JSON.parse(values.get("pudding.aiRequestTargets")!));
});

test("request tracking remembers identities per resource without persisting conversation state", () => {
  const persisted = values.get("pudding.aiRequestTargets");
  const { track, select } = useAIRequestTargetStore.getState();
  const first = { sessionID: "first", clientMessageID: "request-one", turnID: "turn-one" };
  track("studio:one", first);
  track("studio:two", { sessionID: "first", clientMessageID: "request-two" });
  assert.equal(values.get("pudding.aiRequestTargets"), persisted);
  select("studio:one", "new-destination");
  assert.deepEqual(useAIRequestTargetStore.getState().requests["studio:one"], first);
  track("studio:one", { sessionID: "new-destination", clientMessageID: "new-request" });
  assert.equal(useAIRequestTargetStore.getState().requests["studio:two"].clientMessageID, "request-two");
});
