import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useState } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "HTMLElement", "Event"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
Object.defineProperty(globalThis, "self", { configurable: true, value: dom.window });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let focused = false;
Object.defineProperty(document, "hasFocus", { configurable: true, value: () => focused });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createRootRoute, createRoute, createRouter, createMemoryHistory, RouterProvider } = await import("@tanstack/react-router");
const server = await createTestViteServer();
const { SessionAttentionProvider, useSessionAttentionSessions } = await server.ssrLoadModule("/src/components/SessionAttentionProvider.tsx");
const { useInputFlowStore } = await server.ssrLoadModule("/src/state/inputFlowStore.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
after(() => dom.window.close());

for (const kind of ["approval", "question"]) {
  test(`fixed assistant ${kind} attention resolves from its canonical session outside the ordinary list`, async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } } });
    const assistantID = `assistant-${kind}`;
    client.setQueryData(queryKeys.assistant(), { assistant: { sessionID: assistantID }, memories: [] });
    client.setQueryData(queryKeys.sessions(), { sessions: [{ id: "ordinary", title: "Other conversation", running: false }] });
    client.setQueryData(queryKeys.session(assistantID), { id: assistantID, title: "Puddy", running: true });
    client.setQueryData(queryKeys.approvals(assistantID), { approvals: kind === "approval" ? [{ id: "approval", title: "Allow task" }] : [] });
    client.setQueryData(queryKeys.approvals("ordinary"), { approvals: [] });
    const identity = { id: "turn:question", sessionID: assistantID };
    useInputFlowStore.setState({ requests: [], attentionRequests: kind === "question" ? [identity] : [], drafts: {} });
    client.setQueryData(queryKeys.inputRequest(assistantID, identity.id), { ...identity, status: "awaiting_user", title: "Choose a plan",
      args: { title: "Choose a plan", type: "form", steps: [{ id: "plan", type: "text_input", title: "Plan" }] } });
    let setReading: (ids: string[]) => void;
    let attention: string[] = [];
    function Probe() { attention = [...useSessionAttentionSessions()]; return null; }
    function Fixture() {
      const [reading, update] = useState(["ordinary"]);
      setReading = update;
      return createElement(SessionAttentionProvider, { token: "test", activeSessionIDs: [assistantID], readSessionIDs: reading }, createElement(Probe));
    }
    const rootRoute = createRootRoute();
    const route = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Fixture });
    const router = createRouter({ routeTree: rootRoute.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/"] }) });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      focused = false;
      await act(async () => { await router.load(); root.render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))); });
      assert.deepEqual(attention, [assistantID], "mounted background assistant still needs attention");
      await act(async () => { focused = true; window.dispatchEvent(new Event("focus")); });
      assert.deepEqual(attention, [assistantID], "viewing a different conversation cannot clear assistant attention");
      await act(async () => setReading([assistantID]));
      assert.deepEqual(attention, [], "only the focused, expanded assistant view owns the pending UI");
      assert.deepEqual(client.getQueryData<{ sessions: { id: string }[] }>(queryKeys.sessions())!.sessions.map(session => session.id), ["ordinary"]);
    } finally {
      await act(async () => root.unmount());
      client.clear(); host.remove();
      useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });
    }
  });
}

