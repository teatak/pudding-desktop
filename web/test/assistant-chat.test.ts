import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "sessionStorage", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "Event", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  IntersectionObserver: class { observe() {} disconnect() {} },
});
Object.defineProperty(globalThis, "self", { configurable: true, value: dom.window });
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
dom.window.HTMLElement.prototype.scrollIntoView ??= () => {};
dom.window.HTMLElement.prototype.scrollTo ??= () => {};
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } = await import("@tanstack/react-router");
const server = await createTestViteServer();
const { useAssistantChat } = await server.ssrLoadModule("/src/hooks/useAssistantChat.ts");
const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { AssistantActionsMenu } = await server.ssrLoadModule("/src/components/assistant/AssistantActionsMenu.tsx");
const { RailPanelMenuButton } = await server.ssrLoadModule("/src/components/session-rail/RailPanelLayout.tsx");
const { SidebarProvider } = await server.ssrLoadModule("/src/components/ui/sidebar.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { ClientCapabilitiesContext, desktopCapabilities, remoteCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
const { DEFAULT_ASSISTANT_APPEARANCE } = await server.ssrLoadModule("/src/components/assistant/AssistantAvatar.tsx");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
async function waitFor(predicate: () => boolean, label: string) {
  const deadline = Date.now() + 3000;
  while (!predicate() && Date.now() < deadline) await act(tick);
  assert.ok(predicate(), label);
}
const providers = [{ id: "fixture", displayName: "Fixture", protocol: "openai-compatible", models: [{ id: "first" }, { id: "second" }] }];

function assistantSnapshot(sessionID?: string) {
  return { assistant: {
    id: "personal", appearanceHistory: [], appearanceFavorites: [], name: "", userName: "", appearance: DEFAULT_ASSISTANT_APPEARANCE,
    sessionID, revision: 1, createdAt: "2026-10-23T00:00:00Z", updatedAt: "2026-10-23T00:00:00Z",
  }, memories: [] };
}

async function setup({ withModels = true, unboundAssistant = false, antigravityModels = [], codexModels = [], lastModel = { provider: "fixture", model: "first" } }: {
  withModels?: boolean;
  unboundAssistant?: boolean;
  antigravityModels?: string[];
  codexModels?: string[];
  lastModel?: { provider: string; model: string };
} = {}) {
  setLocale("zh-CN");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.agents(), { agents: antigravityModels.length ? [
    { id: "local_agent:antigravity", displayName: "Antigravity", command: "agy", args: ["acp"], enabled: true },
  ] : [] });
  client.setQueryData(queryKeys.providers(), { providers: withModels ? providers : [] });
  if (unboundAssistant) {
    const snapshot = assistantSnapshot();
    client.setQueryData(queryKeys.assistant(), snapshot);
    client.setQueryData([...queryKeys.assistant(), "chat"], snapshot);
  }
  useDraftStore.setState({ model: lastModel });
  const requests: { body: any; resolve: (response: Response) => void }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    const { pathname, searchParams } = new URL(String(url), "http://localhost");
    const availableModels = (ids: string[]) => ids.map(id => ({ id, displayName: id, reasoningOptions: [], defaultReasoning: "" }));
    if (pathname.endsWith("/desktop/acp-catalog") && searchParams.get("provider") === "local_agent:antigravity") {
      return Promise.resolve(Response.json({
        status: antigravityModels.length ? "ready" : "not_installed",
        models: availableModels(antigravityModels),
        image: true, audio: false, embeddedContext: false,
      }));
    }
    if (pathname.endsWith("/desktop/codex/account")) {
      const accounts = codexModels.length ? [{ id: "personal", signedIn: true, planEnabled: true }] : [];
      return Promise.resolve(Response.json({ installed: true, active: accounts[0]?.id ?? "", pending: false, accounts }));
    }
    if (pathname.endsWith("/desktop/codex/models")) {
      assert.equal(searchParams.get("account"), "personal");
      return Promise.resolve(Response.json({ models: availableModels(codexModels) }));
    }
    assert.ok(String(url).endsWith("/assistant/open"), String(url));
    return new Promise(resolve => requests.push({ body: JSON.parse(String(init?.body)), resolve }));
  };
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  let chat: ReturnType<typeof useAssistantChat>;
  function Probe() {
    chat = useAssistantChat("test", true);
    return chat.data?.assistant?.sessionID ? createElement("textarea", { defaultValue: "keep this draft" }) : null;
  }
  await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(Probe))); await tick(); });
  await waitFor(() => requests.length === 1, "initial assistant request");
  return {
    client, container, requests,
    async respond(index: number, sessionID?: string) {
      await act(async () => {
        requests[index].resolve(Response.json(assistantSnapshot(sessionID)));
        await tick();
      });
      await waitFor(() => chat.isSuccess && !chat.isFetching && chat.data?.assistant?.sessionID === sessionID, "assistant response applied");
    },
    get chat() { return chat; },
    async changeModel(model: string) { await act(async () => { useDraftStore.getState().setModel({ provider: "fixture", model }); await tick(); }); },
    async catalog(available: boolean) { await act(async () => { client.setQueryData(queryKeys.providers(), { providers: available ? providers : [] }); await tick(); }); },
    async cleanup() { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; },
  };
}

test("switching models keeps the assistant conversation and input mounted without reopening it", async () => {
  const ui = await setup();
  try {
    ui.client.setQueryData(queryKeys.projects(), { projects: [] });
    ui.client.setQueryData(queryKeys.session("assistant-session"), { id: "assistant-session", projectID: "" });
    await ui.respond(0, "assistant-session");
    assert.equal(ui.client.getQueryState(queryKeys.projects())?.isInvalidated, false, "opening no longer provisions a project");

    const input = ui.container.querySelector("textarea")!;
    assert.ok(input);
    input.focus();
    input.setSelectionRange(5, 9);
    await ui.changeModel("second");
    assert.equal(ui.chat.isPending, false);
    assert.equal(ui.chat.data.assistant.sessionID, "assistant-session");
    assert.equal(ui.container.querySelector("textarea"), input);
    assert.equal(document.activeElement, input);
    assert.equal(input.selectionStart, 5);
    assert.equal(input.selectionEnd, 9);
    await ui.catalog(false);
    await ui.catalog(true);
    assert.equal(ui.container.querySelector("textarea"), input);
    assert.equal(ui.requests.length, 1, "model and catalog changes do not reopen an existing assistant conversation");
  } finally { await ui.cleanup(); }
});

test("configuring the first model still binds the assistant's initial conversation", async () => {
  const ui = await setup({ withModels: false });
  try {
    assert.deepEqual(ui.requests[0].body, { locale: "zh-CN", appearance: DEFAULT_ASSISTANT_APPEARANCE });
    await ui.respond(0);
    assert.equal(ui.chat.isPending, false, "without models the setup screen is available");
    await ui.changeModel("second");
    assert.equal(ui.requests.length, 1);
    await ui.catalog(true);
    assert.equal(ui.chat.isPending, true, "wait for the first assistant conversation before showing a composer");
    assert.equal(ui.requests.length, 2);
    assert.deepEqual(ui.requests[1].body, { locale: "zh-CN", provider: "fixture", model: "second", appearance: DEFAULT_ASSISTANT_APPEARANCE });
    await ui.respond(1, "assistant-session");
    assert.equal(ui.chat.data.assistant.sessionID, "assistant-session");
    await ui.changeModel("first");
    assert.equal(ui.requests.length, 2);
  } finally { await ui.cleanup(); }
});

test("desktop Puddy can start with the user's Antigravity model and no API profile", async () => {
  const selection = { provider: "local_agent:antigravity", model: "flash" };
  const ui = await setup({ withModels: false, antigravityModels: ["pro", "flash"], lastModel: selection });
  try {
    assert.deepEqual(ui.requests[0].body, { locale: "zh-CN", ...selection, appearance: DEFAULT_ASSISTANT_APPEARANCE });
    await ui.respond(0, "agy-assistant");
    assert.equal(ui.chat.data.assistant.sessionID, "agy-assistant");
  } finally { await ui.cleanup(); }
});

for (const withModels of [true, false]) {
  test(`desktop Puddy starts with the remembered Codex model ${withModels ? "when an API default is also available" : "without an API profile"}`, async () => {
    const selection = { provider: "local_agent:codex", model: "second-codex" };
    const ui = await setup({ withModels, codexModels: ["first-codex", "second-codex"], lastModel: selection });
    try {
      assert.deepEqual(ui.requests[0].body, { locale: "zh-CN", ...selection, appearance: DEFAULT_ASSISTANT_APPEARANCE });
      await ui.respond(0, "codex-assistant");
      assert.equal(ui.chat.data.assistant.sessionID, "codex-assistant");
      assert.equal(ui.requests.length, 1);
    } finally { await ui.cleanup(); }
  });
}

test("a signed-out Codex choice allows Puddy to open with its configured API profile", async () => {
  const ui = await setup({ lastModel: { provider: "local_agent:codex", model: "unavailable" } });
  try {
    assert.equal(ui.requests[0].body.provider, "fixture");
    await ui.respond(0, "api-assistant");
    assert.equal(ui.chat.data.assistant.sessionID, "api-assistant");
  } finally { await ui.cleanup(); }
});

