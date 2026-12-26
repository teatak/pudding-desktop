import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement as h, useRef, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLTextAreaElement", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "Event", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, {
  self: dom.window,
  IS_REACT_ACT_ENVIRONMENT: true,
  IntersectionObserver: class { observe() {} disconnect() {} },
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
});
Object.defineProperty(window, "matchMedia", { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
dom.window.HTMLCanvasElement.prototype.getContext = () => null;
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
const { primaryShortcut, isPrimaryModifier, referenceSelectionShortcut, isReferenceSelectionShortcut } = await server.ssrLoadModule("/src/lib/keyboardShortcuts.ts");
const { ComposerTextArea } = await server.ssrLoadModule("/src/components/ComposerTextArea.tsx");
const { buildComposerMentionReferences } = await server.ssrLoadModule("/src/components/composerMentionData.ts");
const { ComposerToolbar } = await server.ssrLoadModule("/src/components/ComposerToolbar.tsx");
const { ComposerQueue } = await server.ssrLoadModule("/src/components/ComposerQueue.tsx");
const { WorkspaceLibrary } = await server.ssrLoadModule("/src/components/workspace/WorkspaceLibrary.tsx");
const { RailPanel } = await server.ssrLoadModule("/src/components/session-rail/RailPanel.tsx");
const { PageMenuItems } = await server.ssrLoadModule("/src/studio/PageMenuItems.tsx");
const { BrowserOptionsMenu } = await server.ssrLoadModule("/src/browser/BrowserOptionsMenu.tsx");
const { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } = await server.ssrLoadModule("/src/components/ui/dropdown-menu.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { ClientCapabilitiesContext, desktopCapabilities, remoteCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const noop = () => {};

for (const portalMenus of [false, true]) test(`${portalMenus ? "Studio portal" : "inline"}: conversation mentions search and select without submitting, and Escape returns before closing`, async () => {
  setLocale("en");
  let submissions = 0;
  const references = buildComposerMentionReferences({
    plugins: [{ id: "fixture", name: "Fixture plugin", source: "installed" }], skills: [],
    includeSessions: true, locale: "en", t: translate, token: "",
  });
  const sessionMentions = {
    references: [
      { kind: "session", id: "alpha-session", label: "Review", description: "Alpha", searchText: "Review Alpha", insertText: "@session/alpha-session(Review)" },
      { kind: "session", id: "beta-session", label: "Review", description: "Beta", searchText: "Review Beta", insertText: "@session/beta-session(Review)" },
    ], loading: false, error: false, refresh: noop,
  };
  function View() {
    const form = useForm({ defaultValues: { text: "Compare @" } });
    const textAreaRef = useRef<HTMLTextAreaElement>(null);
    return h("form", { onSubmit: (event: { preventDefault(): void }) => { event.preventDefault(); submissions++; } }, h(ComposerTextArea, {
      control: form.control, textField: form.register("text"), textAreaRef, mentionReferences: references, sessionMentions,
      portalMenus, slashCommands: [], placeholder: "Message", sessionID: "mention-source",
      hasAttachments: false, hasLocalFolders: false, hasProjectReferences: false, hasPendingAttachments: false,
      hasFailedAttachments: false, uploadedAttachmentsCount: 0,
      formSetValue: form.setValue, setSessionDraftText: noop, onCanSendChange: noop, onHasContentChange: noop,
      onMentionMenuOpenChange: noop, onSlashMenuOpenChange: noop, onDraftSlashCommandChange: noop,
      onAction: noop, onSlashCommandSelect: noop, onGuideQueueHead: noop,
      onEnter: () => { submissions++; }, onPaste: noop, onClearError: noop,
    }));
  }
  const ui = await mount(h(View));
  const textarea = ui.container.querySelector("textarea")!;
  const options = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'));
  const search = () => document.querySelector<HTMLInputElement>(`input[aria-label="${translate("composer.mentionSessionSearch")}"]`);
  const key = async (element: HTMLElement, value: string, extra: KeyboardEventInit = {}) => {
    const event = new dom.window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra });
    await act(async () => { element.dispatchEvent(event); });
    return event;
  };
  const enterSessions = async () => {
    const category = options().find(option => option.textContent === translate("composer.mentionSessions"));
    assert.ok(category, "the first level contains one conversation entry");
    if (portalMenus) {
      for (let index = 0; index < options().indexOf(category); index++) await key(textarea, "ArrowDown");
      await key(textarea, "Enter");
    } else {
      await act(async () => { category.click(); });
    }
    await waitFor(() => !!search() && document.activeElement === search(), "session search owns focus");
    assert.equal(textarea.value, "Compare @", "opening a submenu does not edit the message");
  };
  const changeSearch = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(search(), value);
      search()!.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  };
  try {
    await act(async () => { textarea.setSelectionRange(textarea.value.length, textarea.value.length); textarea.focus(); });
    await waitFor(() => options().length > 0, "mention menu opens");
    assert.equal(options().filter(option => option.textContent === translate("composer.mentionSessions")).length, 1);
    assert.equal(options().some(option => option.textContent?.includes("Alpha")), false, "session rows stay out of the first level");
    await enterSessions();
    assert.deepEqual(options().map(option => option.textContent), ["ReviewAlpha", "ReviewBeta"]);
    await key(search()!, "ArrowDown");
    assert.equal(options()[1].getAttribute("aria-selected"), "true");
    await key(search()!, "ArrowUp");
    assert.equal(options()[0].getAttribute("aria-selected"), "true");
    await changeSearch("missing");
    assert.equal(options().length, 0);
    assert.equal((await key(search()!, "Enter")).defaultPrevented, true);
    assert.equal(submissions, 0, "an empty search never sends a message");
    await key(search()!, "Escape");
    await waitFor(() => !search() && document.activeElement === textarea && options().length > 0, "first Escape returns to the root and composer");
    await key(textarea, "Escape");
    assert.equal(options().length, 0, "second Escape closes the mention menu");
    for (const value of ["Compare ", "Compare @"]) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
        textarea.setSelectionRange(value.length, value.length);
        textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    }
    await waitFor(() => options().length > 0, "typing a fresh mention reopens the menu");
    await enterSessions();
    await act(async () => { document.querySelector<HTMLButtonElement>(`button[aria-label="${translate("composer.mentionBack")}"]`)!.click(); });
    await waitFor(() => !search() && document.activeElement === textarea && options().length > 0, "Back restores the root and textarea focus");
    await enterSessions();
    await changeSearch("Beta");
    assert.deepEqual(options().map(option => option.textContent), ["ReviewBeta"]);
    await key(search()!, "Enter", { isComposing: true });
    assert.ok(search(), "IME confirmation does not choose a conversation");
    await key(search()!, portalMenus ? "Tab" : "Enter");
    await waitFor(() => !search() && document.activeElement === textarea, "selection restores the composer focus");
    assert.equal(textarea.value, "Compare @session/beta-session(Review) ");
    assert.equal(submissions, 0, "selection only inserts the exact target reference");
    await act(async () => {
      const value = textarea.value + "@";
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
      textarea.setSelectionRange(value.length, value.length);
      textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await waitFor(() => options().some(option => option.textContent === "Fixture plugin"), "existing plugin mentions remain available");
    await act(async () => { options().find(option => option.textContent === "Fixture plugin")!.click(); });
    assert.equal(textarea.value, "Compare @session/beta-session(Review) @plugin/fixture(Fixture plugin) ");
    assert.equal(submissions, 0, "existing mention selection still only inserts text");
  } finally { await ui.cleanup(); }
});
const platforms = [
  { shell: "electron-windows", browser: "MacIntel", label: "Ctrl+", enterLabel: "Ctrl + Enter", aria: "Control", modifier: { ctrlKey: true }, other: { metaKey: true } },
  { shell: "electron-mac", browser: "Win32", label: "⌘", enterLabel: "⌘ Enter", aria: "Meta", modifier: { metaKey: true }, other: { ctrlKey: true } },
];
function platform(shell: string, browser: string) {
  document.documentElement.dataset.shell = shell;
  Object.defineProperty(navigator, "platform", { configurable: true, value: browser });
}
async function waitFor(predicate: () => boolean, label: string) {
  for (let attempt = 0; attempt < 30 && !predicate(); attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  assert.ok(predicate(), label);
}
async function mount(view: ReactNode, withRouter = false) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false, gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  let content = view;
  if (withRouter) {
    const routeRoot = createRootRoute();
    const route = createRoute({ getParentRoute: () => routeRoot, path: "/", component: () => view });
    const router = createRouter({ routeTree: routeRoot.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/"] }), isServer: false });
    await router.load();
    content = h(RouterProvider, { router });
  }
  await act(async () => root.render(h(QueryClientProvider, { client }, h(ClientCapabilitiesContext.Provider, {
    value: { ...desktopCapabilities, workspace: false, modelSettings: false, voice: false, nativeActions: false, configuration: false },
  }, h(AppTooltipProvider, null, content)))));
  return { container, client, cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); } };
}

async function editAddress(input: HTMLInputElement, text: string) {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}

async function pressAddressKey(input: HTMLInputElement, key: string, modifiers: KeyboardEventInit = {}) {
  const event = new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
  await act(async () => { input.dispatchEvent(event); });
  return event;
}

test("the start page offers project files or session files even before the first file exists", async t => {
  setLocale("en");
  const query = { isLoading: false, isError: false, refetch: noop };
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.href);
    const id = pathname.match(/\/sessions\/([^/]+)\/project\/tree$/)?.[1];
    assert.ok(id);
    const rootID = searchParams.get("rootID");
    requests.push(rootID ? id + "/" + rootID : id);
    if (rootID) {
      const entries = id === "files" ? [{ name: "note.md", path: "note.md", type: "file" }] : [];
      return Response.json({ rootID, path: ".", entries, truncated: false, totalCount: entries.length });
    }
    const roots = id === "empty" ? [] : [{ id: "root", name: "Folder", path: "/folder", temporary: id !== "grant" }];
    return Response.json({ projectID: "", roots });
  });
  for (const id of ["project", "empty", "scratch", "files", "grant"]) {
    const opened: string[] = [];
    const ui = await mount(h(ClientCapabilitiesContext.Provider, { value: remoteCapabilities },
      h(WorkspaceLibrary, {
        active: true, sessionID: id, token: "fixture", hasProject: id === "project", searchRef: { current: null },
        entries: [], savedQuery: query, browserTabsQuery: query, scheduledTasks: [], scheduledTasksQuery: query,
        childSessions: [], childrenQuery: query, onOpenTab: (tab: string) => opened.push(tab),
      })), true);
    try {
      await waitFor(() => !!ui.container.querySelector('[data-workspace-overview][aria-busy="false"]'), id);
      assert.equal(ui.container.querySelector('[role="alert"]'), null);
      const card = ui.container.querySelector<HTMLButtonElement>("[data-workspace-project-open]");
      assert.ok(card?.textContent?.includes(translate(id === "project" ? "project.browserFiles" : "workspace.sessionFiles")), id);
      await act(async () => card!.click());
      assert.deepEqual(opened, ["project"]);
      if (id === "files") {
        const input = ui.container.querySelector<HTMLInputElement>('[role="combobox"]')!;
        await editAddress(input, "note.md");
        await waitFor(() => !!document.querySelector('[data-suggestion-id="file:/folder/note.md"]'), "cached session files are suggested");
        assert.equal(document.querySelector('[data-suggestion-id="google"]'), null);
        await pressAddressKey(input, "Enter", { ctrlKey: true });
        assert.deepEqual(opened, ["project"], "the remote field cannot submit a web address");
        await pressAddressKey(input, "Tab");
        assert.equal(document.activeElement, input);
        await pressAddressKey(input, "Enter");
        assert.deepEqual(opened, ["project", "project"], "the selected file opens in the project");
      }
    } finally { await ui.cleanup(); }
  }
  assert.deepEqual(requests, ["empty", "scratch", "scratch/root", "files", "files/root", "grant"]);
});