test("visible idle parent keeps background approval polling while child sessions are active", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } } });
  const parentID = "parent-session";
  const requestedURLs: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    requestedURLs.push(String(input));
    return Response.json({});
  };
  client.setQueryData(queryKeys.assistant(), { assistant: { sessionID: "" }, memories: [] });
  client.setQueryData(queryKeys.sessions(), { sessions: [{ id: parentID, title: "Parent", running: false }] });
  client.setQueryData(queryKeys.approvals(parentID), { approvals: [] });
  useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });

  function Fixture() {
    return createElement(SessionAttentionProvider, { token: "test", activeSessionIDs: [parentID], readSessionIDs: [parentID] }, null);
  }
  const rootRoute = createRootRoute();
  const route = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Fixture });
  const router = createRouter({ routeTree: rootRoute.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const currentRefetchInterval = () => {
    const query = client.getQueryCache().find({ queryKey: queryKeys.approvals(parentID) });
    assert.ok(query, "approvals query should exist");
    const observer = query.observers.find(item => item.options.enabled !== false);
    assert.ok(observer, "active approvals observer should exist");
    assert.equal(observer.options.refetchIntervalInBackground, true);
    const interval = observer.options.refetchInterval;
    return typeof interval === "function" ? interval(query as never) : interval;
  };
  try {
    focused = false;
    await act(async () => { await router.load(); root.render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))); });
    assert.equal(currentRefetchInterval(), false);
    assert.equal(requestedURLs.some(url => url.includes("/children")), false, "passive child observer must not trigger /children requests");

    await act(async () => {
      client.setQueryData(queryKeys.children(parentID), {
        children: [{ status: "running", session: { running: true }, pendingApprovals: 0, pendingUserInputs: 0 }],
      });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(currentRefetchInterval(), 5000);
    assert.equal(requestedURLs.some(url => url.includes("/children")), false);

    await act(async () => {
      client.setQueryData(queryKeys.children(parentID), {
        children: [{ status: "completed", session: { running: false }, pendingApprovals: 0, pendingUserInputs: 0 }],
      });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(currentRefetchInterval(), false);
  } finally {
    await act(async () => root.unmount());
    client.clear(); host.remove();
    globalThis.fetch = originalFetch;
    useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });
  }
});

test("non-visible idle parent with cached active child keeps approval polling and rail attention", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } } });
  const parentID = "parent-session";
  const otherID = "other-session";
  const requestedURLs: string[] = [];
  let currentApprovals: { id: string; title: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    requestedURLs.push(url);
    if (url.includes("/approvals")) return Response.json({ approvals: currentApprovals });
    return Response.json({});
  };
  client.setQueryData(queryKeys.assistant(), { assistant: { sessionID: "" }, memories: [] });
  client.setQueryData(queryKeys.sessions(), {
    sessions: [
      { id: parentID, title: "Parent", running: false },
      { id: otherID, title: "Other", running: false },
    ],
  });
  client.setQueryData(queryKeys.approvals(otherID), { approvals: [] });
  useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });

  let attention: string[] = [];
  function Probe() { attention = [...useSessionAttentionSessions()]; return null; }
  function Fixture() {
    return createElement(SessionAttentionProvider, { token: "test", activeSessionIDs: [otherID], readSessionIDs: [otherID] }, createElement(Probe));
  }
  const rootRoute = createRootRoute();
  const route = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Fixture });
  const router = createRouter({ routeTree: rootRoute.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const activeParentObservers = () => {
    const query = client.getQueryCache().find({ queryKey: queryKeys.approvals(parentID) });
    return {
      query,
      observers: query ? query.observers.filter(item => item.options.enabled !== false) : [],
    };
  };
  try {
    focused = false;
    await act(async () => { await router.load(); root.render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))); });
    assert.equal(activeParentObservers().observers.length, 0);
    assert.deepEqual(attention, []);
    assert.equal(requestedURLs.some(url => url.includes("/children")), false, "passive child observer must not trigger /children requests");

    currentApprovals = [{ id: "child-approval", title: "Allow child tool" }];
    await act(async () => {
      client.setQueryData(queryKeys.approvals(parentID), { approvals: currentApprovals });
      client.setQueryData(queryKeys.children(parentID), {
        children: [{ status: "running", session: { running: true }, pendingApprovals: 0, pendingUserInputs: 0 }],
      });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    const active = activeParentObservers();
    assert.equal(active.observers.length, 1);
    const observer = active.observers[0];
    assert.equal(observer.options.refetchIntervalInBackground, true);
    const interval = observer.options.refetchInterval;
    assert.equal(typeof interval === "function" ? interval(active.query as never) : interval, 5000);
    assert.deepEqual(attention, [parentID]);
    assert.equal(requestedURLs.some(url => url.includes("/children")), false);

    currentApprovals = [];
    await act(async () => {
      client.setQueryData(queryKeys.approvals(parentID), { approvals: [] });
      client.setQueryData(queryKeys.children(parentID), {
        children: [{ status: "completed", session: { running: false }, pendingApprovals: 0, pendingUserInputs: 0 }],
      });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(activeParentObservers().observers.length, 0);
    assert.deepEqual(attention, []);
  } finally {
    await act(async () => root.unmount());
    client.clear(); host.remove();
    globalThis.fetch = originalFetch;
    useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });
  }
});
