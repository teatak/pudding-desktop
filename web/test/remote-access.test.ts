import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRemoteRoute, remotePath, consumePairingCode } from "../src/remote/protocol.ts";
import { configureCookieAuthentication, hasAPIAuthentication, apiAuthenticationHeaders, sessionEventsPath } from "../src/state/apiTransport.ts";
import { createTestViteServer } from "./vite-test-server.ts";

test("remote addresses scope desktop and session; malformed routes fail", () => {
  assert.deepEqual(parseRemoteRoute("/d/desktop_1/s/session%20two"), { desktopID: "desktop_1", pairing: false, sessionID: "session two" });
  assert.equal(parseRemoteRoute("/d/desktop_1/pair").pairing, true);
  assert.equal(remotePath("desktop one", "/remote/me"), "/d/desktop%20one/remote/me");
  for (const path of ["/", "/d/", "/d/a/settings", "/d/a%2Fb/", "/d/a/s/"]) assert.throws(() => parseRemoteRoute(path));
});
test("pairing code is read into memory and immediately removed from browser history", () => {
  const writes: unknown[][] = [];
  const code = consumePairingCode({ href: "https://relay.test/d/a/pair#code=one-time%2Bcode" }, { state: { navigation: 1 }, replaceState: (...args: unknown[]) => writes.push(args) });
  assert.equal(code, "one-time+code");
  assert.deepEqual(writes, [[{ navigation: 1 }, "", "/d/a/pair"]]);
});
test("cookie authentication enables business queries without a daemon token or bearer leakage", () => {
  configureCookieAuthentication(false);
  assert.equal(hasAPIAuthentication(""), false);
  assert.deepEqual(apiAuthenticationHeaders("startup"), { Authorization: "Bearer startup" });
  assert.equal(sessionEventsPath("a/b", "startup", 10), "/sessions/a%2Fb/events?token=startup&after=10");
  configureCookieAuthentication(true);
  assert.equal(hasAPIAuthentication(""), true);
  assert.deepEqual(apiAuthenticationHeaders("startup"), {});
  assert.equal(sessionEventsPath("a/b", "startup", 10), "/sessions/a%2Fb/events?after=10");
  assert.equal(sessionEventsPath("a", ""), "/sessions/a/events");
  configureCookieAuthentication(false);
});
const server = await createTestViteServer();
const transport = await server.ssrLoadModule("/src/state/apiTransport.ts");
const base = await server.ssrLoadModule("/src/state/apiBase.ts");
const client = await server.ssrLoadModule("/src/api/client.ts");
const remote = await server.ssrLoadModule("/src/remote/client.ts");
const capabilities = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");

test("LAN and relay share cookie REST and session-bound multipart upload", async () => {
  const previous = globalThis.fetch;
  const previousWindow = globalThis.window;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.window = { dispatchEvent() {} } as unknown as Window & typeof globalThis;
  globalThis.fetch = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return Response.json({ sessions: [] }); }) as typeof fetch;
  try {
    transport.configureCookieAuthentication(true); base.configureRemoteAPIBase("desktop one");
    await client.listSessions("must-not-leak");
    assert.equal(calls[0].url, "/d/desktop%20one/api/sessions");
    assert.equal(calls[0].init?.credentials, "same-origin");
    assert.equal(new Headers(calls[0].init?.headers).has("Authorization"), false);
    globalThis.fetch = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return Response.json({ id: "f", name: "photo.png", mime: "image/png", size: 4, attachmentKey: "f", url: "/sessions/s/attachments/f" }); }) as typeof fetch;
    await client.uploadAttachment("must-not-leak", "session one", new File(["data"], "photo.png", { type: "image/png" }));
    assert.equal(calls[1].url, "/d/desktop%20one/api/sessions/session%20one/attachments");
    assert.equal(calls[1].init?.credentials, "same-origin");
    assert.equal(new Headers(calls[1].init?.headers).has("Authorization"), false);
    assert.equal(new Headers(calls[1].init?.headers).has("Content-Type"), false);
    assert.ok(calls[1].init?.body instanceof FormData);
  } finally { globalThis.fetch = previous; globalThis.window = previousWindow; transport.configureCookieAuthentication(false); }
});
test("authorization code redemption sends one request and accepts only device metadata", async () => {
  const previous = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const device = { id: "device", name: "Browser device", mode: "lan", origin: "http://192.168.1.10:18443", createdAt: "2026-10-06T00:00:00Z", expiresAt: "2026-11-05T00:00:00Z" };
  globalThis.fetch = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return Response.json({ device, token: "must-not-be-returned" }); }) as typeof fetch;
  try {
    const result = await remote.requestPairing("a", "authorization-code", "Browser device");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/d/a/remote/pairings/request");
    assert.equal(calls[0].init?.method, "POST");
    assert.deepEqual(JSON.parse(calls[0].init?.body as string), { code: "authorization-code", deviceName: "Browser device" });
    assert.equal(calls[0].init?.credentials, "same-origin");
    assert.deepEqual(result, { device });
    assert.equal(remote.pollPairing, undefined);
    assert.throws(() => remote.validateRemoteCompatibility({ desktopID: "a", mode: "relay", protocol: 1 }), remote.RemoteProtocolError);
    assert.equal(remote.remoteConfig.safeParse({ desktopID: "a", mode: "relay", protocol: 3 }).success, true);
  } finally { globalThis.fetch = previous; }
});
test("compatibility follows declared API support, independently of permission policy or build changes", async () => {
  const original=globalThis.fetch;
  const config={desktopID:"a",mode:"relay",protocol:4,compatibleProtocols:[3,4],authorizationPolicy:99,buildVersion:"new-ui-only"};
  try {
    globalThis.fetch=async()=>Response.json(config);
    assert.equal((await remote.remoteRequest("a","/config",remote.remoteConfig)).protocol,4);
    globalThis.fetch=async()=>Response.json({desktopID:"a",mode:"relay",protocol:3});
    assert.equal((await remote.remoteRequest("a","/config",remote.remoteConfig)).protocol,3);
    for(const bad of [{...config,compatibleProtocols:[4]},{desktopID:"a",mode:"relay",protocol:2}]){
      globalThis.fetch=async()=>Response.json(bad);
      await assert.rejects(remote.remoteRequest("a","/config",remote.remoteConfig),remote.RemoteProtocolError);
    }
    globalThis.fetch=async()=>Response.json({...config,compatibleProtocols:[3]});
    await assert.rejects(remote.remoteRequest("a","/config",remote.remoteConfig));
  } finally {globalThis.fetch=original;}
});