test("an existing unbound Puddy waits for its remembered Codex model before creating the conversation", async () => {
  const selection = { provider: "local_agent:codex", model: "second-codex" };
  const ui = await setup({ unboundAssistant: true, codexModels: ["first-codex", "second-codex"], lastModel: selection });
  try {
    assert.deepEqual(ui.requests[0].body, { locale: "zh-CN", ...selection, appearance: DEFAULT_ASSISTANT_APPEARANCE });
    await ui.respond(0, "codex-assistant");
    assert.equal(ui.requests.length, 1);
  } finally { await ui.cleanup(); }
});

test("reuses cached assistant profile with sessionID immediately without posting /assistant/open", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const cachedSnapshot = {
    assistant: {
      id: "personal",
      appearanceHistory: [],
      appearanceFavorites: [],
      name: "Puddy",
      userName: "",
      appearance: DEFAULT_ASSISTANT_APPEARANCE,
      sessionID: "cached-assistant-session",
      revision: 1,
      createdAt: "2026-10-23T00:00:00Z",
      updatedAt: "2026-10-23T00:00:00Z",
    },
    memories: [],
  };
  client.setQueryData(queryKeys.assistant(), cachedSnapshot);
  const requests: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url) => {
    const target = String(url);
    requests.push(target);
    if (target.endsWith("/providers")) return Promise.resolve(Response.json({ providers: [] }));
    return Promise.resolve(Response.json(cachedSnapshot));
  };
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  let chat!: ReturnType<typeof useAssistantChat>;
  function Probe() {
    chat = useAssistantChat("test", true);
    return chat.data?.assistant?.sessionID ? createElement("div", { "data-session": chat.data.assistant.sessionID }) : null;
  }
  try {
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
      await tick();
    });
    assert.equal(chat.isPending, false);
    assert.equal(chat.isSuccess, true);
    assert.equal(chat.data?.assistant?.sessionID, "cached-assistant-session");
    assert.equal(container.querySelector('[data-session="cached-assistant-session"]') !== null, true);
    assert.deepEqual(
      requests.filter(url => url.includes("/assistant")),
      [],
      "must not call /assistant/open or /assistant when sessionID is already cached",
    );
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    globalThis.fetch = originalFetch;
  }
});

async function projectMenuFixture(surface = "sidebar", capabilities = desktopCapabilities) {
  setLocale("en");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const project = { id: "assistant-project", name: "Puddy", rootDirs: [], createdAt: "2026-11-06T00:00:00Z", updatedAt: "2026-11-06T00:00:00Z", lastActivityAt: "2026-11-06T00:00:00Z" };
  let directories = { rootDirs: [] as string[] };
  const otherProject = { ...project, id: "ordinary-project", rootDirs: ["/puddy-work"] };
  const session = { id: "assistant-session" };
  client.setQueryData(queryKeys.projects(), { projects: [otherProject] });
  client.setQueryData(queryKeys.sessions(), { sessions: [{ id: "ordinary" }] });
  client.setQueryData(queryKeys.projectBrowserRoots(session.id), { roots: [] });
  client.setQueryData(queryKeys.projectBrowserRoots("ordinary"), { roots: [] });
  client.setQueryData(queryKeys.settings(), { settings: {} });
  const requests: { method: string; url: string; body: any; resolve: (value: Response) => void }[] = [];
  const originalFetch = globalThis.fetch;
  const originalBridge = (window as any).puddingElectronDesktop;
  (window as any).puddingElectronDesktop = { pickDirectories: async () => ["/puddy-work"], getHomeDirectory: async () => "/home" };
  globalThis.fetch = (url, init) => new Promise(resolve => {
    const request = { url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, resolve };
    requests.push(request);
    if (request.method === "GET" && request.url.endsWith("/sessions/assistant-session/directories")) resolve(Response.json(directories));
    if (request.method === "GET" && request.url.endsWith("/command-approvals")) resolve(Response.json({ projectDirs: ["/temporary"], grantCount: 1, reusedCount: 0, approvalReasons: {} }));
  });
  let opens = 0;
  const menu = createElement(AssistantActionsMenu, { token: "fixture", session, surface });
  const contents = surface === "sidebar" ? createElement(SidebarProvider, null,
    createElement(RailPanelMenuButton, { label: "Puddy", icon: createElement("span"), action: menu, onClick: () => { opens++; } })) : menu;
  const rootRoute = createRootRoute();
  const route = createRoute({ getParentRoute: () => rootRoute, path: "/", component: () =>
    createElement(ClientCapabilitiesContext.Provider, { value: capabilities }, createElement(AppTooltipProvider, null, contents)) });
  const router = createRouter({ routeTree: rootRoute.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/?assistant=true"] }), isServer: false });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => { await router.load(); root.render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))); await tick(); });
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(item => item.textContent?.trim().startsWith(label))!;
  return {
    client, requests, router, container, get opens() { return opens; },
    async menuItem(key: string) {
      await act(async () => {
        container.querySelector<HTMLElement>("[data-assistant-actions-menu], [data-assistant-menu]")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        await tick();
      });
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === translate(key));
      assert.ok(item, `menu entry ${key}`);
      await act(async () => { item.click(); await tick(); });
      if (key === "project.manageDirectories") {
        await waitFor(() => Boolean(button(translate("project.addFolder"))), "directory editor is ready");
      }
    },
    async removeFolder() { await act(async () => {
      const label = translate("project.removeDirectory").replace("{name}", "puddy-work");
      const remove = [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.getAttribute("aria-label") === label);
      assert.ok(remove, "saved folder can be removed");
      remove.click(); await tick();
    }); },
    async addFolder() { await act(async () => { button(translate("project.addFolder")).click(); await tick(); }); },
    async save() { await act(async () => { document.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); await tick(); }); },
    async response(request: typeof requests[number], status = 200) {
      await act(async () => {
        if (status === 200) directories = { ...directories, ...request.body };
        request.resolve(Response.json(status === 200 ? directories : { error: "failed" }, { status }));
        await tick();
      });
    },
    async revoke() { await act(async () => { button(translate("commandApproval.revoke")).click(); await tick(); }); },
    async cleanup() { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; (window as any).puddingElectronDesktop = originalBridge; },
  };
}

for (const surface of ["sidebar", "toolbar"]) test(`assistant ${surface} menu manages persistent directories without a project and refreshes its files`, async () => {
  const ui = await projectMenuFixture(surface);
  const folderLabel = () => document.querySelector('[role="dialog"] [data-project-directory="/puddy-work"]')?.textContent?.trim();
  try {
    await ui.menuItem("project.manageDirectories");
    assert.equal(document.querySelector('[role="dialog"] input'), null, "folder management has no project name field");
    assert.equal(ui.opens, 0, "opening actions must not navigate into the conversation");
    assert.equal(ui.container.querySelector("button button"), null, "menu actions are siblings of the navigation button");
    await ui.addFolder();
    assert.equal(folderLabel(), "puddy-work", "the selected directory is visible by name");
    await ui.save();
    const request = ui.requests.find(item => item.method === "PUT")!;
    assert.ok(request.url.endsWith("/sessions/assistant-session/directories"));
    assert.deepEqual(request.body, { rootDirs: ["/puddy-work"] });
    await ui.response(request);
    await waitFor(() => !document.querySelector('[role="dialog"]'), "editor closes after save");
    assert.equal(ui.client.getQueryState(queryKeys.projectBrowserRoots("assistant-session"))?.isInvalidated, true);
    assert.equal(ui.client.getQueryState(queryKeys.projectBrowserRoots("ordinary"))?.isInvalidated, false);
    assert.deepEqual(ui.client.getQueryData<any>(queryKeys.sessions()).sessions, [{ id: "ordinary" }], "assistant is not inserted into ordinary chats");
    assert.deepEqual(ui.client.getQueryData<any>(queryKeys.projects()).projects.map((item: any) => item.id), ["ordinary-project"], "directory editing keeps the assistant hidden and does not merge ordinary projects");
    assert.equal(ui.requests.some(item => item.method === "POST" || item.method === "PATCH" || item.url.endsWith("/projects")), false, "directory editing cannot create or rebind conversations");
    await ui.menuItem("project.manageDirectories");
    assert.equal(folderLabel(), "puddy-work", "reopening shows the saved directory");
    await ui.removeFolder();
    await ui.save();
    const removal = ui.requests.filter(item => item.method === "PUT")[1];
    assert.deepEqual(removal.body, { rootDirs: [] });
    await ui.response(removal);
    await waitFor(() => !document.querySelector('[role="dialog"]'), "removal closes the editor");
  } finally { await ui.cleanup(); }
});

test("failed directory edit keeps the draft and retries the same session", async () => {
  const ui = await projectMenuFixture();
  try {
    await ui.menuItem("project.manageDirectories");
    assert.equal(document.querySelector('[role="dialog"] input'), null, "folder management has no project name field");
    await ui.addFolder();
    await ui.save();
    const first = ui.requests.find(item => item.method === "PUT")!;
    await ui.response(first, 500);
    assert.ok(document.querySelector('[role="dialog"]'));
    assert.deepEqual(ui.client.getQueryData<any>(queryKeys.sessionDirectories("assistant-session")).rootDirs, []);
    await ui.save();
    const retry = ui.requests.filter(item => item.method === "PUT")[1];
    assert.deepEqual(retry.body, first.body);
    await ui.response(retry);
    await waitFor(() => !document.querySelector('[role="dialog"]'), "successful retry closes editor");
  } finally { await ui.cleanup(); }
});

