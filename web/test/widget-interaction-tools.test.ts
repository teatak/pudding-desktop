import test from "node:test";
import assert from "node:assert/strict";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { createWidgetInteractionTools } = await server.ssrLoadModule(
  "/src/mcp/widgetInteractionTools.ts",
);
const { registerWidgetTarget, WidgetInteractionError } = await server.ssrLoadModule(
  "/src/studio/interactionRuntime.ts",
);
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const tools = createWidgetInteractionTools("test-token");
const { registerWidgetPageSessions } = await server.ssrLoadModule("/src/studio/widgetConnections.ts");
const call = (name: string, input: unknown) =>
  tools.find((tool: { name: string }) => tool.name === name).handler(input);

const member = { id: "participant", sessionID: "member", name: "Member" };
const runSnapshot = (targetID: string) => ({
  id: "run", itemID: "widget", title: "Widget", targetID,
  revisionHash: "a".repeat(64), bindingVersion: 1,
  participants: [member], status: "running", receipts: [],
});
const sessionSnapshot = (id: string) => ({
  id, title: id, provider: "mock", model: "mock", activeMode: "chat", modeLease: "none",
  pinned: false, pinnedOrder: 0, createdAt: "", updatedAt: "", lastActivityAt: "",
  running: false, approvalMode: "auto", backgroundProcessCount: 0,
});

test("discovery reports an owned initializing page without exposing it to other sessions", async t => {
  const { registerWidgetInspector } = await server.ssrLoadModule('/src/studio/runtime.ts');
  t.after(registerWidgetInspector('loading:hash:1', async () => ({}), () => true, () => false, 'owner', {
    state: () => ({ targetID: 'loading-target', interactive: true }), reload: () => {},
  }));
  const own = JSON.parse((await call('widget_targets', { _pudding_session_id: 'owner' })).content[0].text);
  assert.deepEqual(own.targets, []);
  assert.equal(own.unavailable[0].status, 'initializing');
  assert.equal(own.unavailable[0].itemID, 'loading');
  assert.deepEqual(JSON.parse((await call('widget_targets', { _pudding_session_id: 'other' })).content[0].text), { targets: [] });
});

test("discovery explains a visible ordinary page's failed validation instead of silently omitting it", async t => {
  const entry = { targetID: 'mismatch', sessionID: 'owner', itemID: 'edited', revisionHash: 'new-source', bindingVersion: 1, title: 'Edited widget' };
  t.after(registerWidgetPageSessions('edited', 'owner', ['owner']));
  t.after(registerWidgetTarget(entry, () => true, async () => { throw new Error('must not execute'); }));
  t.mock.method(globalThis, 'fetch', async (url: unknown) => String(url).endsWith('/authorize')
    ? Response.json({ error: 'page revision mismatch' }, { status: 409 })
    : Response.json(sessionSnapshot('owner')));
  const result = JSON.parse((await call('widget_targets', { _pudding_session_id: 'owner' })).content[0].text);
  assert.deepEqual(result.targets, []);
  assert.equal(result.unavailable[0].targetID, entry.targetID);
  assert.equal(result.unavailable[0].status, 'unavailable');
  assert.match(result.unavailable[0].message, /revision mismatch/);
  assert.ok(result.unavailable[0].code);
});

