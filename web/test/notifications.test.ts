import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { toast as client } from "sonner";
import { createAppToast } from "../src/lib/notifications.ts";

Object.assign(globalThis, { requestAnimationFrame: (callback: () => void) => { queueMicrotask(callback); return 0; } });

afterEach(() => client.dismiss());

test("repeated failures share one toast without extending it on every event", () => {
  let now = 0;
  const toast = createAppToast(client, () => now);
  const first = toast.error("Save failed");
  const count = client.getHistory().length;
  for (let index = 1; index < 20; index++) { now = index * 100; assert.equal(toast.error("Save failed"), first); }
  assert.equal(client.getHistory().length, count);
  assert.equal(client.getToasts().find(item => item.id === first)?.position, "top-center");
  now = 4000;
  assert.equal(toast.error("Save failed"), first, "later failure updates the same toast");
  assert.equal(client.getToasts().filter(item => item.id === first).length, 1);
});

test("different failures, resources and pending approvals retain independent identities", () => {
  const toast = createAppToast(client);
  const a = toast.error("Save failed", { id: "file-a" });
  const b = toast.error("Save failed", { id: "file-b" });
  const c = toast.error("Upload failed");
  assert.notEqual(a, b);
  assert.notEqual(b, c);
  const action = { label: "Open", onClick() {} };
  toast("Approval needed", { id: "approval-one", action });
  toast("Approval needed", { id: "approval-two", action });
  assert.ok(client.getToasts().some(item => item.id === "approval-one"));
  assert.ok(client.getToasts().some(item => item.id === "approval-two"));
});

test("a deliberate retry remains visible after the previous message was dismissed", () => {
  const toast = createAppToast(client);
  const id = toast.error("Save failed");
  client.dismiss(id);
  assert.equal(client.getToasts().some(item => item.id === id), false);
  const retry = toast.error("Save failed");
  assert.notEqual(retry, id);
  assert.ok(client.getToasts().some(item => item.id === retry));
});

for (const callback of ["onDismiss", "onAutoClose"] as const) test(`${callback} allows retry before Sonner finishes its exit animation`, () => {
  const toast = createAppToast(client);
  let callbacks = 0;
  const id = toast.error("Save failed", { [callback]: () => { callbacks++; } });
  const notice = client.getToasts().find(item => item.id === id)!;
  assert.ok("title" in notice);
  notice[callback]?.(notice);
  const retry = toast.error("Save failed");
  assert.notEqual(retry, id);
  assert.equal(callbacks, 1, "the caller's lifecycle callback is preserved");
});

test("updates to actionable notices replace their callback even inside the dedupe window", () => {
  const toast = createAppToast(client);
  const calls: number[] = [];
  toast.success("Archived", { id: "archive", action: { label: "Undo", onClick: () => { calls.push(1); } } });
  toast.success("Archived", { id: "archive", action: { label: "Undo", onClick: () => { calls.push(2); } } });
  const action = client.getToasts().find(item => item.id === "archive")!.action as { onClick: () => void };
  action.onClick();
  assert.deepEqual(calls, [2]);
});

test("actionable notices without explicit IDs never merge different destinations", () => {
  const toast = createAppToast(client);
  const calls: string[] = [];
  const a = toast.success("Sent to conversation", { action: { label: "Open", onClick: () => { calls.push("a"); } } });
  const b = toast.success("Sent to conversation", { action: { label: "Open", onClick: () => { calls.push("b"); } } });
  assert.notEqual(a, b);
  for (const id of [a, b]) (client.getToasts().find(item => item.id === id)!.action as { onClick: () => void }).onClick();
  assert.deepEqual(calls, ["a", "b"]);
});

test("a non-text update invalidates the earlier text signature for the same explicit ID", () => {
  const toast = createAppToast(client);
  const id = "changing-message";
  toast.error("Save failed", { id });
  toast.error(() => "Detailed failure", { id });
  toast.error("Save failed", { id });
  const notice = client.getToasts().find(item => item.id === id)!;
  assert.ok("title" in notice);
  assert.equal(notice.title, "Save failed");
});

test("plain messages update one record instead of appending duplicate IDs", () => {
  let time = 0;
  const toast = createAppToast(client, () => time);
  const id = toast("Status");
  time = 4000;
  toast.message("Status");
  assert.equal(client.getToasts().filter(item => item.id === id).length, 1);
  toast("Changed status", { id });
  assert.equal(client.getToasts().filter(item => item.id === id).length, 1);
  const notice = client.getToasts().find(item => item.id === id)!;
  assert.ok("title" in notice);
  assert.equal(notice.title, "Changed status");
});

test("loading and completion clear earlier buttons and do not retain an infinite timeout", () => {
  const toast = createAppToast(client);
  const id = "state-transitions", action = { label: "Start", onClick() {} };
  toast("Ready", { id, action, cancel: action });
  toast.loading("Working", { id, duration: Infinity });
  let notice = client.getToasts().find(item => item.id === id)!;
  assert.ok("title" in notice);
  assert.equal(notice.action, undefined);
  assert.equal(notice.cancel, undefined);
  toast.message("Finished", { id });
  notice = client.getToasts().find(item => item.id === id)!;
  assert.ok("title" in notice);
  assert.equal(notice.type, "normal");
  assert.equal(notice.duration, undefined);
  assert.equal(notice.action, undefined);
});
