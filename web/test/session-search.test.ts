import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement as h, type ReactNode } from "react";

import type { Message, Project, Session } from "../src/api/client.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "Event", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { useSessionMessageSearch } = await server.ssrLoadModule("/src/hooks/useSessionMessageSearch.ts");
const { SessionSearchDialog } = await server.ssrLoadModule("/src/components/SessionSearchDialog.tsx");
const { ArchivedSessionsSettings } = await server.ssrLoadModule("/src/components/settings/ArchivedSessionsSettings.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
after(() => dom.window.close());

const date = "2026-01-01T00:00:00Z";
const newer = "2026-02-01T00:00:00Z";
const makeSession = (id: string, overrides: Partial<Session> = {}): Session => ({
  id, title: "Conversation " + id, provider: "", model: "", activeMode: "chat", modeLease: "none",
  approvalMode: "auto", pinned: false, pinnedOrder: 0, createdAt: date, updatedAt: date,
  lastActivityAt: date, archivedAt: date, running: false, backgroundProcessCount: 0, ...overrides,
});
const makeSessions = (count: number) => Array.from({ length: count }, (_, i) => makeSession(String(i).padStart(3, "0")));
const makeHit = (sessionID: string, text = "Needle in " + sessionID, overrides: Partial<Message> = {}): Message => ({
  id: "message-" + sessionID, sessionID, turnID: "turn-" + sessionID, role: "assistant", kind: "text", text,
  parts: text.trim() ? [{ type: "text", text }] : [], turnIndex: 1, createdAt: date, ...overrides,
});
const reply = (messages: Message[], matchTerms: string[] = []) => Response.json({ messages, matchTerms });
const unavailable = () => Response.json({ error: "history_search_unavailable" }, { status: 503 });

type SearchRequest = { sessionIDs: string[]; query: string; limit: number; signal: AbortSignal };

function mockSearch(t: TestContext, respond: (request: SearchRequest) => Response | Promise<Response>) {
  const requests: SearchRequest[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(new URL(String(url), window.location.href).pathname.endsWith("/sessions/search"), String(url));
    assert.equal(init.method, "POST");
    assert.ok(init.signal);
    const request = { ...JSON.parse(String(init.body)), signal: init.signal } as SearchRequest;
    requests.push(request);
    return respond(request);
  });
  return requests;
}

async function mount(t: TestContext) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity, retry: false } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  return {
    client, container,
    render: (view: ReactNode) => act(async () => root.render(
      h(QueryClientProvider, { client }, h(AppTooltipProvider, null, view)),
    )),
  };
}

type SearchOptions = Parameters<typeof import("../src/hooks/useSessionMessageSearch.ts").useSessionMessageSearch>[0];
type SearchState = ReturnType<typeof import("../src/hooks/useSessionMessageSearch.ts").useSessionMessageSearch>;

async function mountSearch(t: TestContext) {
  const ui = await mount(t);
  let state: SearchState;
  function Probe(props: SearchOptions) {
    state = useSessionMessageSearch(props);
    return null;
  }
  return {
    state: () => state,
    render: (query: string, sessions: Session[], active = true) => ui.render(h(Probe, { query, sessions, active, token: "token" })),
    unmount: () => ui.render(null),
  };
}

const tick = (ms = 15) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function waitFor(predicate: () => boolean, label: string) {
  for (let attempt = 0; attempt < 120 && !predicate(); attempt++) await tick();
  assert.ok(predicate(), label);
}