test("host page access needs no second mount, validates Core and never bypasses a widget-managed run", async t => {
  const target = { targetID: "host-shared", sessionID: "opener", itemID: "song", revisionHash: "hash", bindingVersion: 1, title: "Song" };
  const { bindWidgetTarget } = await server.ssrLoadModule("/src/studio/interactionRuntime.ts");
  const calls: string[] = [];
  let archived = false;
  t.after(registerWidgetPageSessions("song", "opener", ["opener", "member"]));
  t.after(registerWidgetTarget(target, () => true, async (_op: unknown, session: string) => { calls.push(session); return {}; }));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    assert.ok(!url.includes("/mounts"), "shared access must not need or create a second mount");
    const data = url.endsWith("/authorize") ? { authorized: true }
      : url.includes("/widget-runs/") ? { ...runSnapshot(target.targetID), participants: [{ ...member, sessionID: "opener" }] }
      : url.includes("/sessions/") ? { ...sessionSnapshot("member"), archivedAt: archived ? "2026-10-22" : undefined }
      : { id: "song", kind: "widget", name: "Song", icon: "", iconColor: "", revision: 1, bindingVersion: 1, createdAt: "", updatedAt: "", bindings: {}, activeRevision: "hash", headRevision: "hash", deleted: false };
    return new Response(JSON.stringify(data));
  }) as typeof globalThis.fetch;
  const args = { _pudding_session_id: "member", targetID: target.targetID };
  await call("widget_observe", args);
  assert.deepEqual(calls, ["member"]);
  archived = true;
  await assert.rejects(call("widget_observe", args), /archived/);
  archived = false;
  bindWidgetTarget(target.targetID, "run");
  await assert.rejects(call("widget_observe", args), /not available/);
  const [notice] = JSON.parse((await call("widget_targets", { _pudding_session_id: "member" })).content[0].text).targets;
  assert.equal(notice.status, "participation_required");
  assert.equal(notice.participants, undefined, "discovery must not disclose participant or game state");
  assert.deepEqual(calls, ["member"], "a visible outsider never gets a game identity or invokes a business action");
});

test("observe defaults to text/interfaces and validates explicit sections before execution", async (t) => {
  const schema = tools.find((tool: {name: string}) => tool.name === "widget_observe").inputSchema;
  assert.deepEqual(schema.required, ["targetID"], "defaults must remain optional in the model-facing input schema");
  assert.equal(schema.additionalProperties, false);
  const operations: unknown[] = [];
  t.after(registerWidgetTarget(
    { targetID: "selective", runID: "run", sessionID: "owner", itemID: "widget", revisionHash: "hash", bindingVersion: 1, title: "Widget" },
    () => true,
    async (operation: unknown) => { operations.push(operation); return { stateVersion: 4 }; },
  ));
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    return new Response(JSON.stringify(url.endsWith("/widget-runs/run")
      ? runSnapshot("selective") : url.endsWith("/authorize") ? member : sessionSnapshot("member")));
  }) as typeof globalThis.fetch;
  const args = { _pudding_session_id: "member", targetID: "selective" };
  const result = await call("widget_observe", args);
  assert.equal(result.content.length, 1);
  assert.deepEqual(operations[0], { action: "observe", include: ["text", "interfaces"], offset: undefined });
  for (const include of [["interfaces"], ["text"], ["controls"], ["screenshot"], ["text", "interfaces", "controls", "screenshot"]]) {
    await call("widget_observe", { ...args, include });
    assert.deepEqual(operations.at(-1), { action: "observe", include, offset: undefined });
  }
  await call("widget_observe", { ...args, include: ["controls"], offset: 100 });
  assert.deepEqual(operations.at(-1), { action: "observe", include: ["controls"], offset: 100 });
  const count = operations.length;
  for (const extra of [{ include: [] }, { include: ["html"] }, { offset: 0 }, { include: ["interfaces"], offset: 100 }, { include: ["controls"], offset: -1 }]) {
    await assert.rejects(call("widget_observe", { ...args, ...extra }));
  }
  assert.equal(operations.length, count);
});

test("withdrawn notifications remain actor context while participants can observe and read the current outcome", async t => {
  const current = {
    ...runSnapshot("finished-board"),
    receipts: [{
      id: "move-5", audience: { kind: "all" }, delivery: "request-action",
      topic: "move", message: "Your move", seq: 1, stateVersion: 9,
      deliveries: [{ participantID: member.id, status: "running", attempt: 1, active: false }],
    }],
  };
  const operations: unknown[] = [];
  const outcome = { phase: "finished", winner: "White", resignation: { color: "Black" } };
  t.after(registerWidgetTarget(
    { targetID: current.targetID, runID: current.id, sessionID: "library", itemID: current.itemID, revisionHash: current.revisionHash, bindingVersion: 1, title: current.title },
    () => true,
    async (operation: { action: string }, sessionID: string, actor: unknown) => {
      assert.equal(sessionID, "member");
      assert.deepEqual(actor, { participantID: member.id, runID: "run", notificationID: "move-5" });
      operations.push(operation);
      return operation.action === "observe"
        ? { stateVersion: 10, instructions: "Game rules", interfaces: [], page: { text: "White won; Black resigned." } }
        : { stateVersion: 10, result: outcome };
    },
  ));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/authorize")) {
      assert.deepEqual(JSON.parse(String(init?.body)), { notificationID: "move-5" });
      return new Response(JSON.stringify(member));
    }
    return new Response(JSON.stringify(url.endsWith("/widget-runs/run") ? current : sessionSnapshot("member")));
  }) as typeof globalThis.fetch;
  const args = { _pudding_session_id: "member", targetID: current.targetID,
    _pudding_widget_request: { runID: "run", notificationID: "move-5" } };
  const observed = JSON.parse((await call("widget_observe", args)).content[0].text);
  assert.equal(observed.stateVersion, 10);
  assert.match(observed.page.text, /Black resigned/);
  const read = JSON.parse((await call("widget_invoke", {
    ...args, name: "readBoard", input: {}, expectedStateVersion: observed.stateVersion,
  })).content[0].text);
  assert.deepEqual(read.result, outcome);
  assert.equal(read.stateVersion, 10);
  assert.equal(operations.length, 2);
});

