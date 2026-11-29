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
const { primaryShortcut, isPrimaryModifier } = await server.ssrLoadModule("/src/lib/keyboardShortcuts.ts");
const { ComposerTextArea } = await server.ssrLoadModule("/src/components/ComposerTextArea.tsx");
const { ComposerToolbar } = await server.ssrLoadModule("/src/components/ComposerToolbar.tsx");
const { ComposerQueue } = await server.ssrLoadModule("/src/components/ComposerQueue.tsx");
const { WorkspaceLibrary } = await server.ssrLoadModule("/src/components/workspace/WorkspaceLibrary.tsx");
const { RailPanel } = await server.ssrLoadModule("/src/components/session-rail/RailPanel.tsx");
const { PageMenuItems } = await server.ssrLoadModule("/src/studio/PageMenuItems.tsx");
const { BrowserOptionsMenu } = await server.ssrLoadModule("/src/browser/BrowserOptionsMenu.tsx");
const { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } = await server.ssrLoadModule("/src/components/ui/dropdown-menu.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { ClientCapabilitiesContext, desktopCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const noop = () => {};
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
  return { container, cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); } };
}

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
        childSessions: [], childrenQuery: query, scheduledTasks: [], scheduledTasksQuery: query, onOpenSaved: noop, onOpenBrowserURL: noop, searchRef }),
      h(RailPanel, { token: "", sessions: [], scheduledTasks: [], projects: [], isLoading: false, isError: false, draftActive: true,
        archivePending: false, onCreate: noop, onSearch: noop, onCreateProject: noop, onCreateProjectSession: noop, onSelect: noop,
        onOpenSplit: noop, onArchive: noop, onPinChange: noop, onPlacementChange: noop, onProjectChange: noop, onRename: noop, onRefetch: noop }),
      h(ComposerToolbar, { session: { id: "", model: "fixture" }, token: "", steering: true, showSendButton: true, sendEnabled: true,
        onAddClick: noop, onCancel: noop, onModelPickerClose: noop, onReasoningChange: noop, onUIContextEnabledChange: noop }),
    ));
    try {
      const search = ui.container.querySelector('[data-library-browser] input')!;
      assert.equal(search.getAttribute("aria-keyshortcuts"), p.aria + "+K");
      assert.equal(ui.container.querySelector('[data-library-browser] kbd')?.textContent?.trim(), p.label + "K");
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