test("assistant menu exposes temporary directory grants and revokes them for its own session", async () => {
  const ui = await projectMenuFixture();
  try {
    await ui.menuItem("commandApproval.title");
    await waitFor(() => document.querySelector('[data-temporary-directory-grants]')?.textContent?.includes("/temporary") === true, "temporary directory is shown");
    await ui.revoke();
    const request = ui.requests.find(item => item.method === "DELETE")!;
    assert.ok(request.url.endsWith("/sessions/assistant-session/command-approvals"));
    await act(async () => { request.resolve(Response.json({ projectDirs: [], grantCount: 0, reusedCount: 0, approvalReasons: {} })); await tick(); });
    await waitFor(() => !document.querySelector('[data-temporary-directory-grants]'), "revoked directories disappear");
  } finally { await ui.cleanup(); }
});

test("remote capabilities do not expose or fetch assistant project management", async () => {
  const ui = await projectMenuFixture("sidebar", remoteCapabilities);
  try {
    assert.equal(ui.container.querySelector("[data-assistant-actions-menu]"), null);
    assert.deepEqual(ui.requests, []);
  } finally { await ui.cleanup(); }
});

test("seasonal dress-up notice offsets the jump-latest dock and clears it when dismissed", async () => {
  const { AssistantSeasonalNotice } = await server.ssrLoadModule("/src/components/assistant/AssistantSeasonalNotice.tsx");
  const { TranscriptView } = await server.ssrLoadModule("/src/components/transcript/TranscriptView.tsx");
  const { useAssistantSeasonalStore } = await server.ssrLoadModule("/src/state/assistantSeasonalStore.ts");
  const RealDate = globalThis.Date;
  const OriginalResizeObserver = globalThis.ResizeObserver;
  const originalCSS = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  const observers = new Map<Element, { callback: ResizeObserverCallback; disconnected: boolean }>();
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: {} });
  globalThis.Date = class extends RealDate {
    constructor(...args: ConstructorParameters<typeof Date>) {
      super(...(args.length ? args : [2026, 11, 15, 12] as [number, number, number, number]));
    }
  } as DateConstructor;
  globalThis.ResizeObserver = class {
    #callback: ResizeObserverCallback;
    #targets: Element[] = [];
    constructor(callback: ResizeObserverCallback) { this.#callback = callback; }
    observe(target: Element) {
      this.#targets.push(target);
      observers.set(target, { callback: this.#callback, disconnected: false });
    }
    unobserve() {}
    disconnect() {
      for (const target of this.#targets) {
        const entry = observers.get(target);
        if (entry) entry.disconnected = true;
      }
    }
  } as typeof ResizeObserver;

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  client.setQueryData(queryKeys.assistant(), assistantSnapshot("assistant-session"));
  useAssistantSeasonalStore.getState().reset();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.hasAttribute("data-assistant-seasonal")) {
      return { x: 0, y: 0, width: 240, height: 30, top: 0, right: 240, bottom: 30, left: 0, toJSON() {} };
    }
    return originalRect.call(this);
  };
  try {
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            "div",
            { className: "pudding-conversation" },
            createElement(TranscriptView, {
              hasItems: true,
              hasMoreHistory: false,
              isError: false,
              isFetchingNextPage: false,
              isLoading: false,
              isLoadingHistory: false,
              isPending: false,
              jumpLatestSignal: 0,
              onJumpLatest() {},
              onLoadHistory() {},
              searchSlot: "primary",
              searchState: { terms: [] },
              sessionID: "assistant-session",
              showJumpLatest: true,
              token: "token",
              turns: [],
            }),
            createElement(AssistantSeasonalNotice, { token: "token", sessionID: "assistant-session" }),
          ),
        ),
      );
    });
    const conversation = host.querySelector<HTMLElement>(".pudding-conversation")!;
    const dock = host.querySelector<HTMLElement>(".pudding-conversation-bottom-dock")!;
    const notice = host.querySelector<HTMLElement>('[data-assistant-seasonal="christmas"]')!;
    assert.ok(notice);
    assert.ok(dock.querySelector("[data-transcript-jump-latest]"));
    assert.match(dock.style.bottom, /--pudding-composer-bottom-dock-offset/);
    assert.equal(
      conversation.style.getPropertyValue("--pudding-composer-bottom-dock-offset"),
      "calc(30px + var(--pudding-composer-bottom-dock-gap, 0.5rem))",
    );

    const noticeObserver = observers.get(notice)!;
    assert.ok(noticeObserver);
    await act(async () => {
      noticeObserver.callback(
        [{ borderBoxSize: [{ blockSize: 52, inlineSize: 200 }] } as unknown as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });
    assert.equal(
      conversation.style.getPropertyValue("--pudding-composer-bottom-dock-offset"),
      "calc(52px + var(--pudding-composer-bottom-dock-gap, 0.5rem))",
    );

    const dismiss = host.querySelector<HTMLButtonElement>("[data-seasonal-dismiss]")!;
    await act(async () => { dismiss.click(); });
    assert.equal(host.querySelector("[data-assistant-seasonal]"), null);
    assert.equal(conversation.style.getPropertyValue("--pudding-composer-bottom-dock-offset"), "");
    assert.equal(noticeObserver.disconnected, true);
  } finally {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    await act(async () => root.unmount());
    client.clear();
    useAssistantSeasonalStore.getState().reset();
    host.remove();
    globalThis.Date = RealDate;
    globalThis.ResizeObserver = OriginalResizeObserver;
    if (originalCSS) Object.defineProperty(globalThis, "CSS", originalCSS);
    else Reflect.deleteProperty(globalThis, "CSS");
  }
});

function mockPreviewAudio(t: import("node:test").TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: class { async resume() {} async close() {} } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "AudioContext", original);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  });
}

