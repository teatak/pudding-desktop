import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { toast } from "sonner";
import { createTestViteServer } from "./vite-test-server.ts";

Object.assign(globalThis, { requestAnimationFrame: (callback: () => void) => { queueMicrotask(callback); return 0; } });

const server = await createTestViteServer();
const { showArchiveUndo } = await server.ssrLoadModule("/src/lib/archiveUndo.ts");
afterEach(() => toast.dismiss());
const options = (id: string, restore: () => Promise<unknown>) => ({ id, restore, message: "Archived item", pendingMessage: "Restoring item", label: "Undo archive", failure: "Restore failed", retry: "Retry" });
const action = (id: string) => (toast.getToasts().find(item => item.id === id)!.action as { onClick: () => void }).onClick;
const settle = () => new Promise(resolve => setImmediate(resolve));

test("archive undo survives its caller and prevents duplicate restores while pending", async () => {
  let resolve!: () => void, calls = 0;
  showArchiveUndo(options("archive-success", () => { calls++; return new Promise<void>(done => { resolve = done; }); }));
  const undo = action("archive-success");
  let keptOpen = false;
  (undo as (event: { preventDefault: () => void }) => void)({ preventDefault() { keptOpen = true; } });
  undo();
  assert.equal(keptOpen, true, "Sonner keeps the status visible until the restore is confirmed");
  assert.equal(calls, 1);
  const pending = toast.getToasts().find(item => item.id === "archive-success")!;
  assert.equal(pending.type, "loading");
  assert.equal(pending.action, undefined, "pending restore exposes no clickable undo action");
  assert.equal(pending.duration, Infinity, "slow restores must outlive the eight-second undo window");
  resolve(); await settle();
  assert.equal(toast.getToasts().some(item => item.id === "archive-success"), false);
  undo();
  assert.equal(calls, 1, "a completed action cannot restore again");
});

test("a failed undo remains actionable and can be retried without a success toast", async () => {
  let calls = 0;
  showArchiveUndo(options("archive-retry", async () => { if (++calls === 1) throw Error("offline"); }));
  const retry = action("archive-retry");
  retry();
  assert.equal(toast.getToasts().find(item => item.id === "archive-retry")!.action, undefined);
  retry(); await settle();
  const failed = toast.getToasts().find(item => item.id === "archive-retry")!;
  assert.equal(failed.title, "Restore failed");
  assert.equal(failed.type, "error");
  assert.equal(failed.duration, Infinity, "a failed restore stays available for retry or dismissal");
  assert.equal((failed.action as { label: string }).label, "Retry");
  action("archive-retry")(); await settle();
  assert.equal(calls, 2);
  assert.equal(toast.getToasts().some(item => item.id === "archive-retry"), false);
});

for (const failed of [false, true]) test(`an older ${failed ? "failed" : "successful"} undo cannot replace a newer archive notice`, async () => {
  let complete!: () => void;
  showArchiveUndo(options("archive-again", () => new Promise<void>((resolve, reject) => {
    complete = () => failed ? reject(Error("offline")) : resolve();
  })));
  const oldUndo = action("archive-again");
  oldUndo();
  let newCalls = 0;
  showArchiveUndo(options("archive-again", async () => { newCalls++; }));
  const newUndo = action("archive-again");
  complete(); await settle();
  const notice = toast.getToasts().find(item => item.id === "archive-again")!;
  assert.equal(notice?.title, "Archived item");
  assert.equal(action("archive-again"), newUndo);
  oldUndo();
  newUndo(); await settle();
  assert.equal(newCalls, 1);
});

for (const callback of ["onDismiss", "onAutoClose"] as const) test(`${callback} retires an archive action immediately`, () => {
  let calls = 0;
  const id = `archive-${callback}`;
  showArchiveUndo(options(id, async () => { calls++; }));
  const undo = action(id);
  const notice = toast.getToasts().find(item => item.id === id)!;
  notice[callback]?.(notice);
  undo();
  assert.equal(calls, 0);
});

test("each archived resource retains its own undo action", async () => {
  const restored: string[] = [];
  showArchiveUndo(options("archive-a", async () => { restored.push("a"); }));
  showArchiveUndo(options("archive-b", async () => { restored.push("b"); }));
  action("archive-a")(); await settle();
  assert.deepEqual(restored, ["a"]);
  assert.ok(toast.getToasts().some(item => item.id === "archive-b"));
});
