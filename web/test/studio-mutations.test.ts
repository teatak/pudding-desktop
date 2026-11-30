import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node"] as const)
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, useQuery, notifyManager, defaultScheduler } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { useWidgetCatalogInstall } = await server.ssrLoadModule("/src/studio/useWidgetCatalogInstall.ts");
const { useStudioItemName } = await server.ssrLoadModule("/src/studio/useStudioItemName.ts");
const { useAIRequestSession } = await server.ssrLoadModule("/src/hooks/useAIRequestSession.ts");
const { useSessionDraftStore } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
const { useReasoningEffortPreferenceStore } = await server.ssrLoadModule("/src/state/reasoningEffortPreferenceStore.ts");
const { studioKeys } = await server.ssrLoadModule("/src/studio/client.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { useAIRequestTargetStore } = await server.ssrLoadModule("/src/state/aiRequestTargetStore.ts");
const { getSubmitFailure } = await server.ssrLoadModule("/src/lib/submitFailure.ts");
const { APIError } = await server.ssrLoadModule("/src/api/client.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());

test("missing submit targets show readable failure copy instead of backend codes", () => {
  assert.deepEqual(getSubmitFailure(new APIError(404, "not_found"), {
    noModel: "No model", providerConfig: "Check provider", submitFailed: "Could not send. Please retry.", turnRunning: "Running", steerBlocked: "Answer the pending approval first. Your message is kept.",
  }), { surface: "toast", message: "Could not send. Please retry." });
});
test("local agent submission failures give actionable localized errors", () => {
  const copy = { noModel: "No model", providerConfig: "Check provider", submitFailed: "Send failed", turnRunning: "Running", steerBlocked: "先处理审批，消息已保留。" };
  assert.deepEqual(getSubmitFailure(new APIError(409, "local_agent_steer_blocked"), copy), { surface: "toast", message: copy.steerBlocked });
  assert.deepEqual(getSubmitFailure(new APIError(409, "codex_account_changed"), copy), { surface: "conversation", message: translate("codex.resumeOriginalAccount") });
});
async function waitFor(check: () => boolean, description: string) {
  const deadline = Date.now() + 5000;
  while (!check() && Date.now() < deadline) await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  assert.ok(check(), description);
}

const date = "2026-10-19T00:00:00Z";
const item = (id = "one", name = "Original", revision = 1) => ({ id, name, revision, kind: "sheet", headRevision: "", activeRevision: "", bindings: {}, bindingVersion: 0, deleted: false, createdAt: date, updatedAt: date });
const session = (id: string, input: any) => ({ id, title: input.title, provider: input.provider, model: input.model, activeMode: "chat", modeLease: "none", pinned: false, pinnedOrder: 0, createdAt: date, updatedAt: date, lastActivityAt: date, running: false, approvalMode: "auto", backgroundProcessCount: 0 });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function mount(View: any) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } });
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container), fetch = globalThis.fetch;
  return { client, async render(props: any = {}) { await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(View, props)))); },
    async cleanup() { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = fetch; } };
}
async function titlePanel() {
  let title: any;
  function View({ id = "one" }) {
    const query = useQuery({ queryKey: studioKeys.detail(id), queryFn: async () => item(id), enabled: false });
    title = useStudioItemName("fixture", query.data);
    return null;
  }
  const ui = await mount(View);
  ui.client.setQueryData(studioKeys.detail("one"), item());
  ui.client.setQueryData(studioKeys.detail("two"), item("two", "Second"));
  await ui.render();
  return { ...ui, get title() { return title; }, async change(name: string) { await act(async () => title.setName(name)); } };
}

test("sheet rename acknowledges only the submitted title and keeps text entered while waiting", async () => {
  const ui = await titlePanel(), reply = deferred<Response>();
  const requests: any[] = [];
  globalThis.fetch = async (_url, init) => { requests.push(JSON.parse(String(init?.body))); return reply.promise; };
  try {
    await ui.change("First");
    let saving!: Promise<void>;
    await act(async () => { saving = ui.title.save(); });
    await ui.change("Typed later");
    await act(async () => { reply.resolve(Response.json(item("one", "First", 2))); await saving; });
    assert.equal(ui.title.name, "Typed later");
    globalThis.fetch = async (_url, init) => { requests.push(JSON.parse(String(init?.body))); return Response.json(item("one", "Typed later", 3)); };
    await act(async () => ui.title.save());
    assert.deepEqual(requests.map(request => [request.name, request.expectedRevision]), [["First", 1], ["Typed later", 2]]);
  } finally { await ui.cleanup(); }
});