async function desktopCallFixture(t: import("node:test").TestContext, windows = false) {
  setLocale("zh-CN");
  const { AssistantLiveEntry, AssistantAppearanceVoice } = await server.ssrLoadModule("/src/components/assistant/AssistantLiveSetup.tsx");
  const { useAssistantLive, closeAssistantCall, saveCallOptions } = await server.ssrLoadModule("/src/state/assistantLiveStore.ts");
  const { AssistantLivePanel } = await server.ssrLoadModule("/src/components/assistant/AssistantLive.tsx");
  const { closeSettings, useSettingsDialogStore } = await server.ssrLoadModule("/src/state/settingsDialogStore.ts");
  const client = new QueryClient({ defaultOptions: {
    queries: { staleTime: 5000, retry: false, gcTime: Infinity },
    mutations: { retry: false, gcTime: Infinity },
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const oldPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
  const oldBridge = (window as any).puddingElectronDesktop;
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const sessionID = "assistant-live-test";
  const oldShell = document.documentElement.dataset.shell;
  if (windows) document.documentElement.dataset.shell = "electron-windows";
  Object.defineProperty(navigator, "platform", { value: windows ? "Win32" : "MacIntel", configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: window.localStorage, configurable: true });
  let permissions = 0;
  (window as any).puddingElectronDesktop = { requestDesktopPermission: async () => {
    permissions++;
    return { supported: true, microphone: true };
  } };
  const api = { inputOwner: "", configured: true, openai: false, failConnect: false, locked: false, bindingReads: 0,
    catalogReads: [] as string[], loadModels: async (id: string) => Response.json({ models: id === "oa"
      ? [{ id: "gpt-live-1.2", thinkingLevels: ["none", "low", "medium", "high", "xhigh"], video: true }]
      : ["gemini-live-1", "gemini-4-live"].map(id => ({ id, thinkingLevels: ["minimal", "low", "medium", "high"], video: true })) }),
    vadInstalled: true, vadRunning: false, installs: 0, cancels: 0 };
  const starts: any[] = [];
  const previews: any[] = [];
  let emitState: (patch: Record<string, unknown>) => void;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === `/sessions/${sessionID}/assistant-tasks`) return Response.json({ tasks: [] });
    if (String(url).endsWith("/audio/bindings")) {
      api.bindingReads++;
      assert.equal(String(url), `/sessions/${sessionID}/audio/bindings`);
      return Response.json({ bindings: { inputOwner: api.inputOwner } });
    }
    if (String(url).startsWith("/settings/audio/runtime")) {
      const path = String(url);
      if (path === "/settings/audio/runtime/install?profile=live") {
        assert.equal(init.method, "POST");
        api.installs++;
        api.vadRunning = true;
      } else if (path === "/settings/audio/runtime/cancel?profile=live") {
        assert.equal(init.method, "POST");
        api.cancels++;
        api.vadRunning = false;
      } else assert.equal(path, "/settings/audio/runtime?profile=live");
      return Response.json({ ok: true, profile: "live", installed: api.vadInstalled, running: api.vadRunning,
        state: api.vadRunning ? "downloading" : api.vadInstalled ? "installed" : "idle",
        platformKey: "darwin_arm64", release: "runtime-v1", required: [], missing: [] });
    }
    if (String(url) === "/assistant/live/preview") {
      previews.push(JSON.parse(init.body));
      return Response.json({ error: "live_credentials" }, { status: 400 });
    }
    if (String(url).startsWith("/assistant/live/models?")) {
      const id = new URL(String(url), "http://localhost").searchParams.get("profileID")!;
      api.catalogReads.push(id);
      return api.loadModels(id);
    }
    if (windows && String(url) === "/assistant/live/control") {
      const { id, action } = JSON.parse(init.body);
      assert.equal(id, "call-1");
      emitState({ muted: action === "mute" });
      return new Response(null, { status: 204 });
    }
    assert.equal(String(url), "/assistant/live");
    if (api.locked) return Response.json({ error: "credential_storage_unavailable" }, { status: 503 });
    if (init?.method !== "POST") return Response.json({
      voices: [{ id: "tutor", names: ["Bodi", "Lumi", "Varo"] }, { id: "center", names: ["Charon", "Fola"] }],
      profiles: [
        ...(api.openai ? [{ id: "oa", name: "OpenAI", provider: "openai" }] : []),
        ...(api.configured ? [{ id: "official", name: "Google" }] : []),
      ],
      openaiVoices: api.openai ? [{ id: "zh", names: ["bailin", "tanyang"] }, { id: "en", names: ["marin"] }] : undefined,
      openaiToolModels: [
        { id: "gpt-6-luna", thinkingLevels: ["none", "low", "medium", "high", "xhigh"] },
        { id: "gpt-6-sol", thinkingLevels: ["none", "low", "medium", "high", "xhigh"] },
        { id: "gpt-6.3-astra", thinkingLevels: ["low", "medium", "high", "xhigh"] },
      ],
    });
    starts.push(JSON.parse(init.body));
    if (api.failConnect) return Response.json({ error: "live_credentials" }, { status: 400 });
    let closeStream: () => void;
    return new Response(new ReadableStream({
      start(stream) {
        const initial = { id: "call-" + starts.length, phase: "connected", muted: false, speaking: false,
          level: 0, user: "你好", answer: "", receipt: "", seconds: 0 };
        const encode = (patch: Record<string, unknown>) => new TextEncoder().encode(JSON.stringify({ ...initial, ...patch }) + "\n");
        emitState = patch => stream.enqueue(encode(patch));
        if (windows) emitState({ phase: "connecting" });
        const data = encode({});
        stream.enqueue(data.slice(0, data.indexOf(228) + 1));
        stream.enqueue(data.slice(data.indexOf(228) + 1));
        closeStream = () => stream.close();
        init.signal.addEventListener("abort", closeStream);
      },
      cancel() { init.signal.removeEventListener("abort", closeStream); },
    }));
  });
  const render = async (capabilities: typeof desktopCapabilities, id = sessionID, appearance = DEFAULT_ASSISTANT_APPEARANCE) => act(async () => {
    root.render(createElement(QueryClientProvider, { client }, createElement(ClientCapabilitiesContext.Provider, { value: capabilities },
      createElement(AppTooltipProvider, null, createElement(AssistantLiveEntry, { token: "test", sessionID: id, appearance }),
        createElement(AssistantLivePanel, { token: "test", appearance })))));
    await tick();
  });
  const renderVoiceEditor = (appearance: typeof DEFAULT_ASSISTANT_APPEARANCE, onChange: (look: typeof appearance) => void) => act(async () => {
    root.render(createElement(QueryClientProvider, { client },
      createElement(AssistantAppearanceVoice, { token: "test", sessionID, appearance, onChange })));
    await tick();
  });
  const button = (key: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(el => el.getAttribute("aria-label") === translate(key) || el.textContent?.trim() === translate(key));
  const click = async (key: string) => act(async () => { assert.ok(button(key), key); button(key)!.click(); await tick(); });
  const pick = async (key: string, name: string) => {
    await waitFor(() => !!button(key), key);
    await click(key);
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent === name);
    assert.ok(option, name);
    await act(async () => { option.click(); await tick(); });
  };
  t.after(async () => {
    await act(async () => { closeAssistantCall(); closeSettings(); root.unmount(); });
    client.clear(); host.remove();
    for (const suffix of ["", ".google", ".openai"]) window.localStorage.removeItem("pudding.live." + sessionID + suffix);
    for (const profile of ["google.official", "openai.oa"]) window.localStorage.removeItem("pudding.live-models.v1." + profile);
    if (oldPlatform) Object.defineProperty(navigator, "platform", oldPlatform);
    else Reflect.deleteProperty(navigator, "platform");
    if (oldShell == null) delete document.documentElement.dataset.shell;
    else document.documentElement.dataset.shell = oldShell;
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
    (window as any).puddingElectronDesktop = oldBridge;
  });
  return { api, render, button, click, pick, client, permissions: () => permissions, sessionID, starts, previews, useAssistantLive, closeAssistantCall,
    saveCallOptions, closeSettings, useSettingsDialogStore, renderVoiceEditor,
    update: (patch: Record<string, unknown>) => act(async () => { emitState(patch); await tick(); }) };
}

test("Live only captures video on request, switches sources and releases tracks on stop, disconnect and late permission", async t => {
  const { render, button, click, sessionID, saveCallOptions, useAssistantLive, update, closeAssistantCall } = await desktopCallFixture(t);
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  t.after(() => {
    if (previous) Object.defineProperty(navigator, "mediaDevices", previous);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
  const tracks: { stop: ReturnType<typeof t.mock.fn>; onended?: () => void }[] = [];
  function capture(options: MediaStreamConstraints) {
    assert.equal(options.audio, false);
    const track = { stop: t.mock.fn() };
    tracks.push(track);
    return { getTracks: () => [track], getVideoTracks: () => [track] };
  }
  let cancelPick = true;
  const devices = {
    getUserMedia: async (options: MediaStreamConstraints) => capture(options),
    getDisplayMedia: async (options: MediaStreamConstraints) => {
      if (cancelPick) throw new DOMException("cancelled", "NotAllowedError");
      return capture(options);
    },
  };
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: devices });
  t.mock.method(window.HTMLCanvasElement.prototype, "getContext", () => ({}));
  t.mock.method(window.HTMLMediaElement.prototype, "play", async () => {});
  saveCallOptions(sessionID, { profileID: "official", model: "gemini-live-1", voice: "Bodi" });
  await render(desktopCapabilities);
  await click("live.call");
  await waitFor(() => useAssistantLive.getState().call?.state.id === "call-1", "audio call");
  assert.equal(button("live.camera"), undefined);
  await update({ video: "frames" });
  assert.equal(tracks.length, 0);
  await click("live.camera");
  assert.equal(button("live.camera")!.getAttribute("aria-pressed"), "true");
  await click("live.shareScreen");
  assert.equal(tracks[0].stop.mock.callCount(), 0);
  cancelPick = false;
  await click("live.shareScreen");
  assert.equal(tracks[0].stop.mock.callCount(), 1);
  assert.equal(button("live.shareScreen")!.getAttribute("aria-pressed"), "true");
  await update({ video: "frames", muted: true });
  assert.equal(tracks[1].stop.mock.callCount(), 0);
  await act(async () => tracks[1].onended!());
  assert.equal(button("live.stopSharing"), undefined);
  await click("live.camera");
  await click("live.stopSharing");
  assert.equal(tracks[2].stop.mock.callCount(), 1);
  await click("live.camera");
  await update({ phase: "reconnecting" });
  assert.equal(tracks[3].stop.mock.callCount(), 1);
  await update({ video: "frames" });
  assert.equal(tracks.length, 4);
  const pending = Promise.withResolvers<void>();
  devices.getUserMedia = async options => { await pending.promise; return capture(options); };
  await click("live.camera");
  await act(async () => { closeAssistantCall(); pending.resolve(); await tick(); });
  assert.equal(tracks[4].stop.mock.callCount(), 1);
  assert.equal(useAssistantLive.getState().view.stream, undefined);
});

test("Live keeps captures for just this call and prioritizes only outstanding work", async t => {
  const { render, button, click, sessionID, saveCallOptions, useAssistantLive, update, closeAssistantCall } = await desktopCallFixture(t);
  saveCallOptions(sessionID, { profileID: "official", model: "gemini-4-live", voice: "Bodi" });
  await render(desktopCapabilities);
  await click("live.call");
  await waitFor(() => useAssistantLive.getState().call?.state.id === "call-1", "first call");
  const status = () => document.querySelector('[role="status"]')?.textContent;
  const recording = () => document.body.textContent?.includes(translate("live.diagnosticRecording"));
  assert.equal(recording(), false);
  await update({ audioDiagnostics: "recording" });
  assert.equal(recording(), true);
  await update({ thinking: true });
  assert.equal(recording(), false);
  assert.equal(status(), translate("transcript.thinking"));
  await update({ thinking: true, speaking: true });
  assert.equal(status(), translate("live.speaking"));
  assert.ok(button("live.stop"));
  await update({});
  assert.equal(status(), translate("live.listening"));
  const photo = { id: "photo", name: "photo.jpg", mime: "image/jpeg", url: "/photo.jpg", size: 100, attachmentKey: "photo" };
  const screen = { id: "screen", name: "screen.png", mime: "image/png", url: "/screen.png", size: 120, attachmentKey: "screen" };
  const preview = () => button("imageLightbox.title")?.querySelector("img");
  assert.equal(preview(), undefined);
  await update({ newCaptures: [photo] });
  assert.equal(preview()?.alt, photo.name);
  await update({ newCaptures: [screen] });
  await update({ level: 0.2, turnIDs: ["earlier"] });
  assert.equal(preview()?.alt, screen.name);
  await click("imageLightbox.title");
  await waitFor(() => !!button("imageLightbox.previous"), "open capture gallery");
  await click("imageLightbox.previous");
  assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes(photo.name));
  await click("imageLightbox.close");
  await waitFor(() => !button("imageLightbox.close"), "return to call after switching images");
  const task = (id: string, status: string) => ({ id, sessionID, title: id, status });
  const visible = () => Array.from(document.querySelectorAll("[data-assistant-task]"), el => el.getAttribute("data-assistant-task"));
  await update({ activities: [task("draft", "running"), task("check", "approval_required"), task("next", "queued")] });
  assert.deepEqual(visible(), ["check"]);
  assert.equal(preview()?.alt, screen.name);
  const more = [...document.querySelectorAll("button")].find(el =>
    el.getAttribute("aria-label") === translate("session.showMore").replace("{count}", "2"));
  assert.ok(more);
  await act(async () => { more.click(); await tick(); });
  assert.deepEqual(visible(), ["check", "draft", "next"]);
  await update({ activities: [task("reply", "input_required")] });
  assert.deepEqual(visible(), ["reply"]);
  await act(async () => { document.querySelector<HTMLButtonElement>('[data-assistant-task="reply"] button')!.click(); await tick(); });
  assert.equal(useAssistantLive.getState().compact, true);
  await update({ turnIDs: ["earlier", "done"] });
  assert.deepEqual(visible(), []);
  assert.equal(preview()?.alt, screen.name);
  await act(async () => { closeAssistantCall(); await tick(); });
  await click("live.call");
  await waitFor(() => useAssistantLive.getState().call?.state.id === "call-2", "second call");
  assert.equal(preview(), undefined);
  assert.deepEqual(visible(), []);
});

