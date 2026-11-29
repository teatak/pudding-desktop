const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { WidgetPermissionController } = require("../widget-permissions.cjs");
const { WidgetNotifications } = require("../widget-notifications.cjs");

function setup(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "widget-notifications-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const native = [], opened = [], prompts = [], blocked = [];
  let now = 10000, supported = true;
  class Notification extends EventEmitter {
    static isSupported() { return supported; }
    constructor(input) { super(); this.input = input; native.push(this); }
    show() { queueMicrotask(() => this.emit("show")); }
    close() { this.closed = true; this.emit("close"); }
  }
  const filePath = path.join(directory, "permissions.json");
  let notifications;
  const permissions = new WidgetPermissionController({ filePath,
    prompt: async record => { prompts.push(record.permission); return "granted"; },
    blocked: (record, permission) => blocked.push(permission),
    changed: (id, decision, permission) => { if (permission === "notifications.show" && decision === "denied") notifications?.closeItem(id); },
    forgotten: ({ guest }) => notifications?.closeGuest(guest), ...options,
  });
  notifications = new WidgetNotifications({ permissions, Notification, now: () => now, open: record => opened.push(record.itemID) });
  const owner = { isDestroyed: () => false };
  function guest(id, itemID = "widget_A", extra = {}) {
    const value = Object.assign(new EventEmitter(), { id, hostWebContents: owner, isDestroyed: () => false, getURL: () => "pudding-widget://runtime/" });
    permissions.register(owner, value, { itemID, title: itemID, visible: true, interactive: true, ...extra });
    return value;
  }
  return { permissions, notifications, native, opened, prompts, blocked, guest, owner, filePath, advance: () => { now += 3001; }, unsupported: () => { supported = false; } };
}

test("notification grants are independent and migrate existing clipboard decisions", async t => {
  const s = setup(t), a = s.guest(1), b = s.guest(2, "widget_B");
  s.permissions.set("widget_A", "granted");
  assert.equal(s.notifications.getPermission(a), "prompt");
  assert.deepEqual(await s.notifications.show(a, { title: "Done", body: "Saved" }), { shown: true });
  assert.deepEqual(s.prompts, ["notifications.show"]);
  assert.equal(s.native[0].input.title, "widget_A · Done");
  assert.equal(s.notifications.getPermission(b), "prompt");
  assert.equal(s.permissions.get("widget_B"), "prompt");
  const reopened = new WidgetPermissionController({ filePath: s.filePath });
  assert.equal(reopened.get("widget_A"), "granted");
  assert.equal(reopened.get("widget_A", "notifications.show"), "granted");
  s.permissions.set("widget_A", "denied", "notifications.show");
  assert.equal(s.permissions.get("widget_A"), "granted", "revoking notifications does not revoke copying");
  assert.equal(s.native[0].closed, true);
});

test("first denial is quiet and repeated API calls return a short result", async t => {
  const s = setup(t, { prompt: async () => "denied" }), a = s.guest(1);
  a.emit("before-mouse-event", {}, { type: "mouseDown" });
  assert.deepEqual(await s.notifications.show(a, { title: "Reminder" }), { shown: false, reason: "permission_denied" });
  assert.deepEqual(s.blocked, []);
  assert.deepEqual(await s.notifications.show(a, { title: "Reminder" }), { shown: false, reason: "permission_denied" });
  assert.equal(s.native.length, 0);
  a.emit("before-mouse-event", {}, { type: "mouseDown" });
  await s.notifications.show(a, { title: "User retry" });
  assert.deepEqual(s.blocked, ["notifications.show"]);
});

test("concurrent clipboard and notification requests retain independent decisions", async t => {
  const answers = new Map();
  const s = setup(t, { prompt: record => new Promise(resolve => answers.set(record.permission, resolve)) }), a = s.guest(1);
  const copied = s.permissions.copy(a, "text");
  const rejected = assert.rejects(copied, /permission_denied/);
  const notified = s.notifications.show(a, {title:"Done"});
  assert.equal(answers.size, 2);
  answers.get("clipboard.write")("denied");
  answers.get("notifications.show")("granted");
  await rejected;
  assert.deepEqual(await notified, {shown:true});
  assert.equal(s.permissions.get("widget_A"), "denied");
  assert.equal(s.notifications.getPermission(a), "granted");
});