test("shared UI retains desktop capabilities and explicitly excludes native remote surfaces", () => {
  assert.equal(capabilities.desktopCapabilities.nativeActions, true);
  assert.equal(capabilities.desktopCapabilities.voice, true);
  for (const capability of ["nativeActions", "voice", "configuration", "sessionManagement", "embeddedBrowser", "widgetRuntime", "gitWrite"]) assert.equal(capabilities.remoteCapabilities[capability], false);
});

test("remote send uses the canonical selected model without fetching desktop provider configuration", () => {
  assert.equal(capabilities.hasComposerModel(null), false);
  assert.equal(capabilities.hasComposerModel({ provider: "profile", model: "model" }), true);
});

test("shared historical attachments remain downloadable when their desktop source path is present", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { UserInput } = await server.ssrLoadModule("/src/components/transcript/UserInput.tsx");
  transport.configureCookieAuthentication(true);
  base.configureRemoteAPIBase("desktop");
  try {
    const markup = renderToStaticMarkup(createElement(capabilities.ClientCapabilitiesContext.Provider, { value: capabilities.remoteCapabilities },
      createElement(UserInput, { token: "", disclosureKey: "one", user: { text: "result", attachments: [{ id: "file", name: "report.txt", mime: "text/plain", size: 6, sourcePath: "C:\\private\\report.txt", attachmentKey: "file", url: "/sessions/s/attachments/file" }], localFolders: [{ id: "folder", name: "private", path: "C:\\private" }] } })));
    assert.match(markup, /href="\/d\/desktop\/api\/sessions\/s\/attachments\/file"/);
    assert.match(markup, /disabled=""/);
    assert.doesNotMatch(markup, /token=/);
  } finally { transport.configureCookieAuthentication(false); }
});

test("shared remote toolbar retains attach, send and cancel while excluding native and model-management controls", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { ComposerToolbar } = await server.ssrLoadModule("/src/components/ComposerToolbar.tsx");
  const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
  const noop = () => {};
  const queryClient = new QueryClient();
  const props = { token: "", session: { id: "s", provider: "profile", model: "current-model" }, addBusy: false,
    cancelPending: false, compacting: false, mentionMenuOpen: false, audioInputDisabled: false, projectID: "project",
    reasoningEffort: "", sendEnabled: true, showSendButton: true, showStopButton: true, steering: false, stopEnabled: true,
    submitPending: false, uiContextEnabled: false, onAddClick: noop, onCancel: noop, onModelPickerClose: noop,
    onReasoningChange: noop, onUIContextEnabledChange: noop };
  const markup = renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient },
    createElement(AppTooltipProvider, null, createElement(capabilities.ClientCapabilitiesContext.Provider,
      { value: capabilities.remoteCapabilities }, createElement(ComposerToolbar, props)))));
  assert.match(markup, /pudding-composer-model-picker/);
  assert.match(markup, /type="submit"/);
  assert.doesNotMatch(markup, /Microphone|Audio input|Sync models/);
  queryClient.clear();
});

