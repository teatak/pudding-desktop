const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { createBrowserFileConfirmation } = require("../browser-file-confirmation.cjs");

function owner() {
  const webContents = new EventEmitter();
  const messages = [];
  webContents.send = (channel, prompt) => {
    assert.equal(channel, "pudding:browser:file-confirmation");
    messages.push(prompt);
  };
  webContents.isDestroyed = () => false;
  return { webContents, messages, isDestroyed: () => false };
}

test("confirmation is bound to its owner and one-time request, not renderer-supplied file scope", async () => {
  const confirmation = createBrowserFileConfirmation(), window = owner(), other = owner();
  const result = confirmation.confirm(window, "/tmp/outside.html");
  const prompt = window.messages.at(-1);
  assert.equal(prompt.filename, "/tmp/outside.html");
  assert.equal(confirmation.respond(other, { id: prompt.id, approved: true }), false);
  assert.equal(confirmation.respond(window, { id: "wrong", approved: true }), false);
  assert.equal(confirmation.respond(window, { id: prompt.id, approved: "true" }), false);
  assert.equal(confirmation.respond(window, { id: prompt.id, approved: false, filename: "/tmp/other.html" }), true);
  assert.equal(await result, false);
  assert.equal(window.messages.at(-1), null);
  assert.equal(confirmation.respond(window, { id: prompt.id, approved: true }), false);
  assert.deepEqual(window.webContents.eventNames(), []);
});

test("different files queue without replacing the visible confirmation; subscribing replays only the head", async () => {
  const confirmation = createBrowserFileConfirmation(), window = owner();
  const first = confirmation.confirm(window, "/tmp/first.html");
  const second = confirmation.confirm(window, "/tmp/second.html");
  assert.equal(window.messages.length, 1);
  confirmation.publish(window);
  assert.deepEqual(window.messages[1], window.messages[0]);
  assert.equal(confirmation.respond(window, { id: window.messages[0].id, approved: true }), true);
  assert.equal(await first, true);
  const next = window.messages.at(-1);
  assert.equal(next.filename, "/tmp/second.html");
  assert.notEqual(next.id, window.messages[0].id);
  confirmation.respond(window, { id: next.id, approved: false });
  assert.equal(await second, false);
  assert.deepEqual(window.webContents.eventNames(), []);
});

for (const [event, args] of [
  ["destroyed", []], ["render-process-gone", []],
  ["did-start-navigation", [{ isSameDocument: false, isMainFrame: true }]],
]) {
  test(`${event} cancels every pending file request and removes listeners`, async () => {
    const confirmation = createBrowserFileConfirmation(), window = owner();
    const first = confirmation.confirm(window, "/tmp/first.html");
    const second = confirmation.confirm(window, "/tmp/second.html");
    const id = window.messages[0].id;
    window.webContents.emit(event, ...args);
    assert.deepEqual(await Promise.all([first, second]), [false, false]);
    assert.equal(confirmation.respond(window, { id, approved: true }), false);
    assert.deepEqual(window.webContents.eventNames(), []);
    confirmation.publish(window);
    assert.equal(window.messages.at(-1), null);
  });
}

test("in-page and subframe navigation do not cancel the owning shell's confirmation", async () => {
  const confirmation = createBrowserFileConfirmation(), window = owner();
  const result = confirmation.confirm(window, "/tmp/file.html");
  window.webContents.emit("did-start-navigation", { isSameDocument: true, isMainFrame: true });
  window.webContents.emit("did-start-navigation", { isSameDocument: false, isMainFrame: false });
  confirmation.respond(window, { id: window.messages[0].id, approved: true });
  assert.equal(await result, true);
});

test("an already destroyed owner cancels without sending IPC or retaining a request", async () => {
  const confirmation = createBrowserFileConfirmation(), window = owner();
  window.isDestroyed = () => true;
  assert.equal(await confirmation.confirm(window, "/tmp/file.html"), false);
  assert.deepEqual(window.messages, []);
  assert.deepEqual(window.webContents.eventNames(), []);
});