test("start page previews two rows of schedules and keeps the rest searchable when collapsed", async () => {
  setLocale("zh-CN");
  const query = { isLoading: false, isError: false, refetch: noop };
  const searchRef = { current: null as HTMLInputElement | null };
  const sessionID = "schedule-preview";
  const opened: string[] = [];
  const scheduledTasks = [5, 4, 3, 2, 1].map(i => {
    const nextAt = `2030-01-01T0${i}:05:00Z`;
    return {
      id: `check-${i}`, name: `进度检查 ${i}`, sessionID, state: "enabled", enabled: true,
      nextAt, schedule: { kind: "once", at: nextAt, timezone: "UTC" },
      activeRun: i === 4 ? { status: "running" } : undefined,
    };
  });
  const ui = await mount(h(WorkspaceLibrary, {
    active: true, sessionID, token: "", searchRef, entries: [], savedQuery: query, browserTabsQuery: query,
    scheduledTasks, scheduledTasksQuery: query, childSessions: [], childrenQuery: query,
    onOpenSaved: noop, onOpenBrowserURL: noop, onOpenTab: (tab: string) => opened.push(tab),
  }), true);
  try {
    const section = ui.container.querySelector("[data-overview-scheduled-tasks]")!;
    assert.equal(section.querySelector("h2")?.textContent, translate("schedule.title"));
    const rows = () => Array.from(section.querySelectorAll<HTMLButtonElement>("[data-scheduled-task-id]"));
    const preview = ["check-4", "check-1", "check-2", "check-3"];
    assert.deepEqual(rows().map(row => row.dataset.scheduledTaskId), preview);
    const toggle = section.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.deepEqual(rows().map(row => row.dataset.scheduledTaskId), [...preview, "check-5"]);
    await act(async () => rows()[4].click());
    assert.deepEqual(opened, ["task:check-5"]);
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    await editAddress(searchRef.current!, "进度检查 5");
    await waitFor(() => !!document.querySelector('[role="option"][data-suggestion-id="task:check-5"]'), "collapsed task is searchable");
    assert.deepEqual(rows().map(row => row.dataset.scheduledTaskId), preview);
  } finally { await ui.cleanup(); }
});