test("restored targets remain discoverable only to connected sessions while all execution stays paused", async (t) => {
  const run = { ...runSnapshot("restored"), status: "paused", reason: "restored" };
  let executed = 0, archived = false;
  t.after(registerWidgetTarget(
    { targetID: run.targetID, runID: run.id, sessionID: "owner", itemID: run.itemID, revisionHash: run.revisionHash, bindingVersion: 1, title: run.title },
    () => true,
    async () => { executed++; return { stateVersion: 19 }; },
  ));
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  const requests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(`${init?.method || "GET"} ${url}`);
    if (url.endsWith("/authorize")) {
      return new Response(JSON.stringify(run.status === "running" ? member : { error: "run_paused" }), { status: run.status === "running" ? 200 : 400 });
    }
    const value = url.endsWith("/widget-runs/run") ? run : { ...sessionSnapshot(url.split("/").at(-1)!), ...(archived ? { archivedAt: "2026-10-09T00:00:00Z" } : {}) };
    return new Response(JSON.stringify(value));
  }) as typeof globalThis.fetch;
  const discover = async (id = "member") => JSON.parse((await call("widget_targets", {
    _pudding_session_id: id,
    // An old notification may discover the restored page, but cannot act on it.
    _pudding_widget_request: { runID: "old-run", notificationID: "old-notice" },
  })).content[0].text).targets;
  const [target] = await discover();
  assert.equal(target?.status, "paused");
  assert.equal(target.reason, "restored");
  assert.match(target.message, /saved page state.*restored/i);
  assert.match(target.nextStep, /user.*continue/i);
  assert.equal(requests.some((r) => r.startsWith("POST")), false, "discovery never authorizes execution or resumes the page");
  run.reason = "";
  assert.equal((await discover())[0].reason, undefined);
  assert.match((await discover())[0].message, /not been closed or reset/);
  run.reason = "restored";
  assert.deepEqual(await discover("outsider"), []);
  assert.deepEqual(await discover("owner"), [], "hosting the page does not grant shared-run membership");
  archived = true;
  assert.deepEqual(await discover(), []);
  archived = false;
  for (const [name, args] of [
    ["widget_observe", {}], ["widget_click", { selector: "#resume" }],
    ["widget_type", { selector: "input", text: "x" }], ["widget_scroll", { deltaY: 10 }],
    ["widget_invoke", { name: "readBoard", input: {}, expectedStateVersion: 19 }],
  ] as const) {
    const result = await call(name, { _pudding_session_id: "member", targetID: run.targetID, ...args });
    assert.equal(result.isError, true);
    const payload = JSON.parse(result.content[0].text);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, "widget_interaction_paused");
    assert.equal(payload.error.executed, false);
  }
  assert.equal(executed, 0);
  run.status = "running";
  run.reason = "";
  assert.equal((await discover())[0].status, "running");
  await assert.rejects(call("widget_observe", { _pudding_session_id: "member", targetID: run.targetID, _pudding_widget_request: { runID: "old-run", notificationID: "old-notice" } }), /another widget run/);
  await call("widget_observe", { _pudding_session_id: "member", targetID: run.targetID });
  assert.equal(executed, 1);
  run.participants = [];
  assert.deepEqual(await discover(), []);
  run.participants = [member];
  run.targetID = "replaced-again";
  assert.deepEqual(await discover(), [], "stale renderer registrations cannot advertise a replaced target");
});