test("Windows Live waits for VAD, keeps mute and the same call across device changes and releases on hangup", async t => {
  const { api, render, button, click, sessionID, starts, useAssistantLive, permissions, saveCallOptions, update, closeAssistantCall } = await desktopCallFixture(t, true);
  const replace = (object: object, key: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { configurable: true, value });
    t.after(() => { if (old) Object.defineProperty(object, key, old); else Reflect.deleteProperty(object, key); });
  };
  const track = () => ({ enabled: true, readyState: "live", onended: null as (() => void) | null, stop: t.mock.fn() });
  const mic = track(), headset = track(), fallback = track(), late = track();
  const pending = Promise.withResolvers<void>();
  let route = "built-in", unplugging = false;
  const capture = t.mock.fn(async (options: MediaStreamConstraints) => {
    assert.deepEqual(options, { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false }, video: false });
    if (unplugging) {
      unplugging = false;
      throw new DOMException("", "NotFoundError");
    }
    if (route === "late") await pending.promise;
    const current = route === "built-in" ? mic : route === "headset" ? headset : route === "late" ? late : fallback;
    return { getAudioTracks: () => [current] };
  });
  const devices = Object.assign(new window.EventTarget(), {
    getUserMedia: capture,
    enumerateDevices: t.mock.fn(async () => [{ kind: "audioinput", deviceId: "default", groupId: route }]),
  });
  replace(navigator, "mediaDevices", devices);
  replace(globalThis, "location", window.location);
  const close = t.mock.fn();
  const port = { onmessage: undefined as undefined | ((e: { data: ArrayBuffer | string }) => void), postMessage: t.mock.fn(), close: t.mock.fn() };
  replace(globalThis, "AudioContext", class {
    audioWorklet = { async addModule() {} };
    async resume() {}
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    close = close;
  });
  replace(globalThis, "AudioWorkletNode", class { port = port; connect() {} disconnect() {} });
  const socket = { send: t.mock.fn(), close: t.mock.fn(), onmessage: undefined as undefined | ((e: { data: ArrayBuffer }) => void) };
  const urls: URL[] = [];
  replace(globalThis, "WebSocket", class {
    static OPEN = 1;
    constructor(url: URL) { urls.push(url); return Object.assign(socket, { bufferedAmount: 0, readyState: 1 }); }
  });
  api.openai = true;
  api.vadInstalled = false;
  saveCallOptions(sessionID, { profileID: "oa", model: "gpt-live-1.2", voice: "marin", thinkingLevel: "medium" });
  await render(remoteCapabilities);
  assert.equal(button("live.call"), undefined);
  await render(desktopCapabilities);
  await click("live.call");
  await waitFor(() => !!button("voice.runtimeDownload"), "only the Live model is required");
  assert.equal(capture.mock.callCount(), 0);
  await click("voice.runtimeDownload");
  await waitFor(() => api.installs === 1, "install Live VAD");
  api.vadInstalled = true;
  api.vadRunning = false;
  await waitFor(() => useAssistantLive.getState().call?.state.phase === "connected", "audio connected");
  assert.equal(api.bindingReads, 1, "Live checks the ordinary microphone owner before takeover");
  assert.equal(permissions(), 0);
  assert.equal(capture.mock.callCount(), 1);
  assert.equal(starts[0].webRTC, undefined);
  assert.deepEqual(urls.map(url => [url.protocol, url.pathname, url.searchParams.get("id")]), [["ws:", "/assistant/live/audio", "call-1"]]);
  const block = new Int16Array(480).fill(42).buffer;
  socket.onmessage!({ data: block });
  assert.equal(port.postMessage.mock.calls[0].arguments[0], block);
  port.onmessage!({ data: block });
  await click("live.mute");
  assert.equal(mic.enabled, false);
  port.onmessage!({ data: block });
  devices.dispatchEvent(new Event("devicechange"));
  await waitFor(() => devices.enumerateDevices.mock.callCount() === 2, "check unchanged mic");
  assert.equal(capture.mock.callCount(), 1, "unrelated devices must not restart the microphone");
  route = "headset";
  devices.dispatchEvent(new Event("devicechange"));
  await waitFor(() => mic.stop.mock.callCount() === 1, "new default input");
  assert.equal(headset.enabled, false);
  assert.equal(port.postMessage.mock.calls.at(-1)?.arguments[0], "input_changed");
  port.onmessage!({ data: "input_changed" });
  port.onmessage!({ data: block });
  await click("live.unmute");
  assert.equal(headset.enabled, true);
  port.onmessage!({ data: block });
  assert.deepEqual(socket.send.mock.calls.map(c => c.arguments[0]), [block, new ArrayBuffer(960), "input_changed", new ArrayBuffer(960), block]);
  route = "fallback";
  unplugging = true;
  headset.readyState = "ended";
  headset.onended!();
  await waitFor(() => !!fallback.onended, "retry when the fallback is not yet ready");
  assert.equal(fallback.enabled, true);
  assert.equal(urls.length, 1);
  assert.equal(starts.length, 1);
  assert.equal(socket.close.mock.callCount(), 0);
  route = "late";
  devices.dispatchEvent(new Event("devicechange"));
  await waitFor(() => capture.mock.callCount() === 5, "replacement pending");
  await update({ phase: "ended" });
  pending.resolve();
  await waitFor(() => late.stop.mock.callCount() === 1, "late device released");
  assert.equal(fallback.stop.mock.callCount(), 1);
  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(socket.close.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);

  // A second call can offer H.264 while continuing to use the Windows
  // microphone bridge. An audio-only answer should still connect.
  replace(globalThis, "RTCPeerConnection", class {});
  replace(globalThis, "RTCRtpSender", { getCapabilities: () => ({ codecs: [{ mimeType: "video/H264" }] }) });
  route = "built-in";
  await act(async () => { closeAssistantCall(); await tick(); });
  await click("live.call");
  await waitFor(() => useAssistantLive.getState().call?.state.id === "call-2", "RTC-capable Windows call");
  assert.equal(starts[1].webRTC, true);
  assert.equal(urls[1].pathname, "/assistant/live/audio");
  assert.equal(button("live.camera"), undefined);
  await update({ phase: "ended" });
});

test("Windows microphone denial and missing input fail before contacting the Live provider", async t => {
  const { render, click, sessionID, starts, useAssistantLive, saveCallOptions, closeAssistantCall } = await desktopCallFixture(t, true);
  const old = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  t.after(() => { if (old) Object.defineProperty(navigator, "mediaDevices", old); else Reflect.deleteProperty(navigator, "mediaDevices"); });
  saveCallOptions(sessionID, { profileID: "official", model: "gemini-4-live", voice: "Bodi", thinkingLevel: "medium" });
  await render(desktopCapabilities);
  for (const [name, code] of [["NotAllowedError", "live_permission"], ["NotFoundError", "live_device"]]) {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { async getUserMedia() { throw new DOMException("", name); } } });
    await click("live.call");
    await waitFor(() => useAssistantLive.getState().call?.state.phase === "failed", name);
    assert.equal(useAssistantLive.getState().call.state.error, code);
    assert.equal(starts.length, 0);
    await act(async () => closeAssistantCall());
  }
});