test("start page keeps one recent output in the same list and expands only past three", async () => {
  setLocale("en");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const query = { isLoading: false, isError: false, refetch: noop };
  const searchRef = { current: null as HTMLInputElement | null };
  const sessionID = "recent-outputs";
  const ui = await mount(h(WorkspaceLibrary, {
    active: true, sessionID, token: "", searchRef, entries: [], savedQuery: query, browserTabsQuery: query,
    scheduledTasks: [], scheduledTasksQuery: query, childSessions: [], childrenQuery: query,
    onOpenSaved: noop, onOpenBrowserURL: noop, onOpenTab: noop,
  }), true);
  const outputs = () => ui.container.querySelector("[data-overview-outputs]");
  const rows = () => ui.container.querySelectorAll("[data-overview-output]");
  const toggle = () => outputs()?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  const updatedAt = "2026-01-01T00:00:00.000Z";
  const show = async (count: number) => {
    await act(async () => {
      ui.client.setQueryData(queryKeys.outputTurns(sessionID), Array.from({ length: count }, (_, id) => ({
        id: String(id), updatedAt, messages: [{ role: "assistant", parts: [{ type: "text", text: `[file](/work/${id}.md)` }] }],
      })));
    });
    await waitFor(() => count ? !!outputs()?.querySelector(`[data-chat-text-path="/work/${count - 1}.md"]`) : !outputs(), "output list updated");
    assert.equal(rows().length, Math.min(3, count));
    assert.equal(Boolean(toggle()), count > 3);
  };
  try {
    await show(1);
    assert.equal(outputs()?.querySelector("h2")?.textContent, translate("workspace.activity.recent"));
    assert.equal(ui.container.querySelector("[data-overview-session]"), null);
    assert.equal(outputs()?.querySelector("time")?.dateTime, updatedAt);
    await show(3);
    await show(4);
    await act(async () => toggle()!.click());
    assert.equal(rows().length, 4);
    const oldest = outputs()!.querySelector<HTMLAnchorElement>('[data-chat-text-path="/work/0.md"]')!;
    await act(async () => {
      oldest.focus();
      oldest.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    assert.equal(document.activeElement, searchRef.current);
    await act(async () => toggle()!.click());
    assert.equal(rows().length, 3);
    await show(0);
    assert.equal(outputs(), null);
  } finally { await ui.cleanup(); }
});

test("start address keeps input focus, separates selection from search and completes only bare hostnames", async () => {
  setLocale("zh-CN");
  const searchRef = { current: null as HTMLInputElement | null };
  const query = { isLoading: false, isError: false, refetch: noop };
  const urls: string[] = [];
  const opened: string[] = [];
  const entries = ["Google Calendar", "Google", "谷歌"].map((title, index) => ({
    id: String(index), title, kind: "studio", savedItemID: String(index), itemKind: "page",
    available: true, updatedAt: "2026-01-01T00:00:00Z",
  }));
  const ui = await mount(h(WorkspaceLibrary, {
    active: true, sessionID: "start", token: "", searchRef, entries, savedQuery: query,
    browserTabsQuery: query, scheduledTasks: [], scheduledTasksQuery: query, childSessions: [], childrenQuery: query,
    onOpenTab: noop, onOpenSaved: ({ id }: { id: string }) => opened.push(id), onOpenBrowserURL: (url: string) => urls.push(url),
  }), true);
  try {
    const input = searchRef.current!;
    const key = (name: string, options?: KeyboardEventInit) => pressAddressKey(input, name, options);
    const activeID = () => document.getElementById(input.getAttribute("aria-activedescendant") || "")?.dataset.suggestionId;
    await editAddress(input, "google");
    assert.equal(activeID(), undefined);
    await key("Enter");
    assert.deepEqual(urls.splice(0), ["https://www.google.com/search?q=google"]);
    await editAddress(input, "Google");
    assert.ok((await key("ArrowDown")).defaultPrevented);
    assert.equal(activeID(), "studio:1");
    assert.ok((await key("Tab")).defaultPrevented);
    assert.equal(activeID(), "studio:0");
    await key("Tab", { shiftKey: true });
    assert.equal(activeID(), "studio:1");
    assert.equal(document.activeElement, input);
    assert.equal(input.value, "Google");
    await key("Enter");
    assert.deepEqual(opened.splice(0), ["1"]);
    await editAddress(input, "google");
    await key("Tab");
    await key("Enter", { ctrlKey: true });
    assert.deepEqual(urls.splice(0), ["https://www.google.com"]);
    for (const [text, expected] of [
      ["https://example.com/path", "https://example.com/path"], ["127.0.0.1", "http://127.0.0.1"],
      ["localhost:8000", "http://localhost:8000"], ["google maps", "https://www.google.com/search?q=google%20maps"],
    ]) {
      await editAddress(input, text);
      await key("Enter", { ctrlKey: true });
      assert.deepEqual(urls.splice(0), [expected]);
    }
    await editAddress(input, "example.com");
    await key("ArrowUp");
    assert.equal(activeID(), "google");
    await key("Enter");
    assert.deepEqual(urls.splice(0), ["https://www.google.com/search?q=example.com"]);
    await act(async () => { input.dispatchEvent(new dom.window.CompositionEvent("compositionstart", { bubbles: true })); });
    await editAddress(input, "guge");
    assert.equal(input.getAttribute("aria-expanded"), "false");
    assert.equal((await key("ArrowDown", { isComposing: true })).defaultPrevented, false);
    await key("Enter", { isComposing: true });
    await editAddress(input, "谷歌");
    await act(async () => { input.dispatchEvent(new dom.window.CompositionEvent("compositionend", { bubbles: true })); });
    await key("Enter", { keyCode: 229 });
    assert.deepEqual(urls, []);
    assert.deepEqual(opened, []);
    await key("Tab");
    assert.equal(activeID(), "studio:2");
    await editAddress(input, "谷歌搜索");
    assert.equal(activeID(), undefined);
    await key("Escape");
    assert.equal(input.value, "谷歌搜索");
    assert.equal(input.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, input);
  } finally { await ui.cleanup(); }
});

test("overview search suggests a finished assignment without moving pending work, Escape keeps the draft", async () => {
  setLocale("en");
  const searchRef = { current: null as HTMLInputElement | null };
  const query = { isLoading: false, isError: false, refetch: noop };
  const task = (id: string, status: string) => ({
    taskID: id, title: id, sessionID: id + "-conversation", status, createdAt: "2026-01-01T00:00:00Z",
  });
  const ui = await mount(h(WorkspaceLibrary, {
    active: true, sessionID: "assistant", token: "", searchRef,
    entries: [], savedQuery: query, browserTabsQuery: query, onOpenSaved: noop, onOpenBrowserURL: noop, onOpenTab: noop,
    scheduledTasks: [], scheduledTasksQuery: query, childSessions: [], childrenQuery: query,
    assistantTasks: [task("running", "running"), task("done", "completed"), task("stopped", "cancelled"),
      { ...task("approval", "completed"), pendingApprovals: 1 }],
  }), true);
  const visibleIDs = () => Array.from(ui.container.querySelectorAll<HTMLElement>("[data-assistant-task]"), el => el.dataset.assistantTask);
  try {
    const input = searchRef.current!;
    assert.deepEqual(visibleIDs(), ["approval", "running"]);
    await editAddress(input, "done");
    const suggestion = '[role="option"][data-suggestion-id="assistant:done-conversation"] a';
    await waitFor(() => !!document.querySelector(suggestion), "search finds the matching finished task");
    assert.deepEqual(visibleIDs(), ["approval", "running"]);
    const result = document.querySelector<HTMLAnchorElement>(suggestion)!;
    assert.equal(new URL(result.href).searchParams.get("session"), "done-conversation");
    await pressAddressKey(input, "Escape");
    assert.equal(input.value, "done");
    assert.equal(document.activeElement, input);
    assert.equal(input.getAttribute("aria-expanded"), "false");
    assert.deepEqual(visibleIDs(), ["approval", "running"]);
  } finally { await ui.cleanup(); }
});

test("shortcut labels, accessibility and modifier matching follow the local shell at call time", () => {
  for (const p of platforms) {
    platform(p.shell, p.browser);
    for (const key of ["K", "F", "P"]) assert.deepEqual(primaryShortcut(key), { label: p.label + key, aria: p.aria + "+" + key });
    assert.equal(primaryShortcut("Enter").label, p.enterLabel);
    const event = { metaKey: false, ctrlKey: false, altKey: false };
    assert.equal(isPrimaryModifier(event), false);
    assert.equal(isPrimaryModifier({ ...event, ...p.modifier }), true);
    assert.equal(isPrimaryModifier({ ...event, ...p.other }), false);
    assert.equal(isPrimaryModifier({ ...event, ...p.modifier, altKey: true }), false, "AltGr must not steer");
    assert.deepEqual(referenceSelectionShortcut(), { label: p.label + "L", aria: p.aria + "+L" });
    const refEvent = { key: "l", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false };
    assert.equal(isReferenceSelectionShortcut({ ...refEvent, ...p.modifier }), true);
    assert.equal(isReferenceSelectionShortcut({ ...refEvent, key: "L", ...p.modifier }), true);
    assert.equal(isReferenceSelectionShortcut({ ...refEvent, ...p.other }), false);
    assert.equal(isReferenceSelectionShortcut({ ...refEvent, ...p.modifier, shiftKey: true }), false);
    assert.equal(isReferenceSelectionShortcut({ ...refEvent, ...p.modifier, altKey: true }), false);
    assert.equal(isReferenceSelectionShortcut({ ...refEvent, ...p.modifier, isComposing: true }), false);
  }
});

test("Remote/browser shortcuts follow the client OS, including Apple external keyboards", () => {
  for (const [browser, label] of [["MacIntel", "⌘K"], ["Win32", "Ctrl+K"], ["Linux x86_64", "Ctrl+K"], ["iPad", "⌘K"]]) {
    platform("", browser);
    assert.equal(primaryShortcut("K").label, label);
  }
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, "document")!;
  const priorNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
  try {
    Reflect.deleteProperty(globalThis, "document"); Reflect.deleteProperty(globalThis, "navigator");
    assert.deepEqual(primaryShortcut("K"), { label: "Ctrl+K", aria: "Control+K" });
  } finally {
    Object.defineProperty(globalThis, "document", priorDocument); Object.defineProperty(globalThis, "navigator", priorNavigator);
  }
});

for (const p of platforms) {
  test(`${p.shell}: only the queue head advertises the shortcut when the composer is empty`, async () => {
    platform(p.shell, p.browser);
    const inputs = ["first", "second"].map(id => ({ sessionID: "s", clientMessageID: id, status: "queued", text: id }));
    for (const empty of [true, false]) {
      const ui = await mount(h(ComposerQueue, {
        sessionID: "s", turnID: "t", token: "", inputs, headSteerRef: { current: null }, showHeadSteerShortcut: empty,
        persistedIDs: new Set(inputs.map(input => input.clientMessageID)), onSteer: noop, onEdit: noop, onDelete: noop, onReorder: noop,
      }));
      try {
        for (const input of inputs) {
          const label = translate("transcript.guideQueued");
          const guide = ui.container.querySelector<HTMLButtonElement>(`[data-queued-input="${input.clientMessageID}"] button[aria-label="${label}"]`)!;
          await act(async () => { guide.focus(); });
          await waitFor(() => !!guide.getAttribute("aria-describedby"), "queue tooltip open");
          const tooltip = document.getElementById(guide.getAttribute("aria-describedby")!)!;
          const hasShortcut = empty && input === inputs[0];
          assert.ok(tooltip.textContent?.includes(label));
          assert.equal(tooltip.querySelector("kbd")?.textContent, hasShortcut ? p.enterLabel : undefined);
          assert.equal(guide.getAttribute("aria-keyshortcuts"), hasShortcut ? p.aria + "+Enter" : null);
        }
      } finally { await ui.cleanup(); }
    }
  });

  test(`${p.shell}: composer uses the advertised modifier for immediate guidance, preserving Enter, Shift and IME`, async () => {
    platform(p.shell, p.browser);
    const submissions: any[] = [];
    let queueGuides = 0;
    function View({ uploading = false }: { uploading?: boolean }) {
      const form = useForm({ defaultValues: { text: uploading ? "" : "Guide this turn" } });
      const textAreaRef = useRef<HTMLTextAreaElement>(null);
      return h(ComposerTextArea, {
        control: form.control, textField: form.register("text"), textAreaRef, mentionReferences: [], slashCommands: [],
        placeholder: "Message", sessionID: "shortcuts", hasAttachments: uploading, hasLocalFolders: false,
        hasProjectReferences: false, hasPendingAttachments: uploading, hasFailedAttachments: false, uploadedAttachmentsCount: 0,
        formSetValue: form.setValue, setSessionDraftText: noop, onCanSendChange: noop, onHasContentChange: noop,
        onMentionMenuOpenChange: noop, onSlashMenuOpenChange: noop, onDraftSlashCommandChange: noop,
        onAction: noop, onSlashCommandSelect: noop, onGuideQueueHead: () => { queueGuides++; },
        onEnter: (info: any) => submissions.push(info), onPaste: noop, onClearError: noop,
      });
    }
    const ui = await mount(h(View, {}));
    const input = ui.container.querySelector("textarea")!;
    const enter = async (options: KeyboardEventInit) => {
      const event = new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options });
      await act(async () => { input.dispatchEvent(event); });
      return event;
    };
    try {
      await enter({}); await enter(p.modifier); await enter(p.other); await enter({ ...p.modifier, altKey: true });
      assert.deepEqual(submissions.map(info => info.guideNow), [false, true, false, false]);
      assert.ok(submissions.every(info => info.canSend));
      assert.equal((await enter({ shiftKey: true })).defaultPrevented, false);
      assert.equal((await enter({ ...p.modifier, isComposing: true })).defaultPrevented, false);
      assert.equal(submissions.length, 4, "Shift+Enter and IME do not submit");
      assert.equal(queueGuides, 0);
      input.value = "";
      await enter({}); await enter(p.other); await enter({ ...p.modifier, repeat: true });
      await enter({ ...p.modifier, isComposing: true }); await enter({ ...p.modifier, shiftKey: true });
      assert.equal(queueGuides, 0);
      await enter(p.modifier);
      assert.equal(queueGuides, 1);
    } finally { await ui.cleanup(); }
    const upload = await mount(h(View, { uploading: true }));
    try {
      await act(async () => {
        upload.container.querySelector("textarea")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...p.modifier }));
      });
      assert.equal(queueGuides, 1, "an uploading attachment still counts as a draft");
      assert.equal(submissions.at(-1).canSend, false);
    } finally { await upload.cleanup(); }
  });

  for (const locale of ["en", "zh-CN", "zh-TW"]) test(`${p.shell}/${locale}: workspace, sidebar and composer show consistent shortcuts`, async () => {
    platform(p.shell, p.browser); setLocale(locale);
    const searchRef = { current: null as HTMLInputElement | null };
    const query = { isLoading: false, isError: false, refetch: noop };
    const ui = await mount(h("div", null,
      h(WorkspaceLibrary, { active: true, sessionID: "", token: "", entries: [], savedQuery: query, browserTabsQuery: query,
        childSessions: [], childrenQuery: query, scheduledTasks: [], scheduledTasksQuery: query, onOpenSaved: noop, onOpenBrowserURL: noop, onOpenTab: noop, searchRef }),
      h(RailPanel, { token: "", sessions: [], scheduledTasks: [], projects: [], isLoading: false, isError: false, draftActive: true,
        archivePending: false, onCreate: noop, onSearch: noop, onCreateProject: noop, onCreateProjectSession: noop, onSelect: noop,
        onOpenSplit: noop, onArchive: noop, onPinChange: noop, onPlacementChange: noop, onProjectChange: noop, onRename: noop, onRefetch: noop }),
      h(ComposerToolbar, { session: { id: "", model: "fixture" }, token: "", steering: true, showSendButton: true, sendEnabled: true,
        onAddClick: noop, onCancel: noop, onModelPickerClose: noop, onReasoningChange: noop, onUIContextEnabledChange: noop }),
    ), true);
    try {
      const search = ui.container.querySelector('[data-overview-search]')!;
      assert.equal(search.getAttribute("aria-keyshortcuts"), p.aria + "+K");
      assert.equal(ui.container.querySelector('[data-workspace-overview] kbd')?.textContent?.trim(), p.label + "K");
      const event = new dom.window.KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true, ...p.modifier });
      await act(async () => { window.dispatchEvent(event); });
      assert.equal(event.defaultPrevented, true); assert.equal(document.activeElement, search);
      const rail = ui.container.querySelector<HTMLButtonElement>("[data-rail-search]")!;
      assert.equal(rail.getAttribute("aria-keyshortcuts"), p.aria + "+K");
      await act(async () => { rail.focus(); });
      await waitFor(() => [...document.querySelectorAll('[role="tooltip"] kbd')].some(el => el.textContent === p.label + "K"), "sidebar tooltip");
      const send = ui.container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      assert.equal(send.getAttribute("aria-keyshortcuts"), "Enter " + p.aria + "+Enter");
      await act(async () => { send.focus(); });
      await waitFor(() => [...document.querySelectorAll('[role="tooltip"] kbd')].some(el => el.textContent === p.enterLabel), "guide tooltip");
    } finally { await ui.cleanup(); }
  });

  test(`${p.shell}: Studio and embedded browser find/print menus use the same labels and accessibility hints`, async () => {
    platform(p.shell, p.browser); setLocale("en");
    const bridge = { getCredentialState: async () => ({ available: false, credentials: [], prompt: null }), print: async () => ({ ok: true }) };
    Object.assign(window, { puddingElectronBrowser: bridge });
    const ui = await mount(h("div", null,
      h(DropdownMenu, null, h(DropdownMenuTrigger, { asChild: true }, h("button", { "data-test-page-menu": "" }, "Page")),
        h(DropdownMenuContent, null, h(PageMenuItems, { onFind: noop, onPrint: noop, zoomPercent: 100, onZoom: noop }))),
      h(BrowserOptionsMenu, { active: true, sessionID: "fixture", activeTab: { id: "tab" }, onOpenFind: noop }),
    ), true);
    const checkMenu = () => {
      for (const key of ["F", "P"]) {
        const item = document.querySelector(`[role="menuitem"][aria-keyshortcuts="${p.aria}+${key}"]`);
        assert.ok(item); assert.equal(item.querySelector('[data-slot="dropdown-menu-shortcut"]')?.textContent, p.label + key);
      }
    };
    const closeMenu = async (trigger: HTMLButtonElement) => {
      await act(async () => { document.querySelector('[role="menu"]')!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      // Radix restores focus on a timer after removing the menu. Wait for that
      // restoration before opening another menu, or it dismisses the new one.
      await waitFor(() => !document.querySelector('[role="menu"]') && document.activeElement === trigger, "menu closed and focus restored");
    };
    try {
      const page = ui.container.querySelector<HTMLButtonElement>("[data-test-page-menu]")!;
      await act(async () => { page.focus(); page.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
      await waitFor(() => !!document.querySelector('[role="menu"]'), "page menu open"); checkMenu();
      await closeMenu(page);
      const browser = [...ui.container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.getAttribute("aria-label") === translate("browser.options"))!;
      assert.ok(browser, "browser options trigger");
      await act(async () => { browser.focus(); browser.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
      await waitFor(() => !!document.querySelector('[role="menu"]'), "browser menu open"); checkMenu();
      await closeMenu(browser);
    } finally { await ui.cleanup(); Reflect.deleteProperty(window, "puddingElectronBrowser"); }
  });
}
