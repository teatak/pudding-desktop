import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

Object.assign(globalThis, { requestAnimationFrame: (callback: () => void) => { queueMicrotask(callback); return 0; } });
const server = await createTestViteServer();
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { showNotificationAction } = await server.ssrLoadModule("/src/lib/notificationAction.ts");
afterEach(() => toast.dismiss());
const options = (id: string, run: () => Promise<unknown>) => ({
  id, run, message: "Question needs your reply", description: "Which plan?", label: "Open chat",
  pendingMessage: "Opening…", failure: "Could not open", retry: "Retry",
});
const notice = (id: string): any => toast.getToasts().find((item: any) => item.id === id);
const settle = () => new Promise(resolve => setImmediate(resolve));

test("opening a question hides both actions and executes once even during rapid repeated clicks", async () => {
  let complete!: () => void, calls = 0;
  const id = "open-question";
  showNotificationAction({ ...options(id, () => { calls++; return new Promise<void>(resolve => { complete = resolve; }); }),
    cancel: { label: "Ignore", onClick() { assert.fail("cannot ignore while opening"); } } });
  const open = notice(id).action.onClick;
  const ignore = notice(id).cancel.onClick;
  let prevented = false;
  open({ preventDefault() { prevented = true; } }); open(); open();
  ignore();
  assert.equal(prevented, true);
  assert.equal(calls, 1);
  assert.equal(notice(id).type, "loading");
  assert.equal(notice(id).action, undefined);
  assert.equal(notice(id).cancel, undefined);
  assert.equal(notice(id).description, undefined);
  assert.equal(notice(id).duration, Infinity);
  complete(); await settle();
  assert.equal(notice(id), undefined);
  open(); assert.equal(calls, 1);
});

test("opening failure retains retry and ignore; retry never repeats a completed action", async () => {
  let calls = 0, ignored = 0;
  const id = "open-retry";
  showNotificationAction({ ...options(id, async () => { if (++calls === 1) throw Error("offline"); }),
    cancel: { label: "Ignore", onClick() { ignored++; } } });
  notice(id).action.onClick(); await settle();
  assert.equal(notice(id).type, "error");
  assert.equal(notice(id).description, "Which plan?");
  assert.equal(notice(id).action.label, "Retry");
  assert.equal(notice(id).cancel.label, "Ignore");
  notice(id).action.onClick(); await settle();
  assert.equal(calls, 2);
  assert.equal(ignored, 0);
  assert.equal(notice(id), undefined);
});

test("ignore is single-use and retires a stale open callback before the exit animation", () => {
  let calls = 0, ignored = 0;
  const id = "open-ignored";
  showNotificationAction({ ...options(id, async () => { calls++; }), cancel: { label: "Ignore", onClick() { ignored++; } } });
  const { action, cancel } = notice(id);
  cancel.onClick(); cancel.onClick(); action.onClick();
  assert.equal(ignored, 1);
  assert.equal(calls, 0);
});

test("a replacement question resets loading and owns its own callback and timeout", async () => {
  let complete!: () => void, calls = 0;
  const id = "open-replaced";
  showNotificationAction(options(id, () => new Promise<void>(resolve => { complete = resolve; })));
  const oldOpen = notice(id).action.onClick;
  oldOpen();
  showNotificationAction(options(id, async () => { calls++; }));
  assert.equal(notice(id).type, "normal");
  assert.equal(notice(id).duration, 4000);
  complete(); await settle();
  assert.equal(notice(id).title, "Question needs your reply");
  oldOpen();
  notice(id).action.onClick(); await settle();
  assert.equal(calls, 1);
  assert.equal(notice(id), undefined);
});
