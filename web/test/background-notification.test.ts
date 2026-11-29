import assert from "node:assert/strict";
import test from "node:test";

import { notifyIfBackground } from "../src/lib/desktopBridge.ts";

test("notifyIfBackground returns false when not running under Electron desktop bridge", async () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  try {
    const result = await notifyIfBackground({ kind: "completed", id: "turn", sessionID: "sess-123", title: "Test", body: "Hello" });
    assert.equal(result, false);
  } finally {
    if (prior) Object.defineProperty(globalThis, "window", prior);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("notifyIfBackground forwards parameters to Electron desktop bridge", async () => {
  const calls: unknown[][] = [];
  const prior = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      puddingElectronDesktop: {
        notifyIfBackground: async (request: unknown) => {
          calls.push([request]);
          return true;
        },
      },
    },
  });
  try {
    const result = await notifyIfBackground({
      kind: "completed", id: "turn",
      title: "Pudding",
      body: "回复已完成",
      sessionID: "sess-123",
    });
    assert.equal(result, true);
    assert.deepEqual(calls, [
      [
        {
          kind: "completed", id: "turn",
          title: "Pudding",
          body: "回复已完成",
          sessionID: "sess-123",
        },
      ],
    ]);
  } finally {
    if (prior) Object.defineProperty(globalThis, "window", prior);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