test("searches every unique session across the 100 and 200 boundaries, newest first", async t => {
  const requests = mockSearch(t, ({ sessionIDs, limit }) => reply(sessionIDs.slice(0, limit).map(id => makeHit(id))));
  const search = await mountSearch(t);
  await search.render("needle", []);
  await tick(200);
  assert.equal(search.state().waiting, false);
  await search.render(" \t", makeSessions(1));
  await tick(200);
  assert.equal(requests.length, 0);

  for (const count of [100, 101, 200, 201]) {
    const sessions = makeSessions(count);
    const last = sessions.at(-1)!;
    sessions.push({ ...last, lastActivityAt: "", updatedAt: newer }, makeSession(" " + last.id + " "), makeSession(" "));
    const from = requests.length;
    await search.render(" needle ", sessions);
    await waitFor(() => !search.state().waiting && search.state().messages.length === count, "all dense hits returned for " + count);
    const batches = requests.slice(from);
    assert.deepEqual(batches.map(batch => batch.sessionIDs.length), Array.from(
      { length: Math.ceil(count / 100) }, (_, i) => Math.min(100, count - i * 100),
    ));
    assert.ok(batches.every(batch => batch.limit === 100 && batch.query === "needle"));
    const orderedIDs = [last.id, ...sessions.slice(0, count - 1).map(session => session.id)];
    assert.deepEqual(batches.flatMap(batch => batch.sessionIDs), orderedIDs);
    assert.deepEqual(search.state().messages.map(message => message.sessionID), orderedIDs);
    const total = requests.length;
    await search.render("needle", [...sessions].reverse());
    assert.equal(search.state().messages.length, count);
    assert.equal(requests.length, total, "the same scope in a different order reuses the query");
  }
});

test("merges out-of-order batches, skips duplicate hits, and continues after a batch fails", async t => {
  const pending: PromiseWithResolvers<Response>[] = [];
  const requests = mockSearch(t, () => {
    const response = Promise.withResolvers<Response>();
    pending.push(response);
    return response.promise;
  });
  const search = await mountSearch(t);
  await search.render("needle", makeSessions(401));
  await waitFor(() => pending.length === 3, "three concurrent batches");
  await tick();
  assert.equal(pending.length, 3, "remaining batches wait for a slot");

  await act(async () => pending[1].resolve(reply([makeHit("100"), makeHit("000", "Later excerpt")], ["NEEDLE", "later"])));
  await waitFor(() => pending.length === 4, "next batch starts after an out-of-order response");
  await act(async () => pending[2].resolve(unavailable()));
  await waitFor(() => pending.length === 5, "a failed batch frees its slot");
  const first = makeHit("000", "First relevant excerpt", { turnID: "first-turn", role: "user" });
  await act(async () => {
    pending[4].resolve(reply([makeHit("400")], [" later ", "tail"]));
    pending[3].resolve(reply([makeHit("300")]));
    pending[0].resolve(reply([makeHit("000", " "), first, first], ["needle", "first", ""]));
  });

  await waitFor(() => !search.state().waiting, "all batches settle");
  assert.equal(requests.length, 5);
  assert.equal(search.state().isPartial, true);
  assert.equal(search.state().isError, false);
  assert.deepEqual(search.state().messages, [first, makeHit("100"), makeHit("300"), makeHit("400")]);
  assert.deepEqual(search.state().matchTerms, ["needle", "first", "later", "tail"]);
});

test("changing keywords cancels outstanding requests before debounce and isolates late replies", async t => {
  const oldReplies: PromiseWithResolvers<Response>[] = [];
  const requests = mockSearch(t, ({ query, sessionIDs }) => {
    if (query === "old") {
      const response = Promise.withResolvers<Response>();
      oldReplies.push(response);
      return response.promise;
    }
    return reply([makeHit(sessionIDs[0], "New excerpt")]);
  });
  const search = await mountSearch(t);
  const sessions = makeSessions(401);
  await search.render("old", sessions);
  await waitFor(() => oldReplies.length === 3, "old search in flight");
  await search.render("new", sessions);
  assert.ok(requests.every(request => request.signal.aborted));
  assert.equal(requests.length, 3, "the new keyword is still debouncing");
  assert.equal(search.state().waiting, true);
  assert.deepEqual(search.state().messages, []);
  assert.equal(search.state().isPartial || search.state().isError, false);
  await waitFor(() => !search.state().waiting && search.state().messages.length === 5, "new search settles");

  await act(async () => {
    oldReplies[0].resolve(reply([makeHit("000", "Old excerpt")]));
    oldReplies[1].resolve(unavailable());
    oldReplies[2].reject(new DOMException("Request cancelled", "AbortError"));
  });
  await tick();
  assert.equal(requests.filter(request => request.query === "old").length, 3, "cancelled search starts no more batches");
  assert.ok(search.state().messages.every(message => message.text === "New excerpt"));
  assert.equal(search.state().isPartial || search.state().isError, false);
});

