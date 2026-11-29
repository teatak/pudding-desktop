const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { WidgetPermissionController, maxClipboardTextBytes } = require("../widget-permissions.cjs");
const { configureWidgetSession } = require("../widget-webview.cjs");

function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "widget-permissions-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const written = [], asked = [];
  const filePath = path.join(dir, "permissions.json");
  const controller = new WidgetPermissionController({ filePath,
    prompt: async record => { asked.push(record.itemID); return "granted"; },
    writeText: async text => { written.push(text); }, ...options });
  const owner = { isDestroyed: () => false };
  const guest = (id, itemID = "widget_A", props = {}) => {
    const g = Object.assign(new EventEmitter(), { id, hostWebContents: owner, isDestroyed: () => false, getURL: () => "pudding-widget://runtime/" });
    controller.register(owner, g, { itemID, title: itemID, visible: true, interactive: true, ...props });
    return g;
  };
  return { controller, filePath, written, asked, owner, guest };
}

test("existing items start unasked, decisions persist without clipboard contents", async t => {
  const s = setup(t), g = s.guest(1);
  assert.equal(s.controller.get("widget_A"), "prompt");
  await s.controller.copy(g, "private copied text");
  await s.controller.copy(g, "next");
  assert.deepEqual(s.asked, ["widget_A"]);
  assert.deepEqual(s.written, ["private copied text", "next"]);
  assert.ok(!fs.readFileSync(s.filePath, "utf8").includes("private copied text"));
  const reopened = new WidgetPermissionController({ filePath: s.filePath });
  assert.equal(reopened.get("widget_A"), "granted");
  s.controller.set("widget_A", "denied");
  await assert.rejects(s.controller.copy(g, "blocked"), /permission_denied/);
  assert.equal(new WidgetPermissionController({ filePath: s.filePath }).get("widget_A"), "denied");
  s.controller.set("widget_A", "granted");
  await s.controller.copy(g, "enabled again");
  assert.equal(s.asked.length, 1);
});

test("permission is item scoped, not shared origin or native partition", async t => {
  const s = setup(t), a = s.guest(1), b = s.guest(2, "widget_B"), same = s.guest(3);
  await s.controller.copy(a, "A");
  assert.equal(s.controller.allows(same, "clipboard-sanitized-write"), true);
  assert.equal(s.controller.allows(b, "clipboard-sanitized-write"), false);
  assert.equal(s.controller.get("widget_copy"), "prompt");
  for (const permission of ["clipboard-read", "deprecated-sync-clipboard-read", "clipboard-write", "media", "unknown"])
    assert.equal(s.controller.allows(a, permission), false);
  assert.equal(s.controller.allows(a, "clipboard-sanitized-write", { isMainFrame: false }), false);
  assert.equal(s.controller.allows(null, "clipboard-sanitized-write"), false);
});

test("concurrent requests share one prompt and retain their own text", async t => {
  let resolve, count = 0;
  const s = setup(t, { prompt: () => { count++; return new Promise(r => { resolve = r; }); } });
  const g = s.guest(1), g2 = s.guest(2);
  const pending = [s.controller.copy(g, "one"), s.controller.copy(g2, "two")];
  assert.equal(count, 1);
  resolve("granted");
  await Promise.all(pending);
  assert.deepEqual(s.written, ["one", "two"]);
});

test("denial is remembered and does not repeatedly request", async t => {
  let count = 0;
  const s = setup(t, { prompt: async () => { count++; return "denied"; } }), g = s.guest(1);
  for (let i = 0; i < 3; i++) await assert.rejects(s.controller.copy(g, "x"), /permission_denied/);
  assert.equal(count, 1);
  assert.deepEqual(s.written, []);
});

test("first denial is quiet; only a new user action can show the permission hint", async t => {
  const blocked = [];
  const s = setup(t, { prompt: async () => "denied", blocked: record => blocked.push(record.itemID) }), g = s.guest(1);
  g.emit("before-mouse-event", {}, { type: "mouseDown" });
  await assert.rejects(s.controller.copy(g, "first copy"), /permission_denied/);
  assert.deepEqual(blocked, []);
  await assert.rejects(s.controller.copy(g, "background retry"), /permission_denied/);
  assert.deepEqual(blocked, []);
  g.emit("before-input-event", {}, { type: "keyDown" });
  await assert.rejects(s.controller.copy(g, "user retry"), /permission_denied/);
  assert.deepEqual(blocked, ["widget_A"]);
  await assert.rejects(s.controller.copy(g, "background retry"), /permission_denied/);
  assert.equal(blocked.length, 1);
  g.emit("before-mouse-event", {}, { type: "mouseDown" });
  s.controller.visibility(s.owner, g, false);
  s.controller.visibility(s.owner, g, true);
  await assert.rejects(s.controller.copy(g, "hidden input expired"), /permission_denied/);
  assert.equal(blocked.length, 1);
});