test("Mac calls wait for the Live detector download before asking for the mic, including one-click redial", async t => {
  const { api, render, button, click, pick, permissions, sessionID, starts } = await desktopCallFixture(t);
  api.vadInstalled = false;
  await render(desktopCapabilities);
  await click("live.call");
  await pick("live.model", "Gemini Live 1");
  await waitFor(() => !!button("live.start") && !button("live.start")!.disabled, "ready to dial");
  await click("live.start");
  await waitFor(() => !!button("voice.runtimeDownload"), "offer VAD download");
  assert.equal(api.installs, 0);
  await click("voice.runtimeDownload");
  await waitFor(() => !!button("voice.runtimeCancel"), "downloading VAD");
  await click("voice.runtimeCancel");
  await waitFor(() => api.cancels === 1 && !button("voice.runtimeCancel"), "download canceled");
  assert.equal(permissions(), 0);
  assert.equal(starts.length, 0);

  const saved = { profileID: "official", model: "gemini-4-live", voice: "Bodi" };
  window.localStorage.setItem("pudding.live." + sessionID, JSON.stringify({ ...saved, history: false, keepNotes: false }));
  await click("live.call");
  await waitFor(() => !!button("voice.runtimeDownload"), "one-click call also requires VAD");
  await click("voice.runtimeDownload");
  await waitFor(() => api.installs === 2 && !!button("voice.runtimeCancel"), "download restarted");
  assert.equal(permissions(), 0);
  api.vadInstalled = true;
  api.vadRunning = false;
  await waitFor(() => starts.length === 1, "resume call after installation");
  assert.equal(permissions(), 1);
  assert.deepEqual(starts[0], { ...saved, thinkingLevel: "medium", language: "zh-CN", sessionID, history: true, keepNotes: true });
  assert.deepEqual(JSON.parse(window.localStorage.getItem("pudding.live." + sessionID)!), { ...saved, thinkingLevel: "medium" });
});

test("Mac call waits for consent, remembers a separate voice model and never replaces an active recording silently", async t => {
  const { api, render, button, click, pick, permissions, sessionID, starts, useAssistantLive, closeAssistantCall, saveCallOptions } = await desktopCallFixture(t);
  await render(remoteCapabilities);
  assert.equal(button("live.call"), undefined);
  await render(desktopCapabilities);
  await click("live.call");
  await waitFor(() => !!button("live.model"), "manual first choice");
  assert.equal(button("live.model")?.textContent, translate("live.selectModel"));
  assert.equal(button("live.start")?.disabled, true);
  await pick("live.model", "Gemini Live 1");
  await waitFor(() => !!button("live.start") && !button("live.start")!.disabled, "initial consent ready");
  assert.equal(button("live.thinkingLevel")?.textContent, translate("provider.reasoningEffort.medium"));
  assert.equal(document.querySelector('[role="dialog"] [role="switch"]'), null);
  assert.equal(permissions(), 0);
  assert.equal(starts.length, 0);
  await click("live.start");
  await waitFor(() => useAssistantLive.getState().call?.state.user === "你好", "streamed UTF-8 captions");
  assert.equal(starts[0].model, "gemini-live-1");
  assert.equal(starts[0].language, "zh-CN");
  assert.equal(starts[0].thinkingLevel, "medium");
  assert.equal(starts[0].keepNotes, true);
  assert.equal(starts[0].voice, "Achird");
  assert.equal(JSON.parse(window.localStorage.getItem("pudding.live." + sessionID)!).voice, "");
  assert.equal(starts[0].history, true);
  assert.equal(starts[0].sessionID, sessionID);
  await act(async () => { closeAssistantCall(); await tick(); });
  saveCallOptions(sessionID, { profileID: "official", model: "gemini-4-live", voice: "Bodi" });
  await render(desktopCapabilities, sessionID, { ...DEFAULT_ASSISTANT_APPEARANCE, voice: "Leda" });
  api.inputOwner = "ordinary";
  await click("live.call");
  await waitFor(() => !!button("live.replace"), "recording takeover requires confirmation");
  await click("live.thinkingLevel");
  const levels = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  assert.deepEqual(levels.map(el => el.textContent), ["live.fast", "provider.reasoningEffort.low",
    "provider.reasoningEffort.medium", "provider.reasoningEffort.high"].map(key => translate(key)));
  await act(async () => { levels[3].click(); await tick(); });
  assert.equal(permissions(), 1);
  assert.equal(starts.length, 1);
  await click("live.replace");
  await waitFor(() => starts.length === 2, "second call connected");
  assert.deepEqual(starts[1], { profileID: "official", model: "gemini-4-live", thinkingLevel: "high", language: "zh-CN", history: true, voice: "Bodi", keepNotes: true, sessionID, replaceOwner: "ordinary" });
  await act(async () => { closeAssistantCall(); await tick(); });
  api.inputOwner = "";
  (window as any).puddingElectronDesktop.getSystemLocale = async () => "ja";
  await act(async () => { setLocale("system"); await tick(); });
  await click("live.call");
  await waitFor(() => starts.length === 3, "remembered settings allow one-click calling");
  assert.equal(starts[2].model, "gemini-4-live");
  assert.equal(starts[2].language, "ja");
  assert.equal("language" in JSON.parse(window.localStorage.getItem("pudding.live." + sessionID)!), false);
  assert.equal(starts[2].thinkingLevel, "high");
  assert.equal(starts[2].voice, "Bodi");
  assert.equal(starts[2].history, true);
  assert.equal(starts[2].keepNotes, true);
});

test("Mac call explains the missing Google profile before a first session exists and reloads it after settings", async t => {
  const { api, render, button, click, pick, permissions, starts, closeSettings, useSettingsDialogStore } = await desktopCallFixture(t);
  api.configured = false;
  await render(desktopCapabilities, "");
  await click("live.call");
  await waitFor(() => !!button("live.configure"), "show the Google requirement");
  assert.equal(api.bindingReads, 0);
  await click("live.configure");
  assert.equal(useSettingsDialogStore.getState().section, "model");
  assert.equal(useSettingsDialogStore.getState().open, true);
  api.configured = true;
  await render(desktopCapabilities);
  await act(async () => { closeSettings(); await tick(); });
  await pick("live.model", "Gemini Live 1");
  await waitFor(() => !!button("live.start") && !button("live.start")!.disabled, "new Google profile ready");
  assert.equal(permissions(), 0);
  assert.equal(starts.length, 0);
});

test("Mac call settings save fast thinking for the next call without starting the microphone", async t => {
  const { render, click, button, pick, permissions, starts, useAssistantLive } = await desktopCallFixture(t);
  await render(desktopCapabilities);
  await act(async () => { useAssistantLive.setState({ setup: { mode: "settings" } }); await tick(); });
  await pick("live.model", "Gemini Live 1");
  await waitFor(() => !!button("live.thinkingLevel"), "call settings ready");
  await click("live.thinkingLevel");
  const fast = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent === translate("live.fast"));
  assert.ok(fast);
  await act(async () => { fast.click(); await tick(); });
  await click("common.save");
  assert.equal(permissions(), 0);
  assert.equal(starts.length, 0);
  await click("live.call");
  await waitFor(() => starts.length === 1, "dial saved preferences");
  assert.equal(starts[0].thinkingLevel, "minimal");
});

test("appearance editor shows and previews the appearance voice independently of a pinned call voice", async t => {
  const { api, renderVoiceEditor, button, click, previews, sessionID, saveCallOptions } = await desktopCallFixture(t);
  mockPreviewAudio(t);
  api.openai = true;
  const voice = "tanyang";
  saveCallOptions(sessionID, { profileID: "oa", model: "gpt-live-1.2", voice });
  await renderVoiceEditor({ ...DEFAULT_ASSISTANT_APPEARANCE, openaiVoice: "marin" }, () => {});
  await waitFor(() => !!button("live.voice"), "editor voice");
  assert.equal(button("live.voice")!.textContent, "Marin");
  assert.equal(document.body.textContent?.toLowerCase().includes(voice), false);
  await click("live.preview");
  assert.equal(previews[0].voice, "marin");
});

test("Mac appearance editor changes only the selected provider and previews the same voice as redial", async t => {
  const { api, renderVoiceEditor, button, click, previews, sessionID, saveCallOptions, render, starts } = await desktopCallFixture(t);
  mockPreviewAudio(t);
  api.openai = true;
  saveCallOptions(sessionID, { profileID: "oa", model: "gpt-live-1.2", voice: "" });
  let appearance = { ...DEFAULT_ASSISTANT_APPEARANCE, voice: "Lumi" };
  const edit = () => renderVoiceEditor(appearance, next => { appearance = next; });
  await edit();
  await waitFor(() => !!button("live.voice"), "editor voice");
  assert.equal(button("live.voice")!.textContent, "Bailin");
  assert.equal(document.querySelector('[role="note"]'), null, "following the appearance needs no fixed voice note");
  await click("live.voice");
  const pin = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent?.includes("Marin"));
  assert.ok(pin);
  await act(async () => { pin.click(); await tick(); });
  await edit();
  assert.equal(appearance.voice, "Lumi");
  assert.equal(appearance.openaiVoice, "marin");
  await click("live.preview");
  assert.equal(previews[0].voice, "marin");
  const gemini = [...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find(el => el.textContent === "Gemini");
  assert.ok(gemini);
  await act(async () => { gemini.click(); await tick(); });
  assert.equal(button("live.voice")!.textContent, "Lumi");
  await render(desktopCapabilities, sessionID, appearance);
  await click("live.call");
  await waitFor(() => starts.length === 1, "redial with saved look");
  assert.equal(starts[0].thinkingLevel, "medium");
  assert.equal(starts[0].voice, previews[0].voice);
  assert.equal(starts[0].toolModel, "gpt-6-luna");
  assert.equal(starts[0].model, previews[0].model);
  assert.equal(starts[0].profileID, previews[0].profileID);
  assert.equal(document.querySelector('[data-call-avatar="abstract"]'), null);
});