test("shared SSE resumes cookie sessions by sequence and leaves desktop EventSource credentials unchanged", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  const { openSessionEventSource } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const previousSource = globalThis.EventSource;
  const previousFetch = globalThis.fetch;
  const calls: Array<{ url: string; options?: EventSourceInit; closed: boolean }> = [];
  class TestSource {
    call: typeof calls[number]; onopen = null; onerror = null;
    constructor(url: string, options?: EventSourceInit) { this.call = { url, options, closed: false }; calls.push(this.call); }
    addEventListener() {}
    close() { this.call.closed = true; }
  }
  globalThis.EventSource = TestSource as unknown as typeof EventSource;
  globalThis.fetch = (async () => Response.json({ approvals: [] })) as typeof fetch;
  const queryClient = new QueryClient();
  useOverlayStore.setState({ lastEventSeqs: { resume: 42 } });
  try {
    transport.configureCookieAuthentication(true); base.configureRemoteAPIBase("desktop");
    const remoteSource = openSessionEventSource({ applyEvent() {}, queryClient, sessionID: "resume", syncMessages: true, token: "must-not-leak" });
    assert.equal(calls[0].url, "/d/desktop/api/sessions/resume/events?after=42");
    assert.equal(calls[0].options?.withCredentials, true);
    remoteSource.close(); assert.equal(calls[0].closed, true);
    transport.configureCookieAuthentication(false);
    const desktopSource = openSessionEventSource({ applyEvent() {}, queryClient, sessionID: "native", syncMessages: true, token: "startup" });
    assert.match(calls[1].url, /token=startup/);
    assert.equal(calls[1].options?.withCredentials, false);
    desktopSource.close();
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    globalThis.EventSource = previousSource; globalThis.fetch = previousFetch;
    transport.configureCookieAuthentication(false); useOverlayStore.getState().clearSession("resume"); queryClient.clear();
  }
});

test("remote router keeps browser selection under desktop-scoped deep links", async () => {
  const { createMemoryHistory } = await import("@tanstack/react-router");
  const { createElement } = await import("react");
  const { createRemoteRouter } = await server.ssrLoadModule("/src/remote/router.ts");
  const history = createMemoryHistory({ initialEntries: ["/d/desktop/s/session_one"] });
  const router = createRemoteRouter("desktop", () => createElement("div"), history);
  await router.load();
  assert.equal(router.state.location.pathname, "/s/session_one");
  assert.equal(history.location.pathname, "/d/desktop/s/session_one");
  assert.deepEqual(parseRemoteRoute(history.location.pathname), { desktopID: "desktop", sessionID: "session_one", pairing: false });
  await router.navigate({ to: "/", search: { session: "session_two" } });
  assert.equal(router.state.location.pathname, "/");
  assert.equal(history.location.pathname, "/d/desktop/");
  assert.equal(router.state.location.search.session, "session_two");
  await router.navigate({ to: "/s/session_three", search: {} });
  assert.equal(router.state.location.pathname, "/s/session_three");
  assert.equal(history.location.pathname, "/d/desktop/s/session_three");
  await router.navigate({ to: "/", search: { draft: "1", project: "existing_project" } });
  assert.equal(history.location.pathname, "/d/desktop/");
  assert.equal(router.state.location.search.draft, "1");
  assert.equal(router.state.location.search.project, "existing_project");
  assert.equal(router.state.location.search.session, undefined);
});

test("remote conversation search calls the canonical scoped POST with cookie authentication", async () => {
  const previous = globalThis.fetch;
  let call: { url: string; init?: RequestInit };
  globalThis.fetch = (async (url: string, init?: RequestInit) => { call = { url, init }; return Response.json({ messages: [], matchTerms: ["canonical"] }); }) as typeof fetch;
  transport.configureCookieAuthentication(true); base.configureRemoteAPIBase("desktop");
  try {
    const result = await client.searchMessagesInSession("", "session", { query: "canonical" });
    assert.equal(call!.url, "/d/desktop/api/sessions/session/messages/search");
    assert.equal(call!.init?.method, "POST");
    assert.equal(JSON.parse(call!.init?.body as string).query, "canonical");
    assert.equal(call!.init?.credentials, "same-origin");
    assert.deepEqual(result.matchTerms, ["canonical"]);
  } finally { globalThis.fetch = previous; transport.configureCookieAuthentication(false); }
});

test("phone authorization page has one code field and Connect without submitting on mount", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { PairPage } = await server.ssrLoadModule("/src/remote/PairPage.tsx");
  const queryClient = new QueryClient();
  const previous = globalThis.fetch;
  let requested = false;
  globalThis.fetch = (async () => { requested = true; throw new Error("must only submit on Connect"); }) as typeof fetch;
  try {
    const markup = renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(PairPage, { desktopID: "a", initialCode: "code", onConnected() {} })));
    assert.equal((markup.match(/<input/g) || []).length, 1);
    assert.match(markup, />Connect<\/button>/);
    assert.doesNotMatch(markup, /Browser name|Waiting for desktop approval/);
    assert.equal(requested, false);
  } finally { globalThis.fetch = previous; queryClient.clear(); }
});
