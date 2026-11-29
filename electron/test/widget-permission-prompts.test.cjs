const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createWidgetPermissionPrompts } = require("../widget-permission-prompts.cjs");

function contents() {
  const value = new EventEmitter();
  value.messages = [];
  value.isDestroyed = () => false;
  value.send = (channel, prompt) => {
    assert.equal(channel, "pudding:widget:permission-prompt");
    value.messages.push(prompt);
  };
  return value;
}
const input = (owner, guest = contents(), itemID = "widget_A") => ({ owner, guest, itemID, title: "A" });

test("only the owning shell can answer its current request, and subscription replays it", async () => {
  const prompts = createWidgetPermissionPrompts(), owner = contents(), other = contents();
  const result = prompts.prompt(input(owner));
  const prompt = owner.messages.at(-1);
  assert.deepEqual(Object.keys(prompt).sort(), ["id", "itemID", "permission", "title"]);
  prompts.publish(owner);
  assert.deepEqual(owner.messages.at(-1), prompt);
  assert.equal(prompts.respond(other, { id: prompt.id, decision: "granted" }), false);
  assert.equal(prompts.respond(owner, { id: "stale", decision: "granted" }), false);
  assert.equal(prompts.respond(owner, { id: prompt.id, decision: true }), false);
  assert.equal(prompts.respond(owner, { id: prompt.id, decision: "denied" }), true);
  assert.equal(await result, "denied");
  assert.equal(owner.messages.at(-1), null);
  assert.equal(prompts.respond(owner, { id: prompt.id, decision: "granted" }), false);
  assert.deepEqual(owner.eventNames(), []);
});

test("requests queue, cancellation targets the right guest, and a stale reply never grants", async () => {
  const prompts = createWidgetPermissionPrompts(), owner = contents(), a = contents(), b = contents();
  const first = prompts.prompt(input(owner, a)), second = prompts.prompt(input(owner, b, "widget_B"));
  const oldID = owner.messages[0].id;
  assert.equal(owner.messages.length, 1);
  prompts.cancel({ guest: a });
  assert.equal(await first, null);
  assert.equal(prompts.respond(owner, { id: oldID, decision: "granted" }), false);
  const current = owner.messages.at(-1);
  assert.equal(current.itemID, "widget_B");
  prompts.respond(owner, { id: current.id, decision: "granted" });
  assert.equal(await second, "granted");
  assert.equal(a.listenerCount("destroyed"), 0);
  assert.equal(b.listenerCount("destroyed"), 0);
});

for (const event of ["destroyed", "render-process-gone", "did-start-navigation"]) {
  test(`${event} cancels all prompts without persisting a decision`, async () => {
    const prompts = createWidgetPermissionPrompts(), owner = contents();
    const results = [prompts.prompt(input(owner)), prompts.prompt(input(owner))];
    owner.emit(event, { isMainFrame: true, isSameDocument: false });
    assert.deepEqual(await Promise.all(results), [null, null]);
    assert.deepEqual(owner.eventNames(), []);
  });
}

test("destroying a guest or changing the saved decision dismisses its prompt", async () => {
  const prompts = createWidgetPermissionPrompts(), owner = contents(), guest = contents();
  const first = prompts.prompt(input(owner, guest));
  guest.emit("destroyed");
  assert.equal(await first, null);
  const second = prompts.prompt(input(owner));
  prompts.cancel({ itemID: "widget_A" });
  assert.equal(await second, null);
  assert.equal(owner.messages.at(-1), null);
});