test("clearing, closing, changing scope and unmounting cancel in-flight searches", async t => {
  const replies: PromiseWithResolvers<Response>[] = [];
  const requests = mockSearch(t, ({ sessionIDs }) => {
    if (sessionIDs[0] === "replacement") return reply([makeHit("replacement")]);
    const response = Promise.withResolvers<Response>();
    replies.push(response);
    return response.promise;
  });
  const search = await mountSearch(t);
  const sessions = makeSessions(1);
  const exits = [
    () => search.render("", sessions),
    () => search.render("closing", sessions, false),
    () => search.render("scope", [makeSession("replacement")]),
    () => search.unmount(),
  ];
  for (const [index, query] of ["clearing", "closing", "scope", "unmounting"].entries()) {
    await search.render(query, sessions);
    await waitFor(() => replies.length === index + 1, query + " request in flight");
    const request = requests.at(-1)!;
    await exits[index]();
    assert.equal(request.signal.aborted, true, query + " aborts the HTTP request");
    await act(async () => replies[index].resolve(reply([makeHit("000", "Old scope")])));
    if (query === "scope") {
      await waitFor(() => !search.state().waiting, "changed scope settles");
      assert.deepEqual(search.state().messages.map(message => message.sessionID), ["replacement"]);
    }
  }
});

