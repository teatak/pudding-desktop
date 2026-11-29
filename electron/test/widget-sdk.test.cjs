const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { transformSync } = require("../../web/node_modules/esbuild");
const { sdkSource } = require("../widget-sdk.cjs");

// Execute the shipped SDK in fresh page contexts; only host transport and React are mocked.
function page(snapshot = { version: 0, data: {} }, automaticWrites = true, connectImmediately = true, capabilities, timers) {
  const events = new Map(),
    sent = [],
    effects = [],
    invalidations = [];
  const port = {
    start() {},
    postMessage(message) {
      if (message.method === "stateWrite" && automaticWrites) {
        queueMicrotask(() => {
          snapshot = {
            version: snapshot.version + 1,
            data: JSON.parse(JSON.stringify(message.params.data)),
          };
          port.onmessage({ data: { id: message.id, data: snapshot } });
        });
      } else sent.push(message);
    },
  };
  const context = vm.createContext({
    document: {
      documentElement: {},
      getElementById: () => ({
        textContent: JSON.stringify({ state: snapshot, run: null, locale: "zh-CN", capabilities }),
        remove() {},
      }),
    },
    module: { exports: {} },
    window: {},
    setTimeout: timers?.setTimeout || setTimeout,
    clearTimeout: timers?.clearTimeout || clearTimeout,
    DOMException,
    AbortController,
    requestAnimationFrame: (callback) => queueMicrotask(callback),
    crypto: require("node:crypto").webcrypto,
    addEventListener(name, handler) {
      events.set(name, handler);
    },
    require(name) {
      if (name === "zod") return require("../../web/node_modules/zod");
      if (name === "react")
        return {
          useEffect: (fn) => effects.push(fn()),
          useSyncExternalStore: (_subscribe, get) => get(),
        };
      if (name === "@tanstack/react-query")
        return {
          useQuery: (options) => options,
          useQueryClient: () => ({
            invalidateQueries: (input) => invalidations.push(input),
          }),
        };
      throw new Error(name);
    },
  });
  vm.runInContext(transformSync(sdkSource, { format: "cjs" }).code, context);
  const connect = (visible = true) => events.get("message")({
    source: context.window,
    data: { type: "pudding-widget-connect", visible },
    ports: [port],
  });
  if (connectImmediately) connect();
  return { ...context.module.exports, port, sent, effects, invalidations, context, events, connect };
}
const json = (value) => JSON.parse(JSON.stringify(value));

test("widget instructions are optional, local to each page and update without changing business state", async () => {
  const a = page({version:4,data:{completed:false}}), b = page();
  let sequence = 0;
  const describe = async guest => {
    const id = `describe-${++sequence}`;
    await guest.port.onmessage({data:{type:"interaction",action:"describe",id}});
    await new Promise(resolve => setImmediate(resolve));
    return json(guest.sent.find(message => message.id === id).data);
  };
  assert.equal((await describe(a)).instructions, "");
  a.pudding.setInstructions("Review the items assigned to your role. Finish when all are reviewed.");
  b.pudding.setInstructions("Vote once for a proposal; results appear after all participants vote.");
  assert.match((await describe(a)).instructions, /^Review/);
  assert.match((await describe(b)).instructions, /^Vote/);
  for (const value of [null, {}, 42, "x".repeat(12001)]) {
    assert.throws(() => a.pudding.setInstructions(value), /instructions must be a string/);
  }
  assert.match((await describe(a)).instructions, /^Review/, "invalid updates preserve the prior instructions");
  a.pudding.setInstructions("检查分配给自己的条目，全部检查完毕后结束。");
  assert.match((await describe(a)).instructions, /^检查/);
  assert.deepEqual(json(a.pudding.state.read()), {version:4,data:{completed:false}});
  a.pudding.setInstructions("");
  assert.equal((await describe(a)).instructions, "");
  assert.match((await describe(b)).instructions, /^Vote/);
  assert.equal((await describe(page())).instructions, "", "new pages do not inherit another instance's instructions");
});

test("candidate changes notify subscribers without changing the board or run", async () => {
  const guest = page({version:4,data:{stones:["H8"]}});
  let changes = 0;
  const stop = guest.pudding.interaction.onCandidatesChanged(() => changes++);
  guest.port.onmessage({data:{type:"interactionCandidatesChanged"}});
  assert.equal(changes,1);
  assert.deepEqual(json(guest.pudding.state.read()),{version:4,data:{stones:["H8"]}});
  stop();
  guest.port.onmessage({data:{type:"interactionCandidatesChanged"}});
  assert.equal(changes,1);
  const removal = guest.pudding.interaction.removeCandidate({id:"external-a"});
  await new Promise(resolve => setImmediate(resolve));
  const message = guest.sent.find(message=>message.method==="interactionRemoveCandidate");
  assert.deepEqual(json(message.params),{id:"external-a"});
  guest.port.onmessage({data:{id:message.id,data:null}});
  assert.equal(await removal,null);
});