test("widget failures retain explicit status and conflict details in model-visible MCP text", async (t) => {
  const conflict = {
    code: "widget_state_conflict",
    message: "Page state changed; this invocation was not executed. Observe before acting again.",
    executed: false,
    expectedStateVersion: 1,
    actualStateVersion: 3,
  };
  let failure: unknown = conflict;
  t.after(registerWidgetTarget(
    { targetID: "conflict", runID: "run", sessionID: "owner", itemID: "widget", revisionHash: "hash", bindingVersion: 1, title: "Widget" },
    () => true,
    async () => { throw new WidgetInteractionError(failure); },
  ));
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    return new Response(JSON.stringify(url.endsWith("/widget-runs/run")
      ? runSnapshot("conflict")
      : url.endsWith("/authorize") ? member : sessionSnapshot("member")));
  }) as typeof globalThis.fetch;
  const input = { _pudding_session_id: "member", targetID: "conflict", name: "joinSeat", input: { role: "Black" }, expectedStateVersion: 1 };
  const result = await call("widget_invoke", input);
  assert.equal(result.isError, true);
  // Providers that send only the text must still receive the failure marker and versions.
  assert.deepEqual(JSON.parse(result.content[0].text), { ok: false, error: conflict });
  failure = { code: "widget_interaction_failed", message: "Failed after saving" };
  const failed = await call("widget_invoke", input);
  assert.equal(failed.isError, true);
  assert.deepEqual(JSON.parse(failed.content[0].text), { ok: false, error: failure });
  assert.throws(() => new WidgetInteractionError({ ...conflict, actualStateVersion: "3" }));
});

test("session identity is private, required, and cannot be replaced by a public tool argument", async () => {
  for (const tool of tools) {
    assert.equal(tool.inputSchema.properties._pudding_session_id, undefined);
    await assert.rejects(tool.handler({}), /_pudding_session_id/);
  }
  await assert.rejects(
    call("widget_targets", { _pudding_session_id: "a", sessionID: "b" }),
    /Unrecognized/,
  );
  await assert.rejects(
    call("widget_click", { _pudding_session_id: "a", targetID: "t" }),
    /selector/,
  );
});

test("tools retain pinned source authority across upgrades and reject closed or switched pages", async (t) => {
  let executed = 0,
    visible = true,
    activeRevision = "revision",
    authorized = true;
  const target = {
    targetID: "t",
    sessionID: "a",
    itemID: "widget",
    revisionHash: "revision",
    bindingVersion: 1,
    title: "Tasks",
  };
  const unregister = registerWidgetTarget(
    target,
    () => true,
    async () => {
      executed++;
    },
  );
  t.after(unregister);
  const fetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetch;
  });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/pages/authorize"))
      return new Response(
        JSON.stringify(
          authorized ? { authorized: true } : { error: "studio_item_conflict" },
        ),
        { status: authorized ? 200 : 409 },
      );
    const value = url.endsWith("/mounts")
      ? {
          items: [
            {
              id: "mount",
              sessionID: "a",
              kind: "widget",
              itemID: "widget",
              revision: 1,
              visible,
              createdAt: "",
              updatedAt: "",
            },
          ],
        }
      : {
          id: "widget",
          kind: "widget",
          name: "Tasks",
          revision: 1,
          headRevision: "revision",
          activeRevision,
          bindings: {},
          bindingVersion: 1,
          deleted: false,
          createdAt: "",
          updatedAt: "",
        };
    return new Response(JSON.stringify(value), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
  const args = { _pudding_session_id: "a", targetID: "t", selector: "button" };
  visible = false;
  await assert.rejects(call("widget_click", args), /not opened/);
  visible = true;
  activeRevision = "changed";
  await call("widget_click", args);
  assert.equal(executed, 1);
  authorized = false;
  await assert.rejects(call("widget_click", args), /studio_item_conflict/);
  assert.equal(executed, 1);
});

test("new tools have labels in all supported locales", () => {
  for (const key of [
    "Targets",
    "Observe",
    "Click",
    "Type",
    "Scroll",
    "Invoke",
  ]) {
    for (const locale of ["zh-CN", "zh-TW", "en"]) {
      const name = "transcript.toolWidget" + key;
      assert.notEqual(translate(name, locale), name);
    }
  }
});

