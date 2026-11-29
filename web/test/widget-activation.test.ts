import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node"] as const)
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { useWidgetActivation } = await server.ssrLoadModule("/src/studio/useWidgetActivation.ts");
after(() => dom.window.close());
const hashes = { old: "a".repeat(64), target: "b".repeat(64), other: "c".repeat(64) };
const date = "2026-10-22T00:00:00Z";
const item = (id = "widget-a") => ({ id, kind: "widget", name: id, revision: 3, headRevision: hashes.target, activeRevision: hashes.old,
  bindings: {}, bindingVersion: 1, deleted: false, createdAt: date, updatedAt: date });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

async function panel() {
  const initial = item();
  let current = structuredClone(initial), pin = hashes.old;
  const calls: { route: string; body: any }[] = [], observed: any[] = [], selected: any[] = [];
  const handlers = {
    read: async () => Response.json(current),
    activate: async (body: any) => {
      if (body.expectedRevision !== current.revision) return Response.json({ error: "revision_conflict" }, { status: 409 });
      current = { ...current, revision: current.revision + 1, activeRevision: body.revisionHash };
      return Response.json(current);
    },
    select: async (body: any) => {
      if (body.revisionHash !== current.activeRevision) return Response.json({ error: "revision_conflict" }, { status: 409 });
      pin = body.revisionHash;
      return Response.json({ revisionHash: pin });
    },
  };
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const route = String(url), body = options?.body ? JSON.parse(String(options.body)) : undefined;
    calls.push({ route, body });
    return route.endsWith("/activate") ? handlers.activate(body) : route.endsWith("/pages/select") ? handlers.select(body) : handlers.read();
  };
  let hook: any;
  const container = document.body.appendChild(document.createElement("div")), root = createRoot(container);
  let mounted = true;
  function View({ viewKey = "widget-a", scope = "library", enabled = true }) {
    hook = useWidgetActivation({ token: "token", viewKey, scope, enabled, onItem: (w: any) => observed.push(w), onSelected: (s: any) => selected.push(s) });
    return null;
  }
  const render = async (props = {}) => act(async () => root.render(createElement(View, props)));
  await render();
  return {
    initial, handlers, calls, observed, selected, render,
    get state() { return current; }, get pin() { return pin; },
    get hook() { return hook; },
    change: () => { current = { ...current, revision: current.revision + 1, activeRevision: hashes.other }; },
    start: (hash = hashes.target) => hook.start(initial, hash),
    unmount: async () => { await act(async () => root.unmount()); mounted = false; },
    cleanup: async () => { if (mounted) await act(async () => root.unmount()); container.remove(); globalThis.fetch = original; },
  };
}

test("lost activation reply reconciles current metadata and completes page selection without a second activation", async () => {
  const ui = await panel(), save = ui.handlers.activate;
  ui.handlers.activate = async body => { await save(body); throw new TypeError("activation reply lost"); };
  try {
    await act(async () => { await ui.start(); });
    assert.equal(ui.hook.error, undefined);
    assert.equal(ui.state.activeRevision, hashes.target);
    assert.equal(ui.pin, hashes.target);
    assert.equal(ui.calls.filter(c => c.route.endsWith("/activate")).length, 1);
    assert.equal(ui.observed.at(-1).revision, 4);
    assert.deepEqual(ui.selected, [{ revisionHash: hashes.target }]);
  } finally { await ui.cleanup(); }
});

for (const lostReply of [false, true]) test(`page selection ${lostReply ? "reply loss" : "failure"} retains the intent and retries only selection`, async () => {
  const ui = await panel(), select = ui.handlers.select;
  let first = true;
  ui.handlers.select = async body => {
    if (first) { first = false; if (lostReply) await select(body); throw new TypeError("page selection failed"); }
    return select(body);
  };
  try {
    // Also exercise restoring a historical version, independent of the head.
    await act(async () => { await ui.start(hashes.other); });
    assert.match(ui.hook.error, /page selection failed/);
    assert.equal(ui.observed.at(-1).activeRevision, hashes.other);
    assert.equal(ui.hook.pending, false);
    await act(async () => { await ui.hook.retry(); });
    assert.equal(ui.hook.error, undefined);
    assert.equal(ui.pin, hashes.other);
    assert.equal(ui.calls.filter(c => c.route.endsWith("/activate")).length, 1);
    assert.equal(ui.calls.filter(c => c.route.endsWith("/pages/select")).length, 2);
  } finally { await ui.cleanup(); }
});