test("reopening a guest replaces its lifecycle listener and invalidates its old request", async t => {
  let resolve;
  const s = setup(t, { prompt: () => new Promise(r => { resolve = r; }) }), g = s.guest(1);
  const pending = s.controller.copy(g, "old page");
  for (let i = 0; i < 20; i++) s.controller.register(s.owner, g, {itemID: "widget_A", title: "A", visible: true, interactive: true});
  assert.equal(g.listenerCount("destroyed"), 1);
  resolve("granted");
  await assert.rejects(pending, /permission_denied/);
  assert.equal(s.controller.get("widget_A"), "prompt");
  s.controller.unregister(s.owner, g);
  assert.equal(g.listenerCount("destroyed"), 0);
});

for (const reason of ["unregister", "destroy", "hide", "hide-show", "revoke"]) {
  test(`late permission cannot write after ${reason}`, async t => {
    let resolve;
    const s = setup(t, { prompt: () => new Promise(r => { resolve = r; }) }), g = s.guest(1);
    const pending = s.controller.copy(g, "must not copy");
    if (reason === "unregister") s.controller.unregister(s.owner, g);
    if (reason === "destroy") g.emit("destroyed");
    if (reason.startsWith("hide")) s.controller.visibility(s.owner, g, false);
    if (reason === "hide-show") s.controller.visibility(s.owner, g, true);
    if (reason === "revoke") s.controller.set("widget_A", "denied");
    resolve("granted");
    await assert.rejects(pending, /permission_denied/);
    assert.deepEqual(s.written, []);
    assert.notEqual(s.controller.get("widget_A"), "granted");
  });
}

test("hidden and inspection pages cannot request, unknown callers cannot register", async t => {
  const s = setup(t), hidden = s.guest(1, "hidden", { visible: false }), preview = s.guest(2, "preview", { interactive: false });
  for (const g of [hidden, preview, null]) await assert.rejects(s.controller.copy(g, "x"), /permission_denied/);
  assert.equal(s.asked.length, 0);
  assert.throws(() => s.controller.register({}, hidden, { itemID: "hidden", title: "x", visible: true, interactive: true }), /Invalid/);
});

test("failed persistence never grants access or writes clipboard", async t => {
  const s = setup(t, { fsModule: { ...fs, renameSync: () => { throw new Error("disk full"); } } }), g = s.guest(1);
  await assert.rejects(s.controller.copy(g, "x"), /disk full/);
  assert.equal(s.controller.get("widget_A"), "prompt");
  assert.deepEqual(s.written, []);
  assert.equal(fs.existsSync(s.filePath), false);
});

test("invalid text is rejected before prompting", async t => {
  const s = setup(t), g = s.guest(1);
  for (const value of [null, {}, "字".repeat(maxClipboardTextBytes)]) await assert.rejects(s.controller.copy(g, value), /Invalid clipboard/);
  assert.deepEqual(s.asked, []);
});

test("both native handlers gate writes while reads stay denied", async t => {
  const s = setup(t), g = s.guest(1);
  let check, request;
  configureWidgetSession({ protocol: { handle() {} }, on() {}, webRequest: { onBeforeRequest() {} },
    setPermissionCheckHandler: fn => { check = fn; }, setPermissionRequestHandler: fn => { request = fn; } }, s.controller);
  assert.equal(check(g, "clipboard-sanitized-write", "null", {}), false);
  assert.equal(await new Promise(r => request(g, "clipboard-sanitized-write", r, {})), true);
  assert.equal(check(g, "clipboard-sanitized-write", "null", {}), true);
  assert.equal(await new Promise(r => request(g, "clipboard-read", r, {})), false);
  s.controller.set("widget_A", "denied");
  assert.equal(check(g, "clipboard-sanitized-write", "null", {}), false);
});