test("clipboard SDK awaits the isolated write-only bridge and propagates denial", async () => {
  const guest = page();
  const writes = [];
  guest.context.puddingClipboard = { writeText: async text => { writes.push(text); } };
  await guest.pudding.clipboard.writeText("original error details");
  assert.deepEqual(writes, ["original error details"]);
  assert.deepEqual(Object.keys(guest.pudding.clipboard), ["writeText"]);
  guest.context.puddingClipboard.writeText = async () => { throw new Error("permission_denied: clipboard.write"); };
  await assert.rejects(guest.pudding.clipboard.writeText("not copied"), /permission_denied/);
  assert.equal(guest.sent.length, 0, "clipboard text is not routed through widget RPC or storage");
});

test("system notification SDK supports older hosts and preserves explicit delivery results", async () => {
  const guest = page();
  assert.equal(guest.pudding.capabilities.systemNotifications, false);
  assert.deepEqual(json(await guest.pudding.notifications.show({title:"Done"})), {shown:false,reason:"unavailable"});
  const calls = [];
  guest.context.puddingNotifications = {
    getPermission: async () => "prompt",
    requestPermission: async () => "granted",
    show: async input => { calls.push(input); return {shown:false,reason:"rate_limited"}; },
  };
  assert.equal(await guest.pudding.notifications.getPermission(), "prompt");
  assert.equal(await guest.pudding.notifications.requestPermission(), "granted");
  assert.deepEqual(await guest.pudding.notifications.show({title:"Done",tag:"task"}), {shown:false,reason:"rate_limited"});
  assert.deepEqual(calls, [{title:"Done",tag:"task"}]);
  assert.equal(guest.sent.length, 0, "system notifications do not send model notifications or widget RPC");
});

test("file-export capabilities come from the host and default to unsupported for older hosts", () => {
  assert.equal(page().pudding.capabilities.binaryFileExport, false);
  assert.equal(page(undefined, true, true, { binaryFileExport: false }).pudding.capabilities.binaryFileExport, false);
  assert.equal(page(undefined, true, true, { binaryFileExport: "true" }).pudding.capabilities.binaryFileExport, false);
  const guest = page(undefined, true, true, { binaryFileExport: true });
  assert.equal(guest.pudding.capabilities.binaryFileExport, true);
  assert.equal(Object.isFrozen(guest.pudding.capabilities), true);
  assert.equal(guest.sent.length, 0, "capability detection needs no host request or file dialog");
});

test("inspection waits for fonts and image decoding without depending on animation frames", async () => {
  const guest = page();
  let fontsReady, imageReady, startedDecode;
  const fonts = new Promise(resolve => { fontsReady = resolve; });
  const image = new Promise(resolve => { imageReady = resolve; });
  const decodeStarted = new Promise(resolve => { startedDecode = resolve; });
  let decoding = false;
  Object.assign(guest.context.document, {
    fonts: { ready: fonts },
    images: [{ decode: () => { decoding = true; startedDecode(); return image; } }],
    body: { innerText: "Rendered tasks" },
    documentElement: { clientWidth: 1280, clientHeight: 720, scrollWidth: 1280 },
    querySelectorAll: () => [],
  });
  guest.context.requestAnimationFrame = () => assert.fail("background frames are not a readiness signal");
  const inspection = guest.port.onmessage({ data: { type: "inspect", id: "inspect" } });
  assert.equal(decoding, false);
  assert.equal(guest.sent.length, 0);
  fontsReady();
  await decodeStarted;
  assert.equal(decoding, true);
  assert.equal(guest.sent.length, 0);
  imageReady();
  await inspection;
  assert.deepEqual(json(guest.sent), [{
    type: "inspection", id: "inspect", text: "Rendered tasks", controls: [], errors: [],
    layout: { viewportWidth: 1280, viewportHeight: 720, documentWidth: 1280, horizontalOverflow: false },
  }]);
});