test("failure before commit permits explicit retry with the original comparison version", async () => {
  const ui = await panel(), save = ui.handlers.activate;
  let first = true;
  ui.handlers.activate = async body => { if (first) { first = false; return Response.json({ error: "offline" }, { status: 503 }); } return save(body); };
  try {
    await act(async () => { await ui.start(); });
    assert.match(ui.hook.error, /offline/);
    assert.equal(ui.pin, hashes.old);
    await act(async () => { await ui.hook.retry(); });
    assert.equal(ui.pin, hashes.target);
    assert.deepEqual(ui.calls.filter(c => c.route.endsWith("/activate")).map(c => c.body.expectedRevision), [3, 3]);
  } finally { await ui.cleanup(); }
});

test("lost reply followed by failed reconciliation remains recoverable", async () => {
  const ui = await panel(), save = ui.handlers.activate, read = ui.handlers.read;
  ui.handlers.activate = async body => { await save(body); ui.handlers.read = async () => { throw new TypeError("read unavailable"); }; throw new TypeError("reply lost"); };
  try {
    await act(async () => { await ui.start(); });
    assert.match(ui.hook.error, /read unavailable/);
    ui.handlers.read = read;
    await act(async () => { await ui.hook.retry(); });
    assert.equal(ui.pin, hashes.target);
    assert.equal(ui.calls.filter(c => c.route.endsWith("/activate")).length, 1);
  } finally { await ui.cleanup(); }
});

for (const when of ["before-activation", "during-activation", "before-selection", "before-retry"]) test(`concurrent activation ${when} is shown without overwriting it`, async () => {
  const ui = await panel(), save = ui.handlers.activate, select = ui.handlers.select;
  if (when === "before-activation") ui.change();
  if (when === "during-activation") ui.handlers.activate = async body => { ui.change(); return save(body); };
  if (when === "before-selection") ui.handlers.select = async body => { ui.change(); return select(body); };
  if (when === "before-retry") ui.handlers.select = async () => { throw new TypeError("first selection failed"); };
  try {
    await act(async () => { await ui.start(); });
    if (when === "before-retry") {
      ui.change(); ui.handlers.select = select;
      await act(async () => { await ui.hook.retry(); });
    }
    assert.equal(ui.hook.conflict, true);
    assert.equal(ui.state.activeRevision, hashes.other);
    assert.equal(ui.pin, hashes.old);
    assert.equal(ui.observed.at(-1).activeRevision, hashes.other);
    const before = ui.calls.length;
    await act(async () => { await ui.hook.retry(); });
    assert.equal(ui.calls.length, before, "a conflict does not silently renew the comparison version");
  } finally { await ui.cleanup(); }
});

test("synchronous duplicate activation clicks share the pending operation", async () => {
  const ui = await panel(), gate = deferred<Response>(), read = ui.handlers.read;
  ui.handlers.read = () => gate.promise;
  try {
    let first!: Promise<void>;
    await act(async () => { first = ui.start(); await ui.start(); await tick(); });
    assert.equal(ui.calls.length, 1);
    await act(async () => { gate.resolve(await read()); await first; });
    assert.equal(ui.calls.filter(c => c.route.endsWith("/activate")).length, 1);
    assert.equal(ui.selected.length, 1);
  } finally { await ui.cleanup(); }
});

for (const stage of ["read", "activate", "select"] as const) for (const move of ["item", "scope", "preview", "hidden", "unmount"]) {
  test(`late ${stage} response after changing ${move} cannot select or clear the new view`, async () => {
    const ui = await panel(), gate = deferred<Response>(), original = ui.handlers[stage];
    let response!: Response;
    ui.handlers[stage] = async (body?: any) => { response = await original(body); return gate.promise; };
    try {
      let operation!: Promise<void>;
      await act(async () => { operation = ui.start(); await tick(); });
      assert.ok(response);
      if (move === "unmount") await ui.unmount();
      else await ui.render(move === "item" ? { viewKey: "widget-b" } : move === "scope" ? { scope: "another-session" }
        : move === "preview" ? { viewKey: "widget-a:history" } : { enabled: false });
      await act(async () => { gate.resolve(response); await operation; });
      assert.deepEqual(ui.selected, []);
      if (stage !== "select") assert.equal(ui.calls.filter(c => c.route.endsWith("/pages/select")).length, 0);
      if (move !== "unmount") { assert.equal(ui.hook.pending, false); assert.equal(ui.hook.error, undefined); }
    } finally { await ui.cleanup(); }
  });
}