test("revocation and closure immediately settle a native delivery still waiting for acknowledgement", async t => {
  for (const operation of ["revoke", "close"]) {
    const s = setup(t), a = s.guest(1);
    s.notifications.Notification.prototype.show = function () {};
    const pending = s.notifications.show(a, {title:"Pending"});
    while (!s.native.length) await Promise.resolve();
    if (operation === "revoke") s.permissions.set("widget_A", "denied", "notifications.show");
    else s.permissions.unregister(s.owner, a);
    assert.deepEqual(await pending, {shown:false, reason: operation === "revoke" ? "permission_denied" : "closed"});
    assert.equal(s.native[0].closed, true);
    assert.equal(s.notifications.active.size, 0);
    s.native[0].emit("show");
    assert.equal(s.native[0].closed, true);
  }
});

test("authorized widgets can notify in the background; new hidden and closed guests cannot", async t => {
  const s = setup(t), a = s.guest(1), hidden = s.guest(2, "hidden", { visible: false });
  assert.equal(await s.notifications.requestPermission(a), "granted");
  s.permissions.visibility(s.owner, a, false);
  assert.deepEqual(await s.notifications.show(a, { title: "Timer finished" }), { shown: true });
  s.native[0].emit("click");
  assert.deepEqual(s.opened, ["widget_A"]);
  assert.deepEqual(await s.notifications.show(hidden, { title: "Not authorized" }), { shown: false, reason: "permission_required" });
  s.permissions.unregister(s.owner, a);
  assert.equal(s.native[0].closed, true);
  assert.deepEqual(await s.notifications.show(a, { title: "Closed" }), { shown: false, reason: "closed" });
});

test("payload validation runs before permission prompts and native delivery", async t => {
  const s = setup(t), a = s.guest(1);
  for (const input of [null, {title:""}, {title:"x".repeat(121)}, {title:"x",body:3}, {title:"x",body:"x".repeat(1001)}, {title:"x",tag:""}, {title:"x",itemID:"other"}])
    await assert.rejects(s.notifications.show(a, input), /Notification|title|body|tag/);
  assert.equal(s.prompts.length, 0);
  assert.equal(s.native.length, 0);
});

test("rate limits are item-scoped, and the same tag replaces only that widget's notification", async t => {
  const s = setup(t), a = s.guest(1), b = s.guest(2, "widget_B");
  await s.notifications.show(a, { title: "First", tag: "timer" });
  assert.deepEqual(await s.notifications.show(a, { title: "Too soon" }), { shown: false, reason: "rate_limited" });
  assert.deepEqual(await s.notifications.show(b, { title: "Other", tag: "timer" }), { shown: true });
  s.advance();
  await s.notifications.show(a, { title: "Updated", tag: "timer" });
  assert.equal(s.native[0].closed, true);
  assert.notEqual(s.native[1].closed, true);
  s.permissions.set("widget_A", "denied", "notifications.show");
  assert.equal(s.native[2].closed, true);
  s.native[2].emit("click");
  assert.deepEqual(s.opened, []);
});

test("unsupported platforms and native delivery failure are explicit results", async t => {
  const s = setup(t), a = s.guest(1);
  s.unsupported();
  assert.equal(await s.notifications.requestPermission(a), "denied");
  assert.deepEqual(await s.notifications.show(a, { title: "Unavailable" }), { shown: false, reason: "unavailable" });
  assert.deepEqual(s.prompts, []);
  const failed = setup(t), b = failed.guest(1);
  failed.notifications.Notification.prototype.show = function () { this.emit("failed", {}, "OS blocked"); };
  assert.deepEqual(await failed.notifications.show(b, { title: "Blocked" }), { shown: false, reason: "delivery_failed" });
  assert.equal(failed.notifications.active.size, 0);
});
