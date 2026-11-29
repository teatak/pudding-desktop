import { after, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { registerWidgetTarget, listWidgetTargets, runWidgetInteraction } = await server.ssrLoadModule("/src/studio/interactionRuntime.ts");
import { visibleWidgetSessionIDs } from "../src/studio/widgetSessions.ts";
import { widgetSourceReadiness, widgetRequestIssue } from "../src/studio/widgetReadiness.ts";
import type { PluginConnection, PluginDefinition } from "../src/api/client.ts";
const { registerWidgetPageSessions } = await server.ssrLoadModule("/src/studio/widgetConnections.ts");
const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "CustomEvent"] as const)
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
const { useWidgetReadiness } = await server.ssrLoadModule("/src/studio/useWidgetReadiness.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { studioKeys } = await server.ssrLoadModule("/src/studio/client.ts");
after(() => dom.window.close());

const dependency = { primary: { pluginID: "mail", endpoint: "api" } };
const plugin: PluginDefinition = { id: "mail", name: "Mail", kind: "plugin", source: "installed", enabled: true, canUninstall: true, requiredMode: "work", auth: { required: true }, endpoints: { api: { kind: "rest" } } };
const account = (id: string, extra: Partial<PluginConnection> = {}): PluginConnection => ({ id, pluginID: "mail", tokenSet: true, ...extra });

test("widget setup distinguishes missing plugins, disabled plugins, missing accounts and expired authorization", () => {
  const state = (plugins: PluginDefinition[], connections: PluginConnection[], bindings = {}) => widgetSourceReadiness(dependency, bindings, plugins, connections)[0];
  assert.equal(state([], []).kind, "install");
  assert.equal(state([{ ...plugin, enabled: false }], []).kind, "enable");
  assert.equal(state([{ ...plugin, endpoints: {} }], []).kind, "endpoint");
  assert.equal(state([plugin], []).kind, "connect", "zero accounts must block business UI initialization");
  assert.equal(state([plugin], [account("old", { reauthorizationRequired: true })], { primary: "old" }).kind, "reauthorize");
  assert.equal(state([plugin], [account("old", { reauthorizationRequired: true }), account("new")], { primary: "old" }).kind, "reauthorize", "another account must never silently replace expired authorization");
  assert.equal(state([plugin], [account("foreign", { pluginID: "other" })]).kind, "connect", "unrelated plugins do not satisfy setup");
});

test("only a first unbound single account is auto-bound; removed bindings require explicit selection", () => {
  const one = widgetSourceReadiness(dependency, {}, [plugin], [account("a")])[0];
  assert.equal(one.kind, "ready"); assert.equal(one.autoBind, "a");
  const multiple = widgetSourceReadiness(dependency, {}, [plugin], [account("a"), account("b")])[0];
  assert.equal(multiple.kind, "select"); assert.equal(multiple.autoBind, undefined);
  const removed = widgetSourceReadiness(dependency, { primary: "removed" }, [plugin], [account("a")])[0];
  assert.equal(removed.kind, "select"); assert.equal(removed.autoBind, undefined);
  const selected = widgetSourceReadiness(dependency, { primary: "a" }, [plugin], [account("a"), account("b")])[0];
  assert.equal(selected.kind, "ready"); assert.equal(selected.connection?.id, "a"); assert.equal(selected.autoBind, undefined);
});

test("connectionless endpoints and single-active plugins follow their declared connection policy", () => {
  assert.equal(widgetSourceReadiness(dependency, {}, [{ ...plugin, auth: { required: false } }], [])[0].kind, "ready");
  assert.equal(widgetSourceReadiness(dependency, {}, [{ ...plugin, auth: { required: false }, connection: { fields: [{ id: "server", required: true }] } }], [])[0].kind, "connect");
  const activePlugin = { ...plugin, connection: { selection: "single_active" as const } };
  const state = widgetSourceReadiness(dependency, {}, [activePlugin], [account("a"), account("b")], { mail: "b" })[0];
  assert.equal(state.autoBind, "b"); assert.deepEqual(state.connections.map(connection => connection.id), ["b"]);
  assert.equal(widgetSourceReadiness(dependency, { primary: "a" }, [activePlugin], [account("a"), account("b")], { mail: "b" })[0].kind, "select");
  assert.deepEqual(widgetSourceReadiness({}, {}, [], []), []);
});

test("host recovery uses structured codes and leaves cancellation, input errors and bugs to their callers", () => {
  for (const [code, kind] of Object.entries({ connection_reauthorization_required: "reauthorize", connection_selection_required: "select", widget_connection_unavailable: "select", upstream_unavailable: "network", network_error: "network", credential_storage_unavailable: "credentials", upstream_access_denied: "permissions" }))
    assert.equal(widgetRequestIssue({ code }), kind);
  for (const error of [new DOMException("Aborted", "AbortError"), new TypeError("implementation bug"), new Error("connection_selection_required"), { code: "invalid_input" }, { code: "upstream_error" }, { code: "widget_hidden" }])
    assert.equal(widgetRequestIssue(error), undefined);
});

async function setupReadiness(initial: PluginConnection[] = [], bound = "", bindingFailure = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const hash = "a".repeat(64), date = "2026-11-02T00:00:00Z";
  let item = { id: "mail-board", kind: "widget", name: "Mail", revision: 1, headRevision: hash, activeRevision: hash,
    bindings: bound ? { primary: bound } : {}, bindingVersion: 1, deleted: false, createdAt: date, updatedAt: date };
  let accounts = initial;
  const writes: any[] = [], recovery: any[] = [];
  const onRecovery = (event: Event) => recovery.push((event as CustomEvent).detail);
  window.addEventListener("pudding:widget:retry-queries", onRecovery);
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const path = String(url);
    if (path.endsWith("/plugins")) return Response.json({ plugins: [plugin] });
    if (path.endsWith("/plugin-connections")) return Response.json({ connections: accounts });
    if (path.endsWith("/bindings")) {
      const body = JSON.parse(String(options?.body)); writes.push(body);
      if (bindingFailure) return Response.json({ error: "connection_reauthorization_required" }, { status: 409 });
      assert.equal(body.expectedRevision, item.revision);
      item = { ...item, bindings: body.bindings, revision: item.revision + 1, bindingVersion: item.bindingVersion + 1 };
      return Response.json(item);
    }
    throw new Error(`Unexpected fixture request: ${path}`);
  };
  const container = document.body.appendChild(document.createElement("div")), root = createRoot(container);
  let hook: any;
  function View() {
    const current = useQuery({ queryKey: studioKeys.detail(item.id), queryFn: async () => item, initialData: item, enabled: false });
    hook = useWidgetReadiness({ token: "token", item: current.data, sources: dependency, hash, sessionID: "library", visible: true });
    return null;
  }
  const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  const until = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 30; attempt++) { if (condition()) return; await settle(); }
    assert.ok(condition(), "connection recovery did not finish");
  };
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(View))));
  await until(() => !hook.loading);
  return {
    get hook() { return hook; }, writes, recovery, settle, until,
    allowBinding: () => { bindingFailure = false; },
    accounts: async (next: PluginConnection[]) => { accounts = next; await act(async () => { client.setQueryData(queryKeys.pluginConnections(), { connections: next }); }); await settle(); },
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = original; window.removeEventListener("pudding:widget:retry-queries", onRecovery); },
  };
}