test("Mac Live switches provider, privacy, models and voice together and restores the previous profile", async t => {
  const { api, render, button, click, pick, starts, previews, sessionID, useAssistantLive, saveCallOptions, closeAssistantCall } = await desktopCallFixture(t);
  api.openai = true;
  mockPreviewAudio(t);
  // Legacy OpenAI preferences have no explicit tool model or effort.
  window.localStorage.setItem("pudding.live." + sessionID + ".openai", JSON.stringify({
    profileID: "oa", model: "gpt-live-1.2", voice: "", thinkingLevel: "medium",
  }));
  await render(desktopCapabilities, sessionID, { ...DEFAULT_ASSISTANT_APPEARANCE, openaiVoice: "bailin" });
  const settings = async () => {
    await act(async () => { useAssistantLive.setState({ setup: { mode: "settings" } }); await tick(); });
    await waitFor(() => !!button("live.profile"), "provider choice");
  };
  await click("live.call");
  await waitFor(() => !!button("live.profile"), "first dial");
  await pick("live.profile", "Google");
  assert.ok(document.body.textContent?.includes(translate("live.privacy")));
  await pick("live.profile", "OpenAI");
  const privacy = (toolModel: string) => translate("live.privacyOpenAI", { toolModel });
  assert.ok(document.body.textContent?.includes(privacy("GPT-6 Luna")));
  await pick("live.toolThinkingLevel", translate("provider.reasoningEffort.none"));
  await pick("live.toolModel", "GPT-6.3 Astra");
  assert.ok(document.body.textContent?.includes(privacy("GPT-6.3 Astra")));
  assert.equal(button("live.toolThinkingLevel")?.textContent, translate("provider.reasoningEffort.medium"));
  await click("live.toolThinkingLevel");
  const required = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  assert.deepEqual(required.map(el => el.textContent), ["low", "medium", "high", "xhigh"].map(level => translate("provider.reasoningEffort." + level)));
  await act(async () => { required[0].click(); await tick(); });
  await click("common.cancel");
  saveCallOptions(sessionID, { profileID: "official", model: "gemini-4-live", voice: "Bodi", thinkingLevel: "high" });
  await settings();
  await pick("live.profile", "OpenAI");
  assert.equal(button("live.thinkingLevel"), undefined);
  assert.equal(button("live.toolModel")?.textContent, "GPT-6 Luna");
  await pick("live.toolModel", "GPT-6 Sol");
  assert.equal(button("live.toolThinkingLevel")?.textContent, translate("provider.reasoningEffort.medium"));
  await click("live.toolThinkingLevel");
  const efforts = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  assert.deepEqual(efforts.map(el => el.textContent), ["none", "low", "medium", "high", "xhigh"].map(level => translate("provider.reasoningEffort." + level)));
  await act(async () => { efforts[4].click(); await tick(); });
  assert.equal(document.body.textContent?.includes(privacy("GPT-6 Sol")), false);
  assert.ok(document.body.textContent?.includes("GPT-Live 1.2"));
  assert.equal(button("live.voice")?.textContent, translate("live.voiceDefault"));
  await click("live.preview");
  assert.deepEqual(previews.at(-1), { profileID: "oa", model: "gpt-live-1.2", voice: "bailin", language: "zh-CN" });
  await click("live.voice");
  assert.ok(button("language.label"));
  const choices = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  assert.equal(choices.length, 4);
  assert.ok(choices.find(el => el.textContent?.includes(translate("live.voiceDefault")))?.textContent?.includes("Bailin"));
  const pin = choices.find(el => el.textContent?.includes("Tanyang"));
  assert.ok(pin);
  await act(async () => { pin.click(); await tick(); });
  await click("common.save");
  await click("live.call");
  await waitFor(() => starts.length === 1, "GPT-Live connected");
  assert.deepEqual(starts[0], { profileID: "oa", model: "gpt-live-1.2", toolModel: "gpt-6-sol", voice: "tanyang", thinkingLevel: "xhigh", language: "zh-CN", sessionID, history: true, keepNotes: true });
  await act(async () => { button("live.settings")!.focus(); await tick(); });
  await waitFor(() => !!document.querySelector('[role="tooltip"]')?.textContent?.includes("Tanyang"), "current call voice");
  await act(async () => { closeAssistantCall(); await tick(); });
  await settings();
  await pick("live.profile", "Google");
  assert.equal(button("live.toolModel"), undefined);
  assert.equal(button("live.toolThinkingLevel"), undefined);
  assert.equal(button("live.voice")?.textContent, "Bodi");
  assert.equal(button("live.thinkingLevel")?.textContent, translate("provider.reasoningEffort.high"));
  assert.equal(button("live.model")?.textContent, "Gemini 4 Live");
  assert.equal(document.body.textContent?.includes(translate("live.privacy")), false);
  await click("common.save");
  await settings();
  await pick("live.profile", "OpenAI");
  assert.equal(button("live.voice")?.textContent, "Tanyang");
  assert.equal(button("live.toolModel")?.textContent, "GPT-6 Sol");
  assert.equal(button("live.toolThinkingLevel")?.textContent, translate("provider.reasoningEffort.xhigh"));
});

test("Mac Live discovers models without blocking selection, refreshes and keeps the last catalog across restarts", async t => {
  const { api, render, button, click, pick, client, permissions, starts, previews, sessionID, useAssistantLive } = await desktopCallFixture(t);
  api.openai = true;
  mockPreviewAudio(t);
  const pending = Promise.withResolvers<Response>();
  const models = (id: string) => Response.json({ models: [
    { id, thinkingLevels: ["none", "low", "medium", "high", "xhigh"], video: true },
  ] });
  api.loadModels = () => pending.promise;
  const settings = async () => {
    await act(async () => { useAssistantLive.setState({ setup: { mode: "settings" } }); await tick(); });
    await waitFor(() => !!button("live.profile"), "provider list");
  };
  await render(desktopCapabilities);
  await settings();
  assert.equal(button("live.profile")?.textContent, translate("live.selectProfile"));
  assert.equal(button("common.save")?.disabled, true);
  assert.deepEqual(api.catalogReads, []);
  await pick("live.profile", "OpenAI");
  assert.equal(button("live.model")?.textContent, translate("live.selectModel"));
  assert.equal(button("common.save")?.disabled, true);
  await pick("live.model", "GPT-Live 1.2");
  await act(async () => { pending.resolve(models("gpt-live-1.3")); await tick(); });
  await waitFor(() => !button("live.refreshModels")?.disabled, "background discovery");
  assert.equal(button("live.model")?.textContent, "GPT-Live 1.2");
  await pick("live.model", "GPT-Live 1.3");
  api.loadModels = async () => models("gpt-live-2");
  await click("live.refreshModels");
  await waitFor(() => !button("live.refreshModels")?.disabled, "manual refresh");
  assert.equal(button("live.model")?.textContent, "GPT-Live 1.3");
  await pick("live.model", "GPT-Live 2");
  assert.deepEqual(api.catalogReads, ["oa", "oa"]);
  await click("common.cancel");
  client.clear();
  api.loadModels = async () => Response.json({ error: "live_catalog_unavailable" }, { status: 502 });
  await settings();
  await pick("live.profile", "OpenAI");
  await waitFor(() => !!document.body.textContent?.includes(translate("picker.modelsRefreshFailed")), "cached result after failure");
  assert.equal(button("live.model")?.textContent, translate("live.selectModel"));
  await pick("live.model", "GPT-Live 2");
  await pick("live.profile", "Google");
  await waitFor(() => !!document.body.textContent?.includes(translate("live.fallbackModels")), "uncached profile uses built-ins");
  await pick("live.model", "Gemini 4 Live");
  await pick("live.profile", "OpenAI");
  assert.equal(button("live.model")?.textContent, "GPT-Live 2");
  await click("live.preview");
  assert.equal(previews[0].model, "gpt-live-2");
  await click("common.save");
  assert.equal(permissions(), 0);
  assert.equal(JSON.parse(window.localStorage.getItem("pudding.live." + sessionID)!).model, "gpt-live-2");
  const reads = api.catalogReads.length;
  await click("live.call");
  await waitFor(() => starts.length === 1, "saved discovered model redial");
  assert.equal(starts[0].model, "gpt-live-2");
  assert.equal(starts[0].toolModel, "gpt-6-luna");
  assert.equal(starts[0].thinkingLevel, "medium");
  assert.equal(api.catalogReads.length, reads);
});