test("page state hydrates before module code and acknowledges only committed writes", async () => {
  const first = page(),
    second = page();
  const state = first.pudding.state;
  const input = { form: { step: 2 }, votes: ["yes"] };
  let changes = 0;
  const unsubscribe = state.subscribe(() => changes++);
  const saved = await state.write({ expectedVersion: 0, data: input });
  input.form.step = 99;
  assert.deepEqual(json(saved), {
    version: 1,
    data: { form: { step: 2 }, votes: ["yes"] },
  });
  assert.equal(Object.isFrozen(saved.data.form), true);
  assert.equal(state.read(), saved);
  await assert.rejects(state.write({ expectedVersion: 0, data: {} }), {
    code: "widget_state_conflict",
  });
  assert.equal(state.read(), saved);
  assert.equal(changes, 1);
  unsubscribe();
  await state.write({ expectedVersion: 1, data: { step: 3 } });
  assert.equal(changes, 1);
  assert.deepEqual(json(second.pudding.state.read()), { version: 0, data: {} });
  assert.deepEqual(json(page().pudding.state.read()), { version: 0, data: {} });
  assert.deepEqual(
    json(page(saved).pudding.state.read()),
    json(saved),
    "a replacement guest hydrates the committed snapshot",
  );
});

test("storage uses host transport, preserves conflict errors and invalidates query on notification", async () => {
  const guest = page();
  const read = guest.pudding.storage.read();
  await Promise.resolve();
  const request = guest.sent.shift();
  assert.equal(request.method, "storageRead");
  assert.deepEqual(json(request.params), {});
  await guest.port.onmessage({
    data: {
      id: request.id,
      data: { version: 5, data: { tasks: ["Prepare agenda"] } },
    },
  });
  const snapshot = await read;
  assert.equal(snapshot.version, 5);
  const write = guest.pudding.storage.write({
    expectedVersion: snapshot.version,
    data: { tasks: [] },
  });
  await Promise.resolve();
  const mutation = guest.sent.shift();
  assert.equal(mutation.method, "storageWrite");
  assert.deepEqual(json(mutation.params), {
    expectedVersion: 5,
    data: { tasks: [] },
  });
  const rejected = assert.rejects(write, { code: "widget_data_conflict" });
  await guest.port.onmessage({
    data: {
      id: mutation.id,
      error: { code: "widget_data_conflict", message: "Data changed" },
    },
  });
  await rejected;
  assert.equal(guest.sent.length, 0, "a rejected write is not blindly retried");
  let changes = 0;
  const unsubscribe = guest.pudding.storage.subscribe(() => changes++);
  const query = guest.useStorage();
  assert.equal(query.enabled, true);
  await guest.port.onmessage({ data: { type: "storageChanged" } });
  assert.equal(changes, 1);
  assert.deepEqual(json(guest.invalidations), [
    { queryKey: ["pudding-storage"] },
  ]);
  unsubscribe();
  guest.effects.forEach((cleanup) => cleanup());
  await guest.port.onmessage({ data: { type: "storageChanged" } });
  assert.equal(changes, 1);
  await guest.port.onmessage({ data: { type: "visibility", visible: false } });
  const hidden = guest.useStorage();
  assert.equal(hidden.enabled, false);
  assert.equal(hidden.refetchInterval, false);
});