test("first setup resumes after adding an account and persists the unique binding only once", async () => {
  const ui = await setupReadiness();
  try {
    assert.equal(ui.hook.loading, false); assert.equal(ui.hook.ready, false); assert.equal(ui.hook.blocker.kind, "connect");
    await ui.accounts([account("a")]);
    await ui.until(() => ui.hook.ready);
    assert.equal(ui.hook.ready, true); assert.equal(ui.writes.length, 1);
    assert.deepEqual(ui.writes[0].bindings, { primary: "a" });
    await ui.accounts([account("replacement")]);
    await ui.until(() => ui.hook.blocker?.kind === "select");
    assert.equal(ui.hook.ready, false); assert.equal(ui.hook.blocker.kind, "select");
    assert.equal(ui.writes.length, 1, "deleted account is not silently replaced");
  } finally { await ui.cleanup(); }
});

test("network retry and authorization recovery resume reads only for this page and changed account", async () => {
  const a = account("a", { updatedAt: "before" });
  const ui = await setupReadiness([a], "a");
  try {
    assert.equal(ui.hook.ready, true);
    await act(async () => { ui.hook.report({ code: "upstream_unavailable" }, "primary"); });
    const before = ui.recovery.length;
    await ui.accounts([{ ...a }]);
    assert.equal(ui.hook.issue.kind, "network"); assert.equal(ui.recovery.length, before, "unchanged snapshots do not cause retry loops");
    await act(async () => ui.hook.retry());
    await ui.until(() => !ui.hook.issue && ui.recovery.length > before);
    assert.equal(ui.hook.issue, undefined); assert.ok(ui.recovery.length > before);
    assert.deepEqual(ui.recovery.at(-1), { itemID: "mail-board", revisionHash: "a".repeat(64), sessionID: "library" });
    await act(async () => { ui.hook.report({ code: "connection_reauthorization_required" }, "primary"); });
    const authBefore = ui.recovery.length;
    await ui.accounts([a, account("unrelated", { pluginID: "other", updatedAt: "after" })]);
    assert.equal(ui.hook.issue.kind, "reauthorize"); assert.equal(ui.recovery.length, authBefore);
    await ui.accounts([{ ...a, updatedAt: "after" }]);
    await ui.until(() => !ui.hook.issue && ui.recovery.length > authBefore);
    assert.equal(ui.hook.issue, undefined); assert.ok(ui.recovery.length > authBefore);
    assert.equal(ui.writes.length, 0, "credential renewal does not rebind the page");
  } finally { await ui.cleanup(); }
});