const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const notice = () => document.querySelector('[role="status"]')?.textContent;
function inputFor(screen: "global" | "archive") {
  const input = document.querySelector<HTMLInputElement>(screen === "global"
    ? 'input[aria-label="' + translate("rail.searchPlaceholder") + '"]'
    : 'input[placeholder="' + translate("archivedSessions.searchPlaceholder") + '"]');
  assert.ok(input);
  return input;
}
function typeQuery(screen: "global" | "archive", query: string) {
  return act(async () => {
    const input = inputFor(screen);
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}

test("global search preserves relevance, latest activity, highlighting and keyboard message navigation", async t => {
  const sessions = makeSessions(201);
  sessions[0].title = "needle";
  const newest = sessions.at(-1)!;
  newest.lastActivityAt = newer;
  sessions.push({ ...newest, lastActivityAt: date });
  mockSearch(t, ({ sessionIDs, limit }) => reply(sessionIDs.filter(id => id !== "000").slice(0, limit).map(id => makeHit(id))));
  const ui = await mount(t);
  const selections: unknown[] = [];
  const openChanges: boolean[] = [];
  await ui.render(h(SessionSearchDialog, {
    open: true, projects: [], sessions, token: "token",
    onSelect: (selection: unknown) => selections.push(selection),
    onOpenChange: (open: boolean) => openChanges.push(open),
  }));
  await typeQuery("global", "needle");
  await waitFor(() => options().length === 50, "global display limit applied after merge");
  assert.equal(options()[0].textContent, "needle");
  assert.ok(options()[1].textContent?.includes(newest.title));
  assert.equal(options().filter(option => option.textContent?.includes(newest.title)).length, 1);
  assert.equal(options()[1].querySelector("mark")?.textContent, "Needle");
  for (const key of ["ArrowDown", "Enter"]) {
    await act(async () => inputFor("global").dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  }
  assert.deepEqual(selections, [{ sessionID: newest.id, turnID: "turn-" + newest.id, messageRole: "assistant" }]);
  assert.deepEqual(openChanges, [false]);
});

for (const screen of ["global", "archive"] as const) {
  test(screen + " searches provider-specific display names, generated versions and raw model IDs", async t => {
    const { useModelDisplayNameStore } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
    const { byKey } = useModelDisplayNameStore.getState();
    const sessions = [
      makeSession("first", { provider: "local_agent:qoder", model: "auto" }),
      makeSession("second", { provider: "local_agent:other", model: "auto" }),
      makeSession("third", { provider: "api", model: "claude-opus-5-5" }),
    ];
    mockSearch(t, () => reply([]));
    const ui = await mount(t);
    t.after(() => useModelDisplayNameStore.setState({ byKey }));
    useModelDisplayNameStore.setState({ byKey: { "local_agent:qoder:auto": "My reviewer" } });
    ui.client.setQueryData(queryKeys.archivedSessions(), { sessions });
    ui.client.setQueryData(queryKeys.projects(), { projects: [] });
    await ui.render(screen === "global"
      ? h(SessionSearchDialog, { open: true, projects: [], sessions, token: "token", onSelect() {}, onOpenChange() {} })
      : h(ArchivedSessionsSettings, { token: "token" }));
    const matches = () => {
      const content = (screen === "global" ? document.querySelector('[role="dialog"]')! : ui.container).textContent!;
      return sessions.filter(session => content.includes(session.title)).map(session => session.id);
    };
    await typeQuery(screen, "my reviewer");
    assert.deepEqual(matches(), ["first"]);
    await typeQuery(screen, "auto");
    assert.deepEqual(matches(), ["first", "second"]);
    await typeQuery(screen, "Claude Opus 5.5");
    assert.deepEqual(matches(), ["third"]);
  });

  test(screen + " search reports partial and full failures while retaining available matches", async t => {
    const sessions = makeSessions(201);
    const projects: Project[] = [
      { id: "a", name: "Alpha", rootDirs: [], createdAt: date, updatedAt: date, lastActivityAt: date },
      { id: "b", name: "Beta", rootDirs: [], createdAt: date, updatedAt: date, lastActivityAt: date },
    ];
    sessions[0].projectID = sessions[1].projectID = sessions[2].projectID = projects[1].id;
    sessions[0].title = "Needle local";
    sessions[200].projectID = projects[0].id;
    const archivedOrder = [sessions[1], sessions[0], ...sessions.slice(2)];
    mockSearch(t, ({ query, sessionIDs }) => {
      if (query === "local" || sessionIDs.includes("100")) return unavailable();
      const hits = query === "needle" ? sessionIDs.filter(id => ["001", "200"].includes(id)) : [];
      return reply(hits.map(id => makeHit(id)));
    });

    const ui = await mount(t);
    ui.client.setQueryData(queryKeys.archivedSessions(), { sessions: archivedOrder });
    ui.client.setQueryData(queryKeys.projects(), { projects });
    await ui.render(screen === "global"
      ? h(SessionSearchDialog, { open: true, projects, sessions, token: "token", onSelect: () => {}, onOpenChange: () => {} })
      : h(ArchivedSessionsSettings, { token: "token" }));
    const visible = () => (screen === "global" ? document.querySelector('[role="dialog"]')! : ui.container).textContent;

    await typeQuery(screen, "needle");
    await waitFor(() => notice() === translate("rail.searchPartial"), "partial results reported");
    assert.ok(visible()?.includes("Needle local"));
    assert.ok(visible()?.includes("Needle in 001"));
    assert.ok(visible()?.includes("Needle in 200"));

    if (screen === "archive") {
      const headings = [...ui.container.querySelectorAll("h3")];
      assert.deepEqual(headings.map(heading => heading.textContent), ["Alpha", "Beta"]);
      const [alpha, beta] = headings.map(heading => heading.closest("section")!.textContent!);
      assert.ok(alpha.includes("Needle in 200"));
      assert.ok(beta.includes(translate("archivedSessions.sessionCount", { count: 3 })));
      const messageIndex = beta.indexOf("Needle in 001");
      assert.ok(messageIndex >= 0 && messageIndex < beta.indexOf("Needle local"));
      assert.ok(!beta.includes(sessions[2].title));
    }

    await typeQuery(screen, "local");
    assert.equal(notice(), undefined, "old error is hidden while the next keyword debounces");
    assert.ok(!visible()?.includes("Needle in 200"));
    await waitFor(() => notice() === translate("rail.searchFailed"), "full failure reported");
    assert.ok(visible()?.includes("Needle local"));
    assert.ok(!visible()?.includes("Needle in 001"));

    await typeQuery(screen, "absent");
    await waitFor(() => notice() === translate("rail.searchPartial"), "partial failure reported with no matches");
    assert.ok(!visible()?.includes(translate("rail.searchEmpty")));
  });
}