test("Mac Live respects discovered Gemini voice and thinking limits without changing the saved model", async t => {
  const { api, render, button, click, pick, sessionID, saveCallOptions, useAssistantLive, starts } = await desktopCallFixture(t);
  api.loadModels = async () => Response.json({ models: [
    { id: "gemini-3.8-live", thinkingLevels: [], video: true },
    { id: "gemini-3.8-live-extended-thinking", thinkingLevels: ["low", "medium", "high"], video: true },
    { id: "gemini-3.1-flash-live-preview", thinkingLevels: ["minimal", "low", "medium", "high"], voices: ["Charon"], video: true },
  ] });
  const saved = { profileID: "official", model: "gemini-4-live", voice: "Lumi", thinkingLevel: "minimal" };
  saveCallOptions(sessionID, saved);
  await render(desktopCapabilities);
  await act(async () => { useAssistantLive.setState({ setup: { mode: "settings" } }); await tick(); });
  await waitFor(() => button("live.refreshModels")?.disabled === false, "catalog ready");
  assert.equal(button("live.model")?.textContent, "Gemini 4 Live");
  await pick("live.model", "Gemini 3.1 Flash Live Preview");
  assert.equal(button("live.preview")?.disabled, true);
  assert.equal(button("common.save")?.disabled, true);
  assert.deepEqual(JSON.parse(window.localStorage.getItem("pudding.live." + sessionID)!), saved);
  await pick("live.model", "Gemini 3.8 Live Extended Thinking");
  assert.equal(button("live.thinkingLevel")?.textContent, translate("provider.reasoningEffort.medium"));
  assert.equal(button("live.voice")?.textContent, "Lumi");
  await pick("live.model", "Gemini 3.8 Live");
  assert.equal(button("live.thinkingLevel"), undefined);
  api.loadModels = async () => Response.json({ models: [
    { id: "gemini-4-live", thinkingLevels: ["minimal", "low", "medium", "high"], video: true },
  ] });
  await click("live.refreshModels");
  await waitFor(() => button("live.refreshModels")?.disabled === false, "updated catalog omits the selected model");
  assert.equal(button("live.model")?.textContent, "Gemini 3.8 Live");
  assert.equal(button("live.thinkingLevel"), undefined);
  await click("common.save");
  await act(async () => { useAssistantLive.setState({ setup: { mode: "settings" } }); await tick(); });
  await waitFor(() => button("live.model")?.textContent === "Gemini 3.8 Live", "saved model remains available");
  assert.equal(button("live.thinkingLevel"), undefined);
  await click("common.cancel");
  await click("live.call");
  await waitFor(() => starts.length === 1, "fixed reasoning model redial");
  assert.equal(starts[0].model, "gemini-3.8-live");
  assert.equal(starts[0].thinkingLevel, "");
  assert.equal(starts[0].voice, "Lumi");
});

test("Mac voice picker combines gender, use case and text search before dialing", async t => {
  const { render, button, click, pick, starts } = await desktopCallFixture(t);
  await render(desktopCapabilities);
  await click("live.call");
  await pick("live.model", "Gemini Live 1");
  await waitFor(() => !!button("live.voice"), "voice picker ready");
  await click("live.voice");
  const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  const choose = async (filter: string, key: string) => {
    await click(filter);
    const item = options().find(el => el.textContent === translate(key));
    assert.ok(item);
    await act(async () => { item.click(); await tick(); });
  };
  await choose("live.gender", "live.male");
  await waitFor(() => options().length === 3, "only male voices");
  await choose("live.useCase", "live.group.tutor");
  await waitFor(() => options().length === 2, "only male tutor voices");
  const search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Bodi");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
  });
  await waitFor(() => options().length === 1, "single search match");
  await act(async () => { options()[0].click(); await tick(); });
  assert.equal(button("live.voice")!.textContent, "Bodi");
  await click("live.start");
  await waitFor(() => starts.length === 1, "call started");
  assert.equal(starts[0].voice, "Bodi");
});

test("Mac redial follows a changed appearance without pinning its resolved voice", async t => {
  const { render, click, starts, sessionID, saveCallOptions, closeAssistantCall } = await desktopCallFixture(t);
  const { CHRISTMAS_APPEARANCE } = await server.ssrLoadModule("/src/lib/assistantSeasonal.ts");
  const preference = { model: "gemini-4-live", profileID: "official", voice: "" };
  saveCallOptions(sessionID, preference);
  for (const [appearance, voice] of [[CHRISTMAS_APPEARANCE, "Sadaltager"], [{ ...CHRISTMAS_APPEARANCE, voice: "Bodi" }, "Bodi"]]) {
    await render(desktopCapabilities, sessionID, appearance);
    await click("live.call");
    await waitFor(() => starts.at(-1)?.voice === voice, "dial with the selected appearance's voice");
    assert.equal(starts.at(-1).model, preference.model);
    assert.equal(JSON.parse(window.localStorage.getItem("pudding.live." + sessionID)!).voice, "");
    assert.equal(document.querySelector("[data-palette]")?.getAttribute("data-palette"), appearance.palette);
    assert.equal(document.querySelector('[data-call-avatar="abstract"]'), null);
    await act(async () => { closeAssistantCall(); await tick(); });
  }
  // Pinning the very same voice still switches the call to the abstract avatar.
  saveCallOptions(sessionID, { ...preference, voice: "Bodi" });
  await click("live.call");
  await waitFor(() => starts.length === 3, "redial with a fixed voice");
  assert.equal(starts[2].voice, "Bodi");
  assert.ok(document.querySelector('[data-call-avatar="abstract"]'));
  assert.equal(document.querySelector("[data-palette]"), null);
});

test("Live previews reuse PCM across settings visits and keep different voice choices separate", async t => {
  const { previewVoice } = await server.ssrLoadModule("/src/api/assistantLive.ts");
  const entries = new Map<string, Response>();
  const cache = {
    match: async (key: string) => entries.get(key)?.clone(),
    put: async (key: string, response: Response) => { entries.set(key, response); },
  };
  const original = Object.getOwnPropertyDescriptor(window, "caches");
  Object.defineProperty(window, "caches", { configurable: true, value: { open: async () => cache } });
  t.after(() => {
    if (original) Object.defineProperty(window, "caches", original);
    else Reflect.deleteProperty(window, "caches");
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ pcm: Buffer.from([calls, 0, 255, 255]).toString("base64") });
  });
  const options = { profileID: "official", model: "gemini-live-1", voice: "Bodi", language: "zh-CN" };
  const listen = (changes = {}) => previewVoice("test-token", { ...options, ...changes }, new AbortController().signal);
  assert.deepEqual(await listen(), new Int16Array([1, -1]));
  assert.deepEqual(await listen(), new Int16Array([1, -1]));
  assert.equal(calls, 1);
  for (const change of [{ voice: "" }, { model: "gemini-4-live" }, { language: "en" }, { profileID: "other" }]) {
    const expected = calls + 1;
    assert.equal((await listen(change))[0], expected);
    assert.equal((await listen(change))[0], expected);
    assert.equal(calls, expected);
  }
  assert.deepEqual(await listen(), new Int16Array([1, -1]));
  assert.equal(calls, 5);
});

for (const windows of [false, true]) test(`${windows ? "Windows" : "Mac"} Live preview distinguishes locked credentials from a rejected key without opening the mic`, async t => {
  const { api, render, button, click, pick, permissions, starts, previews, sessionID } = await desktopCallFixture(t, windows);
  const media = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const capture = t.mock.fn();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: capture } });
  t.after(() => {
    if (media) Object.defineProperty(navigator, "mediaDevices", media);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
  mockPreviewAudio(t);
  api.locked = true;
  await render(desktopCapabilities, sessionID, { ...DEFAULT_ASSISTANT_APPEARANCE, voice: "Bodi" });
  await click("live.call");
  await waitFor(() => !!button("common.retry"), "locked credentials");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, translate("plugins.credentialStorageUnavailable"));
  api.locked = false;
  await click("common.retry");
  await pick("live.model", "Gemini Live 1");
  await waitFor(() => !!button("live.preview"), "voices available");
  await click("live.preview");
  assert.equal(previews[0].voice, "Bodi");
  assert.equal("thinkingLevel" in previews[0], false);
  await waitFor(() => !!button("live.configure"), "key settings offered");
  assert.ok(document.querySelector('[role="alert"]')?.textContent?.includes(translate("live.live_credentials")));
  assert.equal(permissions(), 0);
  assert.equal(capture.mock.callCount(), 0);
  assert.equal(starts.length, 0);
});

test("Mac call retries the attempted model without replacing saved preferences on failure", async t => {
  const { api, render, button, click, sessionID, starts, saveCallOptions } = await desktopCallFixture(t);
  const { liveModels } = await server.ssrLoadModule("/src/api/assistantLive.ts");
  const previous = { profileID: "official", model: "gemini-4-live", voice: "Bodi", thinkingLevel: "low" };
  saveCallOptions(sessionID, previous);
  api.inputOwner = "ordinary";
  api.failConnect = true;
  await render(desktopCapabilities);
  await click("live.call");
  await waitFor(() => !!button("live.replace"), "review settings before replacing a recording");
  await click("live.model");
  const model = "gemini-live-1";
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent === liveModels[model]);
  assert.ok(option);
  await act(async () => { option.click(); await tick(); });
  await click("live.replace");
  await waitFor(() => !!button("common.retry"), "failed to connect");
  assert.equal(starts[0].model, model);
  assert.ok(button("live.configure"));
  assert.deepEqual(JSON.parse(window.localStorage.getItem("pudding.live." + sessionID)!), previous);
  api.failConnect = false;
  api.inputOwner = "other";
  await act(async () => { setLocale("zh-TW"); await tick(); });
  await click("common.retry");
  await waitFor(() => button("live.replace")?.disabled === false, "new recording requires confirmation");
  assert.equal(starts.length, 1);
  await click("live.replace");
  await waitFor(() => starts.length === 2, "retried");
  assert.deepEqual(starts[1], { ...previous, model, language: "zh-TW", sessionID, history: true, keepNotes: true, replaceOwner: "other" });
});