test("sheet rename failure is retryable; canonical refresh and a late response cannot replace another item's draft", async () => {
  const ui = await titlePanel();
  try {
    await ui.change("Unsaved");
    await act(async () => { ui.client.setQueryData(studioKeys.detail("one"), item("one", "External", 2)); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(ui.title.name, "Unsaved");
    globalThis.fetch = async () => { throw new TypeError("offline"); };
    await act(async () => assert.rejects(ui.title.save(), /offline/));
    assert.equal(ui.title.name, "Unsaved");
    const reply = deferred<Response>();
    globalThis.fetch = async () => reply.promise;
    let saving!: Promise<void>;
    await act(async () => { saving = ui.title.save(); });
    await ui.render({ id: "two" });
    await ui.change("Second draft");
    await act(async () => { reply.resolve(Response.json(item("one", "Unsaved", 3))); await saving; });
    assert.equal(ui.title.name, "Second draft");
  } finally { await ui.cleanup(); }
});

async function requestPanel() {
  let request: any;
  function View({ resourceKey = "studio:one", authorSessionID = undefined as string | undefined }) {
    request = useAIRequestSession({ token: "fixture", authorSessionID, resourceKey, resourceName: resourceKey });
    return null;
  }
  const ui = await mount(View);
  ui.client.setQueryData(queryKeys.sessions(), { sessions: [] });
  ui.client.setQueryData(queryKeys.assistant(), { assistant: null, memories: [] });
  ui.client.setQueryData(queryKeys.providers(), { providers: [{ id: "mock", displayName: "Mock", protocol: "anthropic", models: ["mock", "old", "new"].map(id => ({ id })) }] });
  useDraftStore.setState({ model: { provider: "mock", model: "mock" } });
  useReasoningEffortPreferenceStore.setState({ byModel: {} });
  useAIRequestTargetStore.setState({ byResource: {}, requests: {} });
  await ui.render();
  return { ...ui, get request() { return request; } };
}

test("Studio includes the fixed assistant separately, follows its name and clears a deleted binding", async () => {
  const ui = await requestPanel();
  const personal = session("personal-chat", { title: "Internal assistant title", provider: "mock", model: "mock" });
  const ordinary = session("ordinary", { title: "Work", provider: "mock", model: "mock" });
  const profile = { assistant: { sessionID: personal.id, name: "" }, memories: [] };
  const calls: string[] = [];
  let deleted = false;
  globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method || "GET"} ${url}`);
    if (String(url) === "/sessions") return Response.json({ sessions: [ordinary] });
    if (String(url) === `/sessions/${ordinary.id}`) return Response.json(ordinary);
    assert.equal(String(url), `/sessions/${personal.id}`);
    return deleted ? Response.json({ error: "not_found" }, { status: 404 }) : Response.json(personal);
  };
  try {
    await act(async () => {
      ui.client.setQueryData(queryKeys.sessions(), { sessions: [ordinary] });
      ui.client.setQueryData(queryKeys.assistant(), profile);
    });
    await waitFor(() => ui.request.options.length === 2, "assistant is loaded outside the ordinary list");
    assert.equal(ui.request.options[0].id, personal.id);
    assert.deepEqual(ui.client.getQueryData(queryKeys.sessions()), { sessions: [ordinary] });
    assert.equal(ui.request.destination, undefined, "loading the assistant does not change the target");
    await act(async () => ui.request.setTarget(personal.id));
    await waitFor(() => ui.request.destination?.id === personal.id, "selects the existing assistant conversation");
    for (const [locale, name] of [["en", "Puddy"], ["zh-CN", "小布"], ["zh-TW", "小布"]]) {
      await act(async () => setLocale(locale));
      assert.equal(ui.request.sessionTitle(ui.request.destination), name);
    }
    await act(async () => ui.client.setQueryData(queryKeys.assistant(), { ...profile, assistant: { ...profile.assistant, name: "小白" } }));
    await waitFor(() => ui.request.sessionTitle(ui.request.destination) === "小白", "follows a profile rename without rebinding");
    await act(async () => ui.request.retry());
    await waitFor(() => ui.request.options.length === 2, "refresh retains the fixed assistant once");
    assert.equal(ui.request.targetID, personal.id);
    deleted = true;
    await act(async () => ui.client.setQueryData(queryKeys.assistant(), { assistant: null, memories: [] }));
    await waitFor(() => ui.request.targetID === "", "deleting the assistant clears its Studio binding");
    assert.deepEqual(ui.request.options.map((value: any) => value.id), [ordinary.id]);
    assert.ok(calls.every(call => call.startsWith("GET ")), "selecting never creates or re-creates an assistant");
  } finally { setLocale("en"); await ui.cleanup(); }
});

test("an unchanged Studio list refresh in the same millisecond rechecks a deleted assistant binding", async () => {
  const ui = await requestPanel();
  const personal = session("personal-chat", { title: "Assistant", provider: "mock", model: "mock" });
  const ordinary = session("ordinary", { title: "Work", provider: "mock", model: "mock" });
  let deleted = false;
  globalThis.fetch = async url => {
    if (String(url) === "/sessions") return Response.json({ sessions: [ordinary] });
    assert.equal(String(url), `/sessions/${personal.id}`);
    return deleted ? Response.json({ error: "not_found" }, { status: 404 }) : Response.json(personal);
  };
  try {
    await act(async () => {
      ui.client.setQueryData(queryKeys.sessions(), { sessions: [ordinary] });
      ui.client.setQueryData(queryKeys.assistant(), { assistant: { sessionID: personal.id, name: "" }, memories: [] });
      ui.request.setTarget(personal.id);
    });
    await waitFor(() => ui.request.destination?.id === personal.id, "assistant selected");
    const updatedAt = ui.client.getQueryState(queryKeys.sessions())!.dataUpdatedAt;
    const list = ui.client.getQueryData(queryKeys.sessions());
    deleted = true;
    await act(async () => { ui.client.setQueryData(queryKeys.sessions(), list, { updatedAt }); });
    await waitFor(() => ui.request.targetID === "" && ui.request.destination === undefined, "same-time unchanged refresh clears deleted assistant");
    assert.equal(useAIRequestTargetStore.getState().byResource["studio:one"], "");
  } finally { await ui.cleanup(); }
});

test("Studio session creation retries a lost acknowledgement with the same identity before submitting", async () => {
  const ui = await requestPanel(), created = new Map<string, any>(), requests: any[] = [];
  let loseReply = true;
  globalThis.fetch = async (url, init) => {
    const path = String(url), method = init?.method || "GET";
    if (method === "POST" && path === "/sessions") {
      const input = JSON.parse(String(init?.body)); requests.push(input);
      const key = input.clientRequestID || `without-id-${requests.length}`;
      if (!created.has(key)) created.set(key, session(`created-${created.size}`, input));
      if (loseReply) { loseReply = false; throw new TypeError("creation reply lost"); }
      return Response.json(created.get(key));
    }
    if (method === "POST" && path.endsWith("/submit")) return Response.json({ turnID: "turn", queued: false });
    if (path === "/sessions") return Response.json({ sessions: [...created.values()] });
    return Response.json([...created.values()].find(value => path === `/sessions/${value.id}`));
  };
  try {
    useSessionDraftStore.getState().setText("existing-session", "Keep my instruction");
    await act(async () => assert.rejects(ui.request.createNewSession(), /creation reply lost/));
    assert.equal(useSessionDraftStore.getState().ensure("existing-session").text, "Keep my instruction");
    await act(async () => ui.request.createNewSession());
    assert.equal(useSessionDraftStore.getState().ensure("existing-session").text, "Keep my instruction");
    assert.equal(created.size, 1, "lost ACK must not create a second session");
    assert.equal(requests.length, 2);
    assert.ok(requests[0].clientRequestID);
    assert.deepEqual(requests[1], requests[0]);
  } finally { await ui.cleanup(); }
});


test("overlapping sheet title saves serialize revisions; clean inputs follow canonical renames", async () => {
  const ui = await titlePanel(), reply = deferred<Response>(), requests: any[] = [];
  globalThis.fetch = async (_url, init) => {
    const input = JSON.parse(String(init?.body)); requests.push(input);
    return requests.length === 1 ? reply.promise : Response.json(item("one", input.name, 3));
  };
  try {
    await act(async () => { ui.client.setQueryData(studioKeys.detail("one"), item("one", "External", 2)); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(ui.title.name, "External");
    await ui.change("First");
    let first!: Promise<void>, second!: Promise<void>;
    await act(async () => { first = ui.title.save(); });
    await ui.change("Second");
    await act(async () => { second = ui.title.save(); });
    assert.equal(requests.length, 1);
    await act(async () => { reply.resolve(Response.json(item("one", "First", 3))); await Promise.all([first, second]); });
    assert.deepEqual(requests.map(value => [value.name, value.expectedRevision]), [["First", 2], ["Second", 3]]);
    assert.equal(ui.title.name, "Second");
  } finally { await ui.cleanup(); }
});

for (const change of ["target", "resource", "model"]) test(`explicit Studio creation ignores a late reply after changing ${change}`, async () => {
  const ui = await requestPanel(), oldReply = deferred<Response>();
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    if (init?.method === "POST") {
      const input = JSON.parse(String(init.body)); calls++;
      return calls === 1 ? oldReply.promise : Response.json(session("new-model", input));
    }
    if (String(url) === "/sessions") return Response.json({ sessions: [] });
    return Response.json(session("chosen", { title: "Chosen", provider: "mock", model: "mock" }));
  };
  try {
    let old!: Promise<any>;
    await act(async () => { useDraftStore.getState().setModel({ provider: "mock", model: "old" }); old = ui.request.createNewSession(); });
    if (change === "target") await act(async () => ui.request.setTarget("chosen"));
    if (change === "resource") await ui.render({ resourceKey: "studio:two" });
    if (change === "model") await act(async () => { useDraftStore.getState().setModel({ provider: "mock", model: "new" }); await ui.request.createNewSession(); });
    await act(async () => { oldReply.resolve(Response.json(session("old", { title: "Old", provider: "mock", model: "old" }))); assert.equal(await old, undefined); });
    assert.deepEqual(useAIRequestTargetStore.getState().byResource,
      change === "target" ? { "studio:one": "chosen" } : change === "model" ? { "studio:one": "new-model" } : {});
  } finally { await ui.cleanup(); }
});

test("the explicit Studio creation button reuses a lost request and gives the next new conversation a fresh identity", async () => {
  const ui = await requestPanel(), inputs: any[] = [];
  globalThis.fetch = async (url, init) => {
    if (init?.method === "POST") {
      const input = JSON.parse(String(init.body)); inputs.push(input);
      if (inputs.length === 1) throw new TypeError("lost reply");
      return Response.json(session(`session-${input.clientRequestID}`, input));
    }
    if (String(url) === "/sessions") return Response.json({ sessions: [] });
    return Response.json(session("known", { title: "Known", provider: "mock", model: "mock" }));
  };
  try {
    await act(async () => assert.rejects(ui.request.createNewSession(), /lost reply/));
    await act(async () => ui.request.createNewSession());
    assert.deepEqual(inputs[0], inputs[1]);
    await act(async () => ui.request.createNewSession());
    assert.notEqual(inputs[1].clientRequestID, inputs[2].clientRequestID);
  } finally { await ui.cleanup(); }
});

test("overlapping new-conversation requests share creation, while missing models never create a session", async () => {
  const ui = await requestPanel(), reply = deferred<Response>();
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    if (init?.method === "POST") { calls++; return reply.promise; }
    return Response.json(String(url) === "/sessions" ? { sessions: [] } : session("created", { title: "Created", provider: "mock", model: "mock" }));
  };
  try {
    let first!: Promise<any>, second!: Promise<any>;
    await act(async () => { first = ui.request.createNewSession(); second = ui.request.createNewSession(); });
    assert.equal(ui.request.creating, true);
    assert.equal(calls, 1);
    await act(async () => { reply.resolve(Response.json(session("created", { title: "Created", provider: "mock", model: "mock" }))); await Promise.all([first, second]); });
    assert.equal(ui.request.targetID, "created");
    assert.equal(ui.request.creating, false);
    await act(async () => { ui.client.setQueryData(queryKeys.providers(), { providers: [] }); await new Promise(resolve => setTimeout(resolve, 10)); });
    await act(async () => assert.rejects(ui.request.createNewSession(), /模型|model/));
    assert.equal(calls, 1);
    assert.equal(ui.request.targetID, "created");
  } finally { await ui.cleanup(); }
});

test("a lost effort PATCH acknowledgement reuses the created session before switching destinations", async () => {
  const ui = await requestPanel(), inputs: any[] = [];
  const created = new Map<string, any>();
  let losePatch = true;
  globalThis.fetch = async (url, init) => {
    const path = String(url), method = init?.method || "GET";
    if (method === "POST") {
      const input = JSON.parse(String(init?.body)); inputs.push(input);
      if (!created.has(input.clientRequestID)) created.set(input.clientRequestID, session("configured", input));
      return Response.json(created.get(input.clientRequestID));
    }
    if (method === "PATCH") {
      const value = [...created.values()][0];
      Object.assign(value, JSON.parse(String(init?.body)));
      if (losePatch) { losePatch = false; throw new TypeError("effort reply lost"); }
      return Response.json(value);
    }
    return Response.json(path === "/sessions" ? { sessions: [...created.values()] } : [...created.values()][0]);
  };
  try {
    await act(async () => {
      ui.client.setQueryData(queryKeys.providers(), { providers: [{ id: "mock", displayName: "Mock", protocol: "openai-compatible", models: [{ id: "mock" }] }] });
      useReasoningEffortPreferenceStore.getState().setForModel("mock:mock", "xhigh");
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    await act(async () => assert.rejects(ui.request.createNewSession(), /effort reply lost/));
    assert.equal(ui.request.targetID, "");
    await act(async () => ui.request.createNewSession());
    assert.equal(created.size, 1);
    assert.deepEqual(inputs[0], inputs[1]);
    assert.equal(ui.request.destination.reasoningEffort, "xhigh");
  } finally { await ui.cleanup(); }
});


test("a late sheet rename reply cannot replace newer canonical metadata", async () => {
  const ui = await titlePanel(), reply = deferred<Response>();
  globalThis.fetch = async () => reply.promise;
  try {
    await ui.change("Submitted");
    let saving!: Promise<void>;
    await act(async () => { saving = ui.title.save(); });
    await ui.change("Later draft");
    await act(async () => {
      ui.client.setQueryData(studioKeys.detail("one"), item("one", "Concurrent rename", 3));
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    await act(async () => { reply.resolve(Response.json(item("one", "Submitted", 2))); await saving; });
    assert.equal(ui.client.getQueryData<any>(studioKeys.detail("one")).revision, 3);
    assert.equal(ui.title.name, "Later draft");
  } finally { await ui.cleanup(); }
});

for (const result of ["archived", "not_found"]) test(`an externally ${result} Studio target clears to unselected without falling back to its author`, async () => {
  const ui = await requestPanel();
  const author = session("author", { title: "Author", provider: "mock", model: "mock" });
  const target = session("target", { title: "Target", provider: "mock", model: "mock" });
  let unavailable = false;
  // Exercise a query notification arriving after the former 30ms fixed wait.
  notifyManager.setScheduler(callback => { setTimeout(callback, 75); });
  globalThis.fetch = async (url) => {
    if (String(url) === "/sessions") return Response.json({ sessions: unavailable ? [author] : [author, target] });
    if (String(url) === "/sessions/author") return Response.json(author);
    return unavailable ? result === "archived" ? Response.json({ ...target, archivedAt: date })
      : Response.json({ error: "not_found" }, { status: 404 }) : Response.json(target);
  };
  try {
    await act(async () => { ui.client.setQueryData(queryKeys.sessions(), { sessions: [author, target] }); ui.request.setTarget(target.id); });
    await ui.render({ authorSessionID: author.id });
    assert.equal(ui.request.destination?.id, target.id);
    unavailable = true;
    // Exactly the refresh performed by another archive surface. The individual
    // session still holds an active snapshot, or retains it after a 404.
    await act(async () => {
      await ui.client.invalidateQueries({ queryKey: queryKeys.sessions(), exact: true });
    });
    await waitFor(() => ui.request.destination === undefined && useAIRequestTargetStore.getState().byResource["studio:one"] === "", "the unavailable target clears after canonical refresh");
    assert.equal(ui.request.destination, undefined);
    assert.equal(ui.request.targetID, "");
    assert.equal(useAIRequestTargetStore.getState().byResource["studio:one"], "");
    assert.ok(!ui.request.options.some((s: any) => s.id === target.id));
    unavailable = false;
    await act(async () => { await ui.client.invalidateQueries(); });
    await waitFor(() => ui.request.options.some((s: any) => s.id === target.id), "the restored session is available again");
    assert.equal(ui.request.destination, undefined, "restoring a session must not automatically reselect it or its author");
    await ui.render({ authorSessionID: author.id });
    assert.equal(ui.request.targetID, "");
    await act(async () => { ui.request.setTarget(target.id); });
    await waitFor(() => ui.request.destination?.id === target.id, "the restored session can be explicitly selected");
    assert.equal(ui.request.destination?.id, target.id, "a restored conversation can be explicitly reselected despite its old archive/404 cache");
  } finally { notifyManager.setScheduler(defaultScheduler); await ui.cleanup(); }
});

test("a child absent from the ordinary list remains selected across refreshes and transient failures", async () => {
  const ui = await requestPanel();
  const child = session("child", { title: "Child", provider: "mock", model: "mock" });
  let offline = false;
  globalThis.fetch = async (url) => String(url) === "/sessions" ? Response.json({ sessions: [] })
    : offline ? Response.json({ error: "unavailable" }, { status: 503 }) : Response.json(child);
  try {
    await act(async () => { ui.request.setTarget(child.id); await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(ui.request.destination?.id, child.id);
    offline = true;
    await act(async () => { await ui.client.invalidateQueries({ queryKey: queryKeys.sessions(), exact: true }); await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(ui.request.destination?.id, child.id);
    assert.equal(useAIRequestTargetStore.getState().byResource["studio:one"], child.id);
  } finally { await ui.cleanup(); }
});

test("an archived author and a stale stored target reset before they can submit", async () => {
  const ui = await requestPanel();
  globalThis.fetch = async () => Response.json({ error: "not_found" }, { status: 404 });
  try {
    await ui.render({ authorSessionID: "archived-author" });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(ui.request.targetID, "");
    assert.equal(useAIRequestTargetStore.getState().byResource["studio:one"], "");
    await act(async () => { ui.request.setTarget("deleted-target"); await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(ui.request.targetID, "");
    assert.equal(ui.request.destination, undefined);
  } finally { await ui.cleanup(); }
});

const widgetRevision = "a".repeat(64);
function widgetTarget(id: string, source = "https://fixture.test/widgets/registry.json", mode = "upgrade") {
  return {
    entry: { id, title: { en: id }, description: { en: id }, releases: [] },
    release: { version: "2.0.0", package: `https://fixture.test/${id.split('/').at(-1)}.json`, packageHash: createHash("sha256").update("{}").digest("hex"), requires: { protocolVersion: 24, sdkVersion: "1" } },
    registryURL: source, mode,
    item: { ...item(id), kind: "widget", headRevision: widgetRevision, activeRevision: widgetRevision },
  };
}
async function installPanel() {
  let operations: any;
  const opened: string[] = [];
  const ui = await mount(() => { operations = useWidgetCatalogInstall("fixture", (id: string) => opened.push(id)); return null; });
  ui.client.setMutationDefaults(["studio", "widget-catalog"], { gcTime: Infinity });
  await ui.render();
  return { ...ui, opened, get operations() { return operations; } };
}
function installReply(body: any) {
  return Response.json({ ...item(body.packageID, body.packageID, 2), kind: "widget", headRevision: widgetRevision, activeRevision: widgetRevision });
}

test("catalog installs lock only their own source/package, reserve queued jobs and prevent duplicate clicks", async () => {
  const ui = await installPanel(), gate = deferred<Response>();
  const a = widgetTarget("fixture/a", undefined, "install"), otherSource = widgetTarget("fixture/a", "https://other.test/widgets/registry.json", "install");
  const b = widgetTarget("fixture/b", undefined, "install"), requests: any[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://")) return new Response("{}");
    const body = JSON.parse(String(init?.body)); requests.push(body);
    return requests.length === 1 ? gate.promise : installReply(body);
  };
  try {
    await act(async () => { ui.operations.download(a); ui.operations.download(a); });
    await waitFor(() => requests.length === 1, "first installation started once");
    assert.ok(ui.operations.pending(a.entry.id, a.registryURL));
    assert.equal(ui.operations.pending(a.entry.id, otherSource.registryURL), undefined);
    assert.equal(ui.operations.pending(b.entry.id, b.registryURL), undefined);
    await act(async () => { ui.operations.download(otherSource); ui.operations.download(b); });
    await waitFor(() => ui.operations.pending(b.entry.id, b.registryURL)?.queued === true, "queued widget reports its own pending state");
    assert.equal(requests.length, 1, "queued compilation does not start before the active job");
    await act(async () => { gate.resolve(installReply(requests[0])); });
    await waitFor(() => ui.opened.length === 3, "all unrelated installs finish");
    assert.equal(requests.length, 3);
    assert.deepEqual(requests.map(r => [r.packageID,r.registryURL]), [[a.entry.id,a.registryURL],[a.entry.id,otherSource.registryURL],[b.entry.id,b.registryURL]]);
    await waitFor(
      () => [a, otherSource, b].every(target => ui.operations.pending(target.entry.id, target.registryURL) === undefined),
      "completed installs clear their pending state",
    );
  } finally { await ui.cleanup(); }
});

test("update all continues after a failure, retains successes and permits retry without opening pages", async () => {
  const ui = await installPanel(), gate = deferred<Response>();
  const targets = [widgetTarget("fixture/a"),widgetTarget("fixture/b"),widgetTarget("fixture/c")];
  const requests: any[] = []; let failB = true;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://")) return new Response("{}");
    const body = JSON.parse(String(init?.body)); requests.push(body);
    if (requests.length === 1) return gate.promise;
    return body.packageID === "fixture/b" && failB ? Response.json({ error: "fixture install failure" }, { status: 500 }) : installReply(body);
  };
  try {
    await act(async () => { ui.operations.updateAll(targets); ui.operations.updateAll(targets); });
    await waitFor(() => requests.length === 1 && ui.operations.isUpdatingAll, "bulk install begins and reports progress");
    await ui.render({ key: "remounted-catalog" });
    await waitFor(
      () => ui.operations.isUpdatingAll && targets.every(target => ui.operations.pending(target.entry.id, target.registryURL)),
      "reopening the catalog retains batch progress and pending targets",
    );
    await act(async () => { ui.operations.download(targets[2]); gate.resolve(installReply(requests[0])); });
    await waitFor(() => !ui.operations.isUpdatingAll, "partial batch finishes");
    assert.deepEqual(requests.map(r => r.packageID),targets.map(t => t.entry.id));
    assert.ok(ui.client.getQueryData(studioKeys.detail("fixture/a")));
    assert.ok(ui.client.getQueryData(studioKeys.detail("fixture/c")));
    assert.equal(ui.client.getQueryData(studioKeys.detail("fixture/b")),undefined);
    assert.deepEqual(ui.opened,[],"batch updates never reload or focus a page");
    failB = false;
    await act(async () => { ui.operations.download(targets[1]); });
    await waitFor(() => !!ui.client.getQueryData(studioKeys.detail("fixture/b")),"failed update retries");
  } finally { await ui.cleanup(); }
});