test("shared targets authorize each session and validate the scheduler request before executing", async (t) => {
  const calls: unknown[] = [];
  const unregister = registerWidgetTarget(
    {
      targetID: "shared",
      runID: "run",
      sessionID: "owner",
      itemID: "widget",
      revisionHash: "hash",
      bindingVersion: 1,
      title: "Shared",
    },
    () => true,
    async (_operation: unknown, sessionID: string, actor: unknown) => {
      calls.push({ sessionID, actor });
      return { ok: true };
    },
  );
  t.after(unregister);
  const fetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetch;
  });
  let active = true;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/widget-runs/run")) return new Response(JSON.stringify(runSnapshot("shared")));
    if (!url.endsWith("/authorize")) return new Response(JSON.stringify(sessionSnapshot(url.split("/").at(-1)!)));
    const body = JSON.parse(String(init?.body));
    const ok =
      url.includes("/sessions/member/") && (!body.notificationID || active);
    return new Response(
      JSON.stringify(
        ok
          ? {
              id: "participant",
              sessionID: "member",
              name: "Member",
            }
          : { error: "request_revoked" },
      ),
      {
        status: ok ? 200 : 400,
        headers: { "content-type": "application/json" },
      },
    );
  }) as typeof globalThis.fetch;
  assert.deepEqual(
    JSON.parse(
      (await call("widget_targets", { _pudding_session_id: "outsider" }))
        .content[0].text,
    ).targets,
    [],
  );
  const args = {
    _pudding_session_id: "member",
    _pudding_widget_request: { runID: "run", notificationID: "request" },
    targetID: "shared",
    selector: "button",
  };
  await call("widget_click", args);
  assert.deepEqual(calls, [
    {
      sessionID: "member",
      actor: {
        participantID: "participant",
        runID: "run",
        notificationID: "request",
      },
    },
  ]);
  active = false;
  await assert.rejects(call("widget_click", args), /request_revoked/);
  await assert.rejects(
    call("widget_click", {
      ...args,
      _pudding_widget_request: { runID: "other", notificationID: "request" },
    }),
    /another widget run/,
  );
  assert.equal(calls.length, 1);
  for (const tool of tools)
    assert.equal(
      tool.inputSchema.properties._pudding_widget_request,
      undefined,
    );
});

test("Studio's selected conversation can discover and invoke its visible library widget without a conversation mount", async (t) => {
  const { registerStudioWidgetSession } = await server.ssrLoadModule('/src/studio/interactionRuntime.ts');
  const release = registerStudioWidgetSession("widget", "member");
  t.after(release);
  let executed = 0, archived = false;
  t.after(registerWidgetTarget(
    { targetID: "studio-page", sessionID: "library", itemID: "widget", revisionHash: "a".repeat(64), bindingVersion: 1, title: "Widget" },
    () => true, async () => { executed++; return { stateVersion: 1 }; },
  ));
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/sessions/member')) return new Response(JSON.stringify({ ...sessionSnapshot('member'), ...(archived ? { archivedAt: '2026-10-19T00:00:00Z' } : {}) }));
    if (url.endsWith('/authorize')) return new Response('{"authorized":true}');
    if (url.endsWith('/studio/items/widget')) return new Response(JSON.stringify({
      id: 'widget', kind: 'widget', name: 'Widget', icon: '', revision: 1, bindingVersion: 1, bindings: {}, deleted: false,
      activeRevision: 'a'.repeat(64), headRevision: 'a'.repeat(64), createdAt: '', updatedAt: '',
    }));
    throw new Error('Unexpected request: ' + url);
  }) as typeof globalThis.fetch;
  const discover = async (id = 'member') => JSON.parse((await call('widget_targets', { _pudding_session_id: id })).content[0].text).targets;
  assert.equal((await discover()).length, 1);
  assert.deepEqual(await discover('outsider'), []);
  await call('widget_invoke', { _pudding_session_id: 'member', targetID: 'studio-page', name: 'listBoard', input: {}, expectedStateVersion: 0 });
  assert.equal(executed, 1);
  archived = true;
  assert.deepEqual(await discover(), []);
  await assert.rejects(call('widget_observe', { _pudding_session_id: 'member', targetID: 'studio-page' }), /archived/);
  archived = false;
  release();
  assert.deepEqual(await discover(), []);
});