test("optional interfaces discover schemas, validate input, check page version and pass trusted invocation context", async () => {
  const { z } = require("../../web/node_modules/zod");
  const guest = page();
  const contexts = [];
  // Both UI and interface use this same operation.
  const add = ({ title }, context) => {
    contexts.push(context);
    const old = guest.pudding.state.read();
    return guest.pudding.state.write({
      expectedVersion: old.version,
      data: { tasks: [...(old.data.tasks || []), title] },
    });
  };
  const definition = {
    name: "addTodo",
    description: "Add a task",
    input: z.object({ title: z.string().min(1) }).strict(),
    run: add,
  };
  const unregister = guest.pudding.defineInterface(definition);
  assert.throws(() => guest.pudding.defineInterface(definition), /Duplicate/);
  await guest.port.onmessage({
    data: { type: "interaction", action: "describe", id: "describe" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  const described = guest.sent.shift().data;
  assert.equal(
    described.interfaces[0].inputSchema.properties.title.type,
    "string",
  );
  assert.equal(described.stateVersion, 0);
  const invoke = async (input, version) => {
    guest.port.onmessage({
      data: {
        type: "interaction",
        action: "invoke",
        name: "addTodo",
        id: "invoke",
        sessionID: "trusted-session",
        expectedStateVersion: version,
        input,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    return guest.sent.shift();
  };
  assert.match((await invoke({ title: "" }, 0)).error.message, /title.*字符串.*≥ 1/);
  assert.equal(contexts.length, 0);
  assert.match(
    (await invoke({ title: "Unsafe", sessionID: "forged" }, 0)).error.message,
    /不支持的字段: sessionID/,
  );
  const result = await invoke({ title: "Review" }, 0);
  assert.deepEqual(json(result.data.result.data), { tasks: ["Review"] });
  assert.equal(contexts[0].sessionID, "trusted-session");
  assert.equal(contexts[0].callID, "invoke");
  assert.equal(contexts[0].signal.aborted, false);
  await add({ title: "Page action" }, {});
  const conflict = json((await invoke({ title: "Outdated" }, 1)).error);
  assert.equal(conflict.code, "widget_state_conflict");
  assert.equal(conflict.executed, false);
  assert.equal(conflict.expectedStateVersion, 1);
  assert.equal(conflict.actualStateVersion, 2);
  assert.match(conflict.message, /rejected before the interface ran/);
  assert.equal(contexts.length, 2, "a stale invocation never enters the handler");
  assert.deepEqual(json(guest.pudding.state.read().data), {
    tasks: ["Review", "Page action"],
  });
  unregister();
  assert.match(
    (await invoke({ title: "Gone" }, 2)).error.message,
    /Unknown widget interface/,
  );
});

test("a handler failure after a write does not claim the operation was never executed", async () => {
  const { z } = require("../../web/node_modules/zod");
  const guest = page();
  guest.pudding.defineInterface({
    name: "saveThenFail",
    description: "Save before failing",
    input: z.object({}),
    run: async () => {
      await guest.pudding.state.write({ expectedVersion: 0, data: { saved: true } });
      throw new Error("Failed after saving");
    },
  });
  await guest.port.onmessage({
    data: { type: "interaction", action: "invoke", name: "saveThenFail", id: "failure", input: {}, expectedStateVersion: 0 },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(json(guest.sent.at(-1).error), {
    code: "widget_interaction_failed",
    message: "Failed after saving",
  });
  assert.deepEqual(json(guest.pudding.state.read()), { version: 1, data: { saved: true } });
});

test("interface cancellation aborts the handler signal and suppresses late results", async () => {
  const { z } = require("../../web/node_modules/zod");
  const guest = page();
  let context, finish;
  guest.pudding.defineInterface({
    name: "wait",
    description: "Wait",
    input: z.object({}),
    run: (_, ctx) => {
      context = ctx;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  guest.port.onmessage({
    data: {
      type: "interaction",
      action: "invoke",
      name: "wait",
      id: "cancelled",
      sessionID: "session",
      expectedStateVersion: 0,
      input: {},
    },
  });
  await guest.port.onmessage({
    data: { type: "cancelInteraction", id: "cancelled" },
  });
  assert.equal(context.signal.aborted, true);
  finish("late");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(guest.sent.length, 0);
});

test("notifications use host-assigned participants and capture page version", async () => {
  const guest = page();
  let changes = 0;
  guest.pudding.interaction.subscribe(() => changes++);
  const run = {
    id: "run",
    status: "running",
    participants: [{ id: "p", kind: "session" }],
    receipts: [],
  };
  await guest.port.onmessage({ data: { type: "runContext", run } });
  assert.equal(changes, 1);
  assert.equal(guest.pudding.interaction.read().participants[0].id, "p");
  assert.equal(
    Object.isFrozen(guest.pudding.interaction.read().participants),
    true,
  );
  await guest.pudding.state.write({
    expectedVersion: 0,
    data: { draft: "ready" },
  });
  const intent = {
    id: "review",
    audience: { kind: "selected", participantIDs: ["p"] },
    delivery: "request-action",
    topic: "review",
    message: "Review the draft",
  };
  const result = guest.pudding.interaction.notify(intent);
  await Promise.resolve();
  const sent = guest.sent.shift();
  assert.equal(sent.method, "interactionNotify");
  assert.deepEqual(json(sent.params), {
    notification: intent,
    stateVersion: 1,
  });
  await guest.port.onmessage({ data: { id: sent.id, data: run } });
  await result;
  const clear = guest.pudding.interaction.setRequests([]);
  await Promise.resolve();
  const removed = guest.sent.shift();
  assert.equal(removed.method, "interactionRequests");
  await guest.port.onmessage({ data: { id: removed.id, data: run } });
  await clear;
});

test("shared hidden runs retain trusted actors through asynchronous page handlers", async () => {
  const guest = page();
  await guest.port.onmessage({
    data: {
      type: "runContext",
      run: { id: "run", status: "running", participants: [], receipts: [] },
    },
  });
  await guest.port.onmessage({ data: { type: "visibility", visible: false } });
  const actor = {
    runID: "run",
    participantID: "p",
    notificationID: "review",
  };
  await guest.port.onmessage({
    data: {
      type: "interaction",
      id: "begin",
      action: "beginInput",
      sessionID: "session",
      actor,
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  let release;
  let seen;
  const work = guest.pudding.interaction.handle(async (context) => {
    seen = context;
    await new Promise((resolve) => {
      release = resolve;
    });
    return context.actor.participantID;
  });
  await Promise.resolve();
  await guest.port.onmessage({
    data: { type: "interaction", id: "end", action: "endInput" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    guest.sent.some((m) => m.id === "end"),
    false,
    "host waits for the business handler",
  );
  assert.deepEqual(json(seen.actor), actor);
  assert.equal(seen.sessionID, "session");
  release();
  assert.equal(await work, "p");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(guest.sent.find((m) => m.id === "end").data.stateVersion, 0);
  await guest.port.onmessage({
    data: {
      type: "runContext",
      run: { id: "run", status: "paused", participants: [], receipts: [] },
    },
  });
  let changed = false;
  await guest.pudding.interaction.handle(() => {
    changed = true;
  });
  assert.equal(
    changed,
    true,
    "pausing model execution must not freeze human input",
  );
  await guest.port.onmessage({ data: { type: "runContext", run: null } });
  await guest.port.onmessage({
    data: { type: "interaction", id: "hidden", action: "describe" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(guest.sent.find((m) => m.id === "hidden").error.message, /hidden/);
});

test("failed page persistence stays visible and never updates the SDK cache", async () => {
  const guest = page({ version: 3, data: { board: [1] } }, false);
  const saving = guest.pudding.state.write({
    expectedVersion: 3,
    data: { board: [1, 2] },
  });
  await Promise.resolve();
  const sent = guest.sent.shift();
  assert.equal(sent.method, "stateWrite");
  assert.equal(guest.pudding.state.read().version, 3);
  const rejected = assert.rejects(saving, /disk full/);
  await guest.port.onmessage({
    data: { id: sent.id, error: { code: "save_failed", message: "disk full" } },
  });
  await rejected;
  assert.deepEqual(json(guest.pudding.state.read()), {
    version: 3,
    data: { board: [1] },
  });
  assert.equal(guest.sent.length, 0);
});
test("restored interaction resumes through an author callback without replaying previous work", async () => {
  const guest = page({ version: 8, data: { position: "saved" } });
  let calls = 0;
  guest.pudding.interaction.onResume(async () => {
    calls++;
    assert.equal(guest.pudding.state.read().data.position, "saved");
  });
  await guest.port.onmessage({
    data: {
      type: "runContext",
      run: { id: "fresh", status: "paused", participants: [], receipts: [] },
    },
  });
  assert.equal(calls, 0);
  await guest.port.onmessage({
    data: {
      type: "runContext",
      run: { id: "fresh", status: "running", participants: [], receipts: [] },
    },
  });
  await guest.port.onmessage({
    data: { type: "interaction", id: "resume", action: "resume" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(guest.sent.at(-1).error, undefined);
});

test("widget owns connection selection and human input is independent of model pause", async () => {
  const guest = page();
  for (const [method, args, expected, result] of [
    [
      "candidates",
      [],
      "interactionCandidates",
      {
        sessions: [{ id: "a", name: "A" }],
        preferredSessionIDs: ["a"],
        connectedSessionIDs: null,
        maxSessions: 15,
      },
    ],
    [
      "connect",
      [{ sessionIDs: ["a", "b", "c"] }],
      "interactionConnect",
      { id: "run" },
    ],
    ["disconnect", [], "interactionControl", null],
  ]) {
    const promise = guest.pudding.interaction[method](...args);
    await Promise.resolve();
    const sent = guest.sent.shift();
    assert.equal(sent.method, expected);
    if (method === "connect") assert.deepEqual(json(sent.params), args[0]);
    await guest.port.onmessage({ data: { id: sent.id, data: result } });
    assert.deepEqual(json(await promise), result);
  }
  await guest.port.onmessage({
    data: {
      type: "runContext",
      run: {
        id: "run",
        status: "paused",
        participants: [{ id: "human", kind: "human" }],
        receipts: [],
      },
    },
  });
  const actor = await guest.pudding.interaction.handle((c) => c.actor);
  assert.deepEqual(json(actor), { runID: "run", participantID: "human" });
  assert.equal(guest.pudding.interaction.start, undefined);
});

 test("host locale changes update subscribers without replacing game state", async () => {
  const guest=page({version:9,data:{history:[{column:"H",row:8,stone:"B"}]}});
  const before=guest.pudding.state.read();
  let calls=0;
  const off=guest.pudding.locale.subscribe(()=>calls++);
  assert.equal(guest.useWidgetLocale(),"zh-CN");
  await guest.port.onmessage({data:{type:"locale",locale:"zh-TW"}});
  assert.equal(guest.pudding.locale.read(),"zh-TW");
  assert.equal(guest.context.document.documentElement.lang,"zh-TW");
  assert.equal(guest.pudding.state.read(),before);
  await guest.port.onmessage({data:{type:"locale",locale:"zh-TW"}});
  assert.equal(calls,1);
  off();
  await guest.port.onmessage({data:{type:"locale",locale:"en"}});
  assert.equal(calls,1);
});

test('runtime failures preserve useful stacks, reach the host even before connection, and deduplicate identical reports', async () => {
  const guest = page(undefined, true, false);
  const detail = 'Render failed\n' + 'x'.repeat(12000) + '\nfinal frame';
  guest.reportRuntimeError({ stack: detail });
  await Promise.resolve();
  assert.equal(guest.sent.length, 0);
  guest.connect();
  assert.deepEqual(json(guest.sent), [{ type: 'runtimeError', message: detail }]);
  guest.reportRuntimeError({ stack: detail });
  await Promise.resolve();
  assert.equal(guest.sent.length, 1);
  guest.events.get('error')({ message: 'short event', error: { stack: 'Error event\nsource.tsx:5' } });
  await Promise.resolve();
  assert.equal(guest.sent.at(-1).message, 'Error event\nsource.tsx:5');
  guest.events.get('unhandledrejection')({ reason: { stack: 'Rejected\nrequest.ts:7' } });
  await Promise.resolve();
  assert.equal(guest.sent.at(-1).message, 'Rejected\nrequest.ts:7');
});

test('oversized runtime errors have a bounded host payload with an explicit truncation marker', async () => {
  const guest = page();
  guest.reportRuntimeError('E'.repeat(200000));
  await Promise.resolve();
  assert.equal(guest.sent.length, 1);
  assert.ok(guest.sent[0].message.length <= 64000);
  assert.match(guest.sent[0].message, /\[Truncated: runtime error exceeds 64,000 characters\.\]$/);
});

test('clipboard refusal is quiet while actual runtime and other permission failures still surface', async () => {
  const guest = page();
  let prevented = 0;
  for (const reason of [
    new DOMException("Failed to execute 'writeText' on 'Clipboard': Write permission denied.", "NotAllowedError"),
    new DOMException("Failed to execute 'write' on 'Clipboard': Write permission denied.", "NotAllowedError"),
    new Error("Error invoking remote method 'pudding:widget:clipboard-write': Error: permission_denied: clipboard.write"),
  ]) {
    guest.events.get('unhandledrejection')({ reason, preventDefault: () => prevented++ });
    guest.reportRuntimeError(reason);
  }
  await Promise.resolve();
  assert.equal(prevented, 3);
  assert.equal(guest.sent.length, 0);
  for (const reason of [
    new DOMException("Failed to execute 'writeText' on 'Clipboard': Document is not focused.", "NotAllowedError"),
    new DOMException("Camera permission denied", "NotAllowedError"),
    new Error("clipboard disk failure"),
  ]) guest.events.get('unhandledrejection')({ reason, preventDefault: () => assert.fail("actual error suppressed") });
  await Promise.resolve();
  assert.equal(guest.sent.at(-1).type, 'runtimeError');
  assert.match(guest.sent.at(-1).message, /clipboard disk failure/);
});

test('guest invocation merges schema errors before the handler runs and follows live locale changes', async () => {
  const { z } = require('../../web/node_modules/zod');
  const guest = page();
  let executions = 0;
  guest.pudding.defineInterface({
    name: 'setTrackPattern', description: 'Set note frequencies',
    input: z.object({ pitches: z.array(z.number().min(20).max(10000).nullable()).length(16) }).strict(),
    run() { executions++; return { saved: true }; },
  });
  for (const [locale, title] of [['zh-CN', '参数错误'], ['zh-TW', '參數錯誤'], ['en', 'Invalid parameters']]) {
    await guest.port.onmessage({ data: { type: 'locale', locale } });
    guest.port.onmessage({ data: { type: 'interaction', action: 'invoke', name: 'setTrackPattern', id: locale,
      expectedStateVersion: 0, input: { pitches: Array(16).fill(-440) } } });
    await new Promise(resolve => setTimeout(resolve, 0));
    const result = guest.sent.shift();
    assert.equal(result.error.code, 'widget_interaction_failed');
    assert.ok(result.error.message.startsWith(title), result.error.message);
    assert.match(result.error.message, /pitches\[0–15\].*20–10000/);
    assert.ok(result.error.message.length < 150);
    assert.equal(executions, 0);
  }
  guest.port.onmessage({ data: { type: 'interaction', action: 'invoke', name: 'setTrackPattern', id: 'valid',
    expectedStateVersion: 0, input: { pitches: Array(16).fill(440) } } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(json(guest.sent.shift().data.result), { saved: true });
  assert.equal(executions, 1);
});

test("modelOutput is frozen host metadata and invoke rebases it without modifying result text", async () => {
  const { z } = require("../../web/node_modules/zod");
  const guest = page();
  const spec = { version: 1, textFields: [{ path: "/board/text", overflow: "whole" }, { each: "/items", path: "/text" }] };
  const board = "A B\n. .\n";
  guest.pudding.defineInterface({ name: "readBoard", description: "Read", input: z.object({}), modelOutput: spec, run: () => ({ board: { text: board }, items: [{ text: "literal \\n" }] }) });
  spec.textFields[0].path = "/wrong";
  await guest.port.onmessage({ data: { type: "interaction", action: "invoke", name: "readBoard", id: "read", expectedStateVersion: 0, input: {} } });
  const response = json(guest.sent.find(message => message.id === "read"));
  assert.equal(response.data.result.board.text, board);
  assert.equal(response.data.result.items[0].text, "literal \\n");
  assert.deepEqual(response.data.modelOutput.textFields, [{ path: "/result/board/text", overflow: "whole" }, { each: "/result/items", path: "/text" }]);
  await guest.port.onmessage({ data: { type: "interaction", action: "describe", id: "describe" } });
  const described = json(guest.sent.find(message => message.id === "describe").data.interfaces[0]);
  assert.equal(described.modelOutput.textFields[0].path, "/board/text");
  assert.equal(described.inputSchema.properties.modelOutput, undefined);
  assert.throws(() => guest.pudding.defineInterface({ name: "invalid", description: "Invalid", input: z.object({}), modelOutput: { version: 1, textFields: [{ path: "/a~2" }] }, run: () => null }), /JSON pointer/);
});

test("host queue notifications keep pending requests alive and start the execution timeout only when running", async () => {
  const timers = new Map(); let sequence = 0;
  const guest = page(undefined,true,true,{requestQueue:true},{setTimeout:(fn,ms)=>{const id=++sequence;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id)});
  assert.equal(guest.sent.shift().type,"requestQueueReady");
  const result = guest.pudding.query("message",{id:"one"}); await new Promise(resolve=>setImmediate(resolve));
  const request = guest.sent.find(message=>message.method==="query");
  assert.deepEqual([...timers.values()].map(timer=>timer.ms),[60000]);
  await guest.port.onmessage({data:{id:request.id,type:"requestStatus",status:"queued"}});
  assert.equal(timers.size,1);
  await guest.port.onmessage({data:{id:request.id,type:"requestStatus",status:"running"}});
  assert.deepEqual([...timers.values()].map(timer=>timer.ms),[20000]);
  await guest.port.onmessage({data:{id:request.id,data:{body:"loaded"}}});
  assert.deepEqual(json(await result),{body:"loaded"});assert.equal(timers.size,0);
});
test("queued SDK requests can be cancelled or time out without treating progress as success", async () => {
  const timers = new Map(); let sequence=0;
  const guest=page(undefined,true,true,{requestQueue:true},{setTimeout:(fn,ms)=>{const id=++sequence;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id)});
  const controller=new AbortController();
  const cancelled=guest.pudding.query("first",{}, {signal:controller.signal});
  const rejection=assert.rejects(cancelled,/abort/i);
  await new Promise(resolve=>setImmediate(resolve));controller.abort();await rejection;
  assert.equal(timers.size,0);assert.equal(guest.sent.at(-1).method,"cancel");
  const waiting=guest.pudding.query("second"),timeout=assert.rejects(waiting,/queue timed out/);
  await new Promise(resolve=>setImmediate(resolve));[...timers.values()][0].fn();await timeout;
  assert.equal(timers.size,0);assert.equal(guest.sent.at(-1).method,"cancel");
});

test("SDK keeps the original execution deadline when the host has no queue capability", async () => {
  const timers=new Map();let sequence=0;
  const guest=page(undefined,true,true,undefined,{setTimeout:(fn,ms)=>{const id=++sequence;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id)});
  assert.equal(guest.sent.length,0);
  const request=guest.pudding.query("legacy"),failure=assert.rejects(request,/request timed out/);
  await new Promise(resolve=>setImmediate(resolve));assert.deepEqual([...timers.values()].map(timer=>timer.ms),[20000]);
  [...timers.values()][0].fn();await failure;assert.equal(timers.size,0);
});

test("hidden reads wait before dispatch and deadlines; abort removes the waiting reader", async () => {
  const timers = new Map(); let sequence = 0;
  const guest = page(undefined,true,false,{requestQueue:true},{setTimeout:(fn,ms)=>{const id=++sequence;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id)});
  guest.connect(false);
  const controller = new AbortController();
  const cancelled = assert.rejects(guest.pudding.query("cancelled",{}, {signal:controller.signal}), /abort/i);
  const result = guest.pudding.query("reader");
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(guest.sent.filter(message=>message.method).length,0);
  assert.equal(timers.size,0);
  controller.abort(); await cancelled;
  await guest.port.onmessage({data:{type:"visibility",visible:true}});
  await new Promise(resolve=>setImmediate(resolve));
  const requests = guest.sent.filter(message=>message.method);
  assert.equal(requests.length,1); assert.equal(requests[0].operationID,"reader");
  await guest.port.onmessage({data:{id:requests[0].id,data:"ready"}});
  assert.equal(await result,"ready"); assert.equal(timers.size,0);
});

test("host-guided reads resume on recovery without leaking errors or replaying mutations", async () => {
  const guest = page();
  let settled = false;
  const result = guest.pudding.query("reader").then(value=>{settled=true;return value});
  await new Promise(resolve=>setImmediate(resolve));
  const original = guest.sent.find(message=>message.method==="query");
  await guest.port.onmessage({data:{id:original.id,error:{code:"widget_setup_required",hostHandled:true}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(settled,false); assert.equal(guest.sent.filter(message=>message.method==="query").length,1);
  await guest.port.onmessage({data:{type:"visibility",visible:false}});
  await guest.port.onmessage({data:{type:"retryQueries"}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(guest.sent.filter(message=>message.method==="query").length,1);
  await guest.port.onmessage({data:{type:"visibility",visible:true}});
  await new Promise(resolve=>setImmediate(resolve));
  const next = guest.sent.filter(message=>message.method==="query").at(-1);
  assert.notEqual(next.id,original.id);
  await guest.port.onmessage({data:{id:next.id,data:"restored"}});
  assert.equal(await result,"restored");
  const action = guest.pudding.action("write"), rejection = assert.rejects(action,/reconnect/);
  await new Promise(resolve=>setImmediate(resolve));
  const write = guest.sent.find(message=>message.method==="action");
  await guest.port.onmessage({data:{id:write.id,error:{code:"widget_setup_required",message:"reconnect",hostHandled:true}}});
  await rejection;
  await guest.port.onmessage({data:{type:"retryQueries"}});
  assert.equal(guest.sent.filter(message=>message.method==="action").length,1);
});

test("recovery wait is cancellable and ordinary query errors still reach the caller", async () => {
  const guest=page(), controller=new AbortController();
  const waiting=guest.pudding.query("reader",{}, {signal:controller.signal});
  const aborted=assert.rejects(waiting,/abort/i);
  await new Promise(resolve=>setImmediate(resolve));
  const read=guest.sent.find(message=>message.method==="query");
  await guest.port.onmessage({data:{id:read.id,error:{code:"widget_setup_required",hostHandled:true}}});
  await new Promise(resolve=>setImmediate(resolve)); controller.abort(); await aborted;
  await guest.port.onmessage({data:{type:"retryQueries"}});
  assert.equal(guest.sent.filter(message=>message.method==="query").length,1);
  const invalid=guest.pudding.query("invalid"), failure=assert.rejects(invalid,/invalid input/);
  await new Promise(resolve=>setImmediate(resolve));
  const request=guest.sent.filter(message=>message.method==="query").at(-1);
  await guest.port.onmessage({data:{id:request.id,error:{code:"bad_request",message:"invalid input"}}});
  await failure;
});

test("shipped SDK interoperates with the host FIFO across a burst and queued cancellation", async () => {
  const {createWidgetRequestQueue}=require('../../web/src/studio/widgetRequestQueue.ts');
  const queue=createWidgetRequestQueue(4),guest=page(undefined,true,true,{requestQueue:true});
  const started=[],finish=new Map();
  guest.port.postMessage=message=>{
    if(message.method==='cancel'){queue.cancel(message.id);return}
    if(!message.method)return;
    guest.port.onmessage({data:{id:message.id,type:'requestStatus',status:'queued'}});
    void queue.run(message.id,()=>new Promise(resolve=>finish.set(message.params.index,()=>resolve(message.params.index))),()=>{
      started.push(message.params.index);
      guest.port.onmessage({data:{id:message.id,type:'requestStatus',status:'running'}});
    }).then(data=>guest.port.onmessage({data:{id:message.id,data}}),error=>guest.port.onmessage({data:{id:message.id,error:{code:error.code||'request_failed',message:error.message}}}));
  };
  const controller=new AbortController();
  const pending=Array.from({length:12},(_,index)=>guest.pudding.query('query',{index},index===11?{signal:controller.signal}:undefined));
  const results=Promise.allSettled(pending);
  await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(started,[0,1,2,3]);
  controller.abort();
  for(let i=0;i<11;i++){finish.get(i)();await new Promise(resolve=>setImmediate(resolve))}
  const settled=await results;assert.ok(settled.slice(0,11).every((r,i)=>r.status==='fulfilled'&&r.value===i));
  assert.equal(settled[11].reason.name,'AbortError');assert.ok(!started.includes(11));
});