test("expired credentials during first auto-binding wait for reconnection without a retry loop", async () => {
  const ui = await setupReadiness([account("a", { updatedAt: "before" })], "", true);
  try {
    assert.equal(ui.hook.loading, false); assert.equal(ui.hook.issue.kind, "reauthorize");
    await ui.settle(); assert.equal(ui.writes.length, 1);
    await ui.accounts([account("a", { updatedAt: "before" })]);
    assert.equal(ui.writes.length, 1);
    ui.allowBinding(); await ui.accounts([account("a", { updatedAt: "after" })]);
    await ui.until(() => ui.hook.ready && !ui.hook.issue);
    assert.equal(ui.hook.issue, undefined); assert.equal(ui.hook.ready, true); assert.equal(ui.writes.length, 2);
  } finally { await ui.cleanup(); }
});

test("only the visible opening context shares a page; split order and focus do not change membership", () => {
  for (const scope of ["a", "b"])
    assert.deepEqual(visibleWidgetSessionIDs(scope, { session: "a", split: "b" }), ["a", "b"]);
  assert.deepEqual(visibleWidgetSessionIDs("a", { session: "a" }), ["a"]);
  for (const [scope, route] of [["library", { session: "a", split: "b" }], ["c", { session: "a", split: "b" }], ["a", { session: "a", split: "b", view: "studio" }]] as const)
    assert.deepEqual(visibleWidgetSessionIDs(scope, route), []);
});

test("split access shares one target and queue, retains caller identity, revokes queued work on leaving", async t => {
  const target = { targetID: "split", sessionID: "a", itemID: "song", revisionHash: "hash", bindingVersion: 1, title: "Music" };
  const callers: string[] = [];
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  t.after(registerWidgetTarget(target, () => true, async (_, session, actor) => {
    assert.equal(actor, undefined, "host connection must not synthesize a business participant");
    callers.push(session);
    await pending;
    return session;
  }));
  const disconnect = registerWidgetPageSessions("song", "a", ["a", "b"]);
  t.after(disconnect);
  assert.equal(listWidgetTargets("a")[0].targetID, listWidgetTargets("b")[0].targetID);
  assert.deepEqual(listWidgetTargets("c"), []);
  const op = { action: "observe" as const, include: ["interfaces" as const] };
  const first = runWidgetInteraction("a", "split", op, async () => {});
  await new Promise(resolve => setTimeout(resolve, 0));
  const second = assert.rejects(runWidgetInteraction("b", "split", op, async () => {}), /unavailable/);
  disconnect();
  finish();
  assert.equal(await first, "a");
  await second;
  assert.deepEqual(callers, ["a"]);
  assert.deepEqual(listWidgetTargets("b"), []);
  t.after(registerWidgetPageSessions("song", "different-page", ["b"]));
  assert.deepEqual(listWidgetTargets("b"), [], "another instance of the same widget has separate grants");
});
