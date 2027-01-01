import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, useState } from "react";
import { flushSync } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { TestProviders } from "./transcript-providers.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
Object.defineProperty(dom.window, "matchMedia", { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
// jsdom has scroll offsets but doesn't implement Element.scrollTo.
Object.defineProperty(dom.window.HTMLElement.prototype, "scrollTo", {
  value(this: HTMLElement, { left, top }: ScrollToOptions) {
    if (left !== undefined) this.scrollLeft = left;
    if (top !== undefined) this.scrollTop = top;
  },
});
for (const name of ["window", "document", "navigator", "localStorage", "HTMLElement", "HTMLInputElement", "NodeFilter", "Element", "Node", "DocumentFragment", "Event", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { self: dom.window, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
after(() => dom.window.close());
const server = await createTestViteServer();
const { TurnParts, partsFromMessages, partsFromOverlay, mergeHostToolParts } = await server.ssrLoadModule("/src/components/transcript/TurnParts.tsx");
const { extractTurnPlan } = await server.ssrLoadModule("/src/components/transcript/turnPlan.ts");
const { TurnPlanCard } = await server.ssrLoadModule("/src/components/transcript/TurnPlanCard.tsx");
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { toolIcon, puddingHostToolKind } = await server.ssrLoadModule("/src/lib/toolPresentation.ts");

const { ProjectFileViewer } = await server.ssrLoadModule("/src/components/project/ProjectFileViewer.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { useFilePreviews, closeFilePreview, clearFilePreviews } = await server.ssrLoadModule("/src/state/filePreviewStore.ts");
const { useWorkspaceSessionUI, getWorkspaceSessionUI, closeWorkspaceTab, setWorkspaceActiveTab, discardWorkspaceSession } = await server.ssrLoadModule("/src/state/workspaceStore.ts");
const { ClientCapabilitiesContext, desktopCapabilities, remoteCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
const pixelPNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jaysAAAAASUVORK5CYII=", "base64"));

function previewWorkspace() {
  const previews = useFilePreviews("media");
  const { project, presentation } = useWorkspaceSessionUI("media");
  if (presentation === "hidden" || !previews.length) return null;
  return createElement(ProjectFileViewer, {
    active: true, sessionID: "media", token: "test-token", roots: [], tabs: [], openFiles: [], dirtyKeys: new Set(),
    previewTabs: previews, activePreview: previews.find((entry: { id: string }) => "file:" + entry.id === project.activeTab),
    onActivatePreview: (id: string) => setWorkspaceActiveTab("media", "file:" + id),
    onClosePreviews: (ids: string[]) => ids.forEach(id => { closeFilePreview("media", id); closeWorkspaceTab("media", "file:" + id); }),
  });
}

function createImagePreviewRoot(context: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const observer = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class { observe() {} disconnect() {} } });
  context.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    if (observer) Object.defineProperty(globalThis, "ResizeObserver", observer);
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  });
  return { host, root };
}

async function renderImageLinkChat(context: TestContext, text: string, remote = false) {
  const { host, root } = createImagePreviewRoot(context);
  const client = new QueryClient();
  context.after(() => {
    clearFilePreviews();
    discardWorkspaceSession("media");
    client.clear();
  });
  await act(async () => root.render(createElement(TestProviders, { client },
    createElement(ClientCapabilitiesContext.Provider, { value: remote ? remoteCapabilities : desktopCapabilities },
      createElement(AppTooltipProvider, null,
        createElement(TurnParts, { parts: [{ type: "text", text }], sessionID: "media", token: "test-token" }),
        createElement(previewWorkspace))))));
  return host;
}

function mockImageDesktop(context: TestContext, bridge: object) {
  const previous = Object.getOwnPropertyDescriptor(window, "puddingElectronDesktop");
  Object.defineProperty(window, "puddingElectronDesktop", { configurable: true, value: bridge });
  context.after(() => {
    if (previous) Object.defineProperty(window, "puddingElectronDesktop", previous);
    else Reflect.deleteProperty(window, "puddingElectronDesktop");
  });
}

function buttonWithLabel(scope: ParentNode, label: string) {
  const button = Array.from(scope.querySelectorAll("button")).find(button => button.getAttribute("aria-label") === label);
  assert.ok(button, label);
  return button;
}

for (const remote of [false, true]) test(`${remote ? "remote" : "desktop"}: Markdown session links navigate inside the app by click, Enter and middle click`, async (context) => {
  const targetID = "sess_qp3761syjmgv";
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient();
  const external = context.mock.fn();
  mockImageDesktop(context, { openExternal: external });
  const fetch = context.mock.method(globalThis, "fetch", async () => { throw new Error("Session navigation must not open a browser or fetch project files"); });
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute, path: "/",
    validateSearch: (search: Record<string, unknown>) => ({ session: typeof search.session === "string" ? search.session : undefined }),
    component: () => createElement(QueryClientProvider, { client, children:
      createElement(ClientCapabilitiesContext.Provider, { value: remote ? remoteCapabilities : desktopCapabilities },
        createElement(TurnParts, { parts: [{ type: "text", text: `[测试会话](session://${targetID})` }], sessionID: "source", token: "test-token" })) }),
  });
  const router = createRouter({ routeTree: rootRoute.addChildren([route]), history: createMemoryHistory({ initialEntries: ["/?session=source"] }) });
  context.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  await act(async () => { await router.load(); root.render(createElement(RouterProvider, { router })); });
  for (const activate of [
    (link: HTMLElement) => link.click(),
    (link: HTMLElement) => link.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })),
    (link: HTMLElement) => link.dispatchEvent(new dom.window.MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })),
  ]) {
    await act(async () => { await router.navigate({ to: "/", search: { session: "source" } }); });
    const link = host.querySelector<HTMLElement>('[role="link"]');
    assert.ok(link);
    assert.equal(link.textContent, "测试会话");
    assert.equal(link.getAttribute("href"), null);
    await act(async () => { activate(link); });
    assert.equal(router.state.location.search.session, targetID);
  }
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(external.mock.callCount(), 0);
});

test("a saved chat image opens a reusable file tab alongside the chat, with zoom and original download", async (context) => {
  const nativeFetch = globalThis.fetch;
  const requests: string[] = [];
  const path = "/local-agents/workspaces/media/hotel poster.png";
  let saved!: (request: unknown) => void;
  const download = new Promise(resolve => { saved = resolve; });
  mockImageDesktop(context, { saveToDownloads: async (request: unknown) => { saved(request); return { saved: true }; } });
  context.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    if (input.startsWith("blob:")) return nativeFetch(input);
    const url = new URL(input, document.baseURI);
    requests.push(url.pathname);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-token");
    if (url.pathname === "/sessions/media/project/tree") return Response.json({ projectID: "", roots: [] });
    assert.equal(url.pathname, "/sessions/media/output-image");
    assert.equal(url.searchParams.get("path"), path);
    return new Response(pixelPNG, { headers: { "Content-Type": "image/png" } });
  });
  const host = await renderImageLinkChat(context, `[打开海报原图](${encodeURI(path)})`);
  const link = host.querySelector("a")!;
  assert.deepEqual(requests, []);
  await act(async () => link.click());
  const image = host.querySelector('img[alt="hotel poster.png"]') as HTMLImageElement;
  assert.ok(image);
  assert.ok(link.isConnected);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  const tab = getWorkspaceSessionUI("media").project.activeTab;
  assert.match(tab, /^file:/);
  assert.deepEqual(requests, ["/sessions/media/project/tree", "/sessions/media/output-image"]);
  assert.deepEqual(new Uint8Array(await (await nativeFetch(image.src)).arrayBuffer()), pixelPNG);
  await act(async () => buttonWithLabel(host, translate("project.browserZoomReset", "en")).click());
  assert.ok(buttonWithLabel(host, translate("project.browserZoomFit", "en")));
  await act(async () => {
    buttonWithLabel(host, translate("imageLightbox.download", "en")).click();
    assert.deepEqual(await download, { filename: "hotel poster.png", data: Buffer.from(pixelPNG).toString("base64") });
  });
  await act(async () => link.click());
  assert.equal(getWorkspaceSessionUI("media").project.activeTab, tab);
  assert.equal(requests.filter(path => path.endsWith("/output-image")).length, 1);
  await act(async () => buttonWithLabel(host, translate("project.browserCloseTab", "en") + " hotel poster.png").click());
  assert.equal(host.querySelector("img"), null);
  await assert.rejects(nativeFetch(image.src));
});

function mockOutsideImage(context: TestContext) {
  context.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, document.baseURI);
    if (url.pathname === "/sessions/media/project/tree") return Response.json({ projectID: "", roots: [] });
    assert.equal(url.pathname, "/sessions/media/output-image");
    assert.equal(url.searchParams.get("path"), "/outside/hotel poster.png");
    return Response.json({ error: "outside_session_workspace" }, { status: 403 });
  });
}

test("gallery zoom follows the current image and resets when switching between loaded images", async (context) => {
  const { ImageLightbox } = await server.ssrLoadModule("/src/components/ImageLightbox.tsx");
  const { root } = createImagePreviewRoot(context);
  context.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 600);
  context.mock.getter(dom.window.HTMLElement.prototype, "clientHeight", () => 500);
  const images = [
    { id: "a", name: "wide.png", url: "data:,wide" },
    { id: "b", name: "tall.png", url: "data:,tall" },
  ];
  function Gallery() {
    const [openIndex, onOpenIndexChange] = useState<number | null>(0);
    return createElement(ImageLightbox, { images, openIndex, onOpenIndexChange });
  }
  await act(async () => root.render(createElement(Gallery)));
  const dialog = document.querySelector('[role="dialog"]')!;
  const wide = dialog.querySelector<HTMLImageElement>('img[alt="wide.png"]')!;
  const tall = dialog.querySelector<HTMLImageElement>('img[alt="tall.png"]')!;
  const click = (key: string) => act(async () => buttonWithLabel(dialog, translate(key, "en")).click());
  await act(async () => {
    Object.defineProperties(wide, { naturalWidth: { value: 1200 }, naturalHeight: { value: 800 } });
    Object.defineProperties(tall, { naturalWidth: { value: 300 }, naturalHeight: { value: 1000 } });
    wide.dispatchEvent(new Event("load"));
    tall.dispatchEvent(new Event("load"));
  });
  assert.equal(wide.style.width, "600px");
  await click("project.browserZoomIn");
  assert.ok(parseFloat(wide.style.width) > 600);
  await click("imageLightbox.next");
  assert.equal(tall.style.height, "500px");
  await act(async () => { tall.dispatchEvent(new dom.window.MouseEvent("dblclick", { bubbles: true })); });
  assert.equal(tall.style.height, "1000px");
  await click("project.browserZoomFit");
  assert.equal(tall.style.height, "500px");
  await click("imageLightbox.previous");
  assert.equal(wide.style.width, "600px");
});

test("long image previews zoom out below 10%, fit the width and keep ordinary scrolling", async (context) => {
  const { ProjectImagePreview } = await server.ssrLoadModule("/src/components/project/ProjectImagePreview.tsx");
  const { host, root } = createImagePreviewRoot(context);
  context.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => 648);
  context.mock.getter(dom.window.HTMLElement.prototype, "clientHeight", () => 648);
  await act(async () => root.render(createElement(AppTooltipProvider, null,
    createElement(ProjectImagePreview, { active: true, alt: "long.png", src: "data:," }))));
  const image = host.querySelector<HTMLImageElement>('img[alt="long.png"]')!;
  Object.defineProperties(image, { naturalWidth: { value: 1000 }, naturalHeight: { value: 12000 } });
  await act(async () => { image.dispatchEvent(new Event("load")); });
  const width = () => parseFloat(image.style.width);
  const wheel = async (init: WheelEventInit) => {
    const event = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100, ...init });
    await act(async () => { image.dispatchEvent(event); });
    return event.defaultPrevented;
  };

  assert.equal(width(), 50);
  assert.equal(await wheel({ ctrlKey: true }), true);
  assert.ok(width() < 50);
  const afterWheel = width();
  await act(async () => buttonWithLabel(host, translate("project.browserZoomOut", "en")).click());
  assert.ok(width() < afterWheel);
  const fitWidth = buttonWithLabel(host, translate("project.browserZoomFitWidth", "en"));
  await act(async () => fitWidth.click());
  assert.equal(fitWidth.getAttribute("aria-pressed"), "true");
  assert.equal(width(), 600);
  assert.equal(await wheel({}), false);
  assert.equal(width(), 600);
  assert.equal(await wheel({ metaKey: true, deltaY: -100 }), true);
  assert.ok(width() > 600);
  assert.equal(fitWidth.getAttribute("aria-pressed"), "false");
  await act(async () => buttonWithLabel(host, translate("project.browserZoomFit", "en")).click());
  assert.equal(width(), 50);
});

test("clicking an outside image opens it directly, reuses its tab, and reads it afresh after closing", async (context) => {
  mockOutsideImage(context);
  const calls: string[] = [];
  let finish!: (result: unknown) => void;
  mockImageDesktop(context, {
    takeClickedImagePreview: () => (path: string) => { calls.push(path); return new Promise(resolve => { finish = resolve; }); },
  });
  const host = await renderImageLinkChat(context, "[poster](/outside/hotel%20poster.png) [original](file:///outside/hotel%20poster.png#logo)");
  const [path, fileURL] = host.querySelectorAll("a");
  assert.deepEqual(calls, []);
  await act(async () => { path.click(); fileURL.click(); });
  assert.deepEqual(calls, ["/outside/hotel poster.png"]);
  const image = { ok: true, bytes: pixelPNG.buffer, type: "image/png", name: "hotel poster.png" };
  await act(async () => finish(image));
  const tab = getWorkspaceSessionUI("media").project.activeTab;
  assert.match(tab, /^file:/);
  assert.ok(host.querySelector('img[alt="hotel poster.png"]'));
  await act(async () => path.click());
  assert.equal(getWorkspaceSessionUI("media").project.activeTab, tab);
  assert.equal(calls.length, 1);
  await act(async () => buttonWithLabel(host, translate("project.browserCloseTab", "en") + " hotel poster.png").click());
  assert.equal(host.querySelector("img"), null);
  await act(async () => path.click());
  assert.equal(calls.length, 2);
  await act(async () => finish(image));
  assert.ok(host.querySelector('img[alt="hotel poster.png"]'));
});

test("remote chat cannot open a host image outside its authorized directories", async (context) => {
  mockOutsideImage(context);
  const read = context.mock.fn();
  mockImageDesktop(context, { takeClickedImagePreview: read });
  const host = await renderImageLinkChat(context, "[poster](/outside/hotel%20poster.png)", true);
  await act(async () => host.querySelector("a")!.click());
  assert.equal(read.mock.callCount(), 0);
  assert.equal(getWorkspaceSessionUI("media").presentation, "hidden");
});

test("child links reuse the parent project tab and keep private directories in the child", async context => {
  const { ChildProjectNavigation } = await server.ssrLoadModule("/src/components/project/ChildProjectNavigation.tsx");
  const { CodeToolDetails } = await server.ssrLoadModule("/src/components/transcript/CodeToolDetails.tsx");
  const { useProjectFileReveal, consumeProjectFileReveal } = await server.ssrLoadModule("/src/state/projectRevealStore.ts");
  const { host, root } = createImagePreviewRoot(context);
  const client = new QueryClient();
  const parent = "parent-links", child = "child-links";
  const roots = [
    { id: "p", name: "project", path: "/project", sources: ["project"] },
    { id: "s", name: "scratch", path: "/private", sources: ["scratch"], temporary: true },
  ];
  context.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, document.baseURI);
    if (url.pathname === "/sessions/" + child + "/project/tree") return Response.json({ projectID: "p", roots });
    assert.equal(url.pathname, "/sessions/" + child + "/project/entry");
    return Response.json({ rootID: url.searchParams.get("rootID"), path: url.searchParams.get("path"), type: "file" });
  });
  const reveals = new Map<string, { serial: number; absolutePath?: string; relativePath?: string; line?: number }>();
  function Watch({ id }: { id: string }) {
    const reveal = useProjectFileReveal(id);
    if (reveal) reveals.set(id, reveal);
    return null;
  }
  context.after(() => {
    for (const [id, reveal] of reveals) consumeProjectFileReveal(id, reveal.serial);
    for (const id of [parent, child]) discardWorkspaceSession(id);
    client.clear();
  });
  setWorkspaceActiveTab(parent, "project");
  setWorkspaceActiveTab(parent, "child:" + child);
  const text = "[image](docs/art.jpg) [source](/project/src/app.ts#L12) [private](/private/note.md)";
  await act(async () => root.render(createElement(TestProviders, { client },
    createElement(ChildProjectNavigation, { parentSessionID: parent, token: "test-token" },
      createElement(TurnParts, { parts: [{ type: "text", text }], sessionID: child, token: "test-token" }),
      createElement(CodeToolDetails, { name: "builtin_file_read", sessionID: child, args: {},
        result: { path: "/project/tool.ts", content: "let x = 7;" } })),
    createElement(Watch, { id: parent }), createElement(Watch, { id: child }))));
  const [image, source, privateFile] = host.querySelectorAll("a");
  await act(async () => image.click());
  assert.equal(reveals.get(parent)?.relativePath, "docs/art.jpg");
  assert.equal(getWorkspaceSessionUI(parent).activeTab, "project");
  setWorkspaceActiveTab(parent, "child:" + child);
  await act(async () => source.click());
  assert.equal(reveals.get(parent)?.relativePath, "src/app.ts");
  assert.equal(reveals.get(parent)?.line, 12);
  setWorkspaceActiveTab(parent, "child:" + child);
  const openTool = [...host.querySelectorAll("button")].find(button => button.textContent.trim() === translate("transcript.codeOpenPreview", "en"));
  assert.ok(openTool);
  await act(async () => openTool.click());
  assert.equal(getWorkspaceSessionUI(parent).activeTab, "project");
  assert.equal(reveals.get(parent)?.absolutePath, "/project/tool.ts");
  assert.deepEqual(getWorkspaceSessionUI(parent).tabOrder, ["project", "child:" + child]);
  assert.equal(getWorkspaceSessionUI(child).presentation, "hidden");
  setWorkspaceActiveTab(parent, "child:" + child);
  await act(async () => privateFile.click());
  assert.equal(reveals.get(child)?.relativePath, "note.md");
  assert.equal(getWorkspaceSessionUI(parent).activeTab, "child:" + child);
});

test("a missing image in an authorized directory leaves the open file tab intact", async (context) => {
  const checked: string[] = [];
  context.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, document.baseURI);
    if (url.pathname.endsWith("/project/tree")) return Response.json({
      projectID: "p", roots: [{ id: "r", name: "project", path: "/project" }],
    });
    if (url.pathname.endsWith("/output-image")) {
      assert.equal(url.searchParams.get("path"), "/session/poster.png");
      return new Response(pixelPNG, { headers: { "Content-Type": "image/png" } });
    }
    assert.equal(url.pathname, "/sessions/media/project/entry");
    assert.equal(url.searchParams.get("rootID"), "r");
    checked.push(url.searchParams.get("path")!);
    return Response.json({ error: "project_path_not_found" }, { status: 404 });
  });
  const host = await renderImageLinkChat(context, "[poster](/session/poster.png) [missing](/project/missing.png)");
  const [poster, missing] = host.querySelectorAll("a");
  await act(async () => poster.click());
  const image = host.querySelector('img[alt="poster.png"]');
  assert.ok(image);
  const active = getWorkspaceSessionUI("media").project.activeTab;
  await act(async () => missing.click());
  assert.deepEqual(checked, ["missing.png"]);
  assert.equal(getWorkspaceSessionUI("media").project.activeTab, active);
  assert.equal(host.querySelector('img[alt="poster.png"]'), image);
});

function detailButtons(root: ParentNode, key: "transcript.codeRawData" | "transcript.mcpCallRecord" | "transcript.audit.title") {
  const label = translate(key, "en");
  return [...root.querySelectorAll<HTMLButtonElement>("button")].filter(button => button.getAttribute("aria-label") === label);
}

async function selectRawTab(dialog: Element, key: string) {
  const tab = [...dialog.querySelectorAll<HTMLElement>('[role="tab"]')].find(node => node.textContent === translate(key, "en"));
  assert.ok(tab, key);
  await act(async () => tab.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 })));
  assert.equal(tab.getAttribute("aria-selected"), "true");
  return JSON.parse(dialog.querySelector('[role="tabpanel"]:not([hidden]) code')!.textContent!);
}

const image = (id: string) => ({ id, name: `${id}.png`, attachmentKey: `media/${id}.png`, mime: "image/png", size: 100, url: `/sessions/media/attachments/${id}.png` });
function project(names: string[], live: boolean, sharedImage = false) {
  const tools = names.map((name, i) => ({ name, id: `call-${i}`, attachment: image(sharedImage ? "shared" : `image-${i}`) }));
  if (live) return partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "", parts: tools.map(({ name, id, attachment }) => ({
    type: "tool", callID: id, name, phase: "ok", argsText: "{}", resultContent: "{}", resultOk: true, attachments: [attachment],
  })) }, "");
  const messages = [{ id: "reply", sessionID: "media", turnID: "turn", role: "assistant", parts: tools.flatMap(({ name, id, attachment }) => [
    { type: "tool_use", id, name, args: {} },
    { type: "tool_result", id, name, ok: true, content: "{}", attachments: [attachment] },
    // The backend also persists model-context images as standalone parts.
    { type: "attachment", ...attachment },
  ]) }];
  const before = structuredClone(messages);
  const parts = partsFromMessages(messages);
  assert.deepEqual(messages, before, "presentation leaves canonical attachments untouched");
  return parts;
}
function render(parts: unknown[], open = false, showRawToolInfo = false) {
  const client = new QueryClient();
  try {
    return JSDOM.fragment(renderToStaticMarkup(createElement(TestProviders, { client }, createElement(TurnParts, {
      parts, token: "", disclosureRootKey: "media", displaySettings: { showRawToolInfo },
      disclosure: { hasState: () => open, isOpen: () => open, setOpen: () => {} },
    }))));
  } finally { client.clear(); }
}

function renderStreamedText(text: string, status = "streaming", parts: object[] = [{ type: "text", text }]) {
  return render(partsFromOverlay({ sessionID: "media", turnID: "turn", parts, status, text }, text, "streaming_text"));
}

test("Antigravity output exhaustion shows a localized disclosure with the original diagnostic", () => {
  const diagnostic = "\n⚠ agent executor error: generating and executing: A response attempt was discarded due to an unspecified provider stop reason\nOutput retries exhausted after 4 attempts\n";
  const message = { type: "text", text: diagnostic };
  const title = translate("transcript.errorAntigravityOutputRetries", "en").replace("{count}", "4");
  for (const parts of [
    partsFromMessages([{ id: "warning", role: "assistant", parts: [message] }]),
    partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: diagnostic, parts: [message] }, diagnostic),
  ]) {
    const closed = render(parts);
    assert.equal(closed.querySelector("summary")?.textContent, title);
    assert.ok(!closed.textContent?.includes("agent executor error"));
    const open = render(parts, true);
    assert.equal(open.querySelector("pre")?.textContent, diagnostic.trim());
    assert.equal(open.textContent?.trim(), title + diagnostic.trim());
  }
  const quoted = render([{ type: "text", text: "Example:\n\n```text\n" + diagnostic + "```" }]);
  assert.ok(quoted.querySelector("code")?.textContent?.includes("agent executor error"));
  assert.ok(!quoted.textContent?.includes(title));
});

test("Antigravity verification warning shows a localized actionable notice with the original diagnostic", () => {
  const title = translate("transcript.errorAntigravityVerificationRequired", "en");
  const hint = translate("transcript.errorAntigravityVerificationRequiredHint", "en");
  for (const diagnostic of ["⚠ Verification Required", "⚠️ Verification Required: sign in again"]) {
    const message = { type: "text", text: diagnostic };
    for (const parts of [
      partsFromMessages([{ id: "verify", role: "assistant", parts: [message] }]),
      partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: diagnostic, parts: [message] }, diagnostic),
    ]) {
      const closed = render(parts);
      assert.equal(closed.querySelector("summary")?.textContent, title + hint);
      assert.ok(!closed.textContent?.includes("Verification Required"));
      const open = render(parts, true);
      assert.equal(open.querySelector("summary")?.textContent, title);
      assert.equal(open.querySelector("p")?.textContent, hint);
      assert.equal(open.querySelector("pre")?.textContent, diagnostic);
    }
  }
  const quoted = render([{ type: "text", text: "Example:\n\n```text\n⚠ Verification Required\n```" }]);
  assert.ok(quoted.querySelector("code")?.textContent?.includes("Verification Required"));
  assert.ok(!quoted.textContent?.includes(title));
});

test("Antigravity low-credits warning shows a localized disclosure without hijacking unrecognized warnings", () => {
  const creditsTitle = translate("transcript.errorAntigravityCreditsLow", "en");
  const creditsMsg = "⚠ Your AI credits balance is too low to continue.";
  const creditsClosed = render(partsFromMessages([{ id: "credits", role: "assistant", parts: [{ type: "text", text: creditsMsg }] }]));
  assert.ok(creditsClosed.textContent?.includes(creditsTitle));
  assert.ok(!creditsClosed.querySelector("pre"));

  const unrecognizedMsg = "⚠ Model temporarily unavailable due to high demand.";
  const unrecognized = render(partsFromMessages([{ id: "other", role: "assistant", parts: [{ type: "text", text: unrecognizedMsg }] }]));
  assert.ok(unrecognized.textContent?.includes(unrecognizedMsg));
  assert.ok(!unrecognized.querySelector("details"));
});

test("Antigravity questions delivered in chat keep their question and genuine failures stay visible", () => {
  const question = "Which colour?";
  const name = "antigravity.ask_question";
  const args = { questions: [{ question, options: ["Red", "Blue"] }] };
  const legacy = "Antigravity ended before this tool returned";
  const asked = translate("transcript.toolQuestionAsked", "en");
  const failed = translate("transcript.toolFailed", "en");
  for (const [content, ok, text, status, sent] of [
    ['{"status":"awaiting_user"}', true, question, "completed", true],
    [legacy, false, question, "completed", true],
    [legacy, false, question, "failed", false],
    [legacy, false, "Other text", "completed", false],
    ['{"status":"failed","rawOutput":"Question rejected"}', false, question, "completed", false],
  ] as const) {
    const reply = { type: "text", text };
    const saved = partsFromMessages([{ id: "question", role: "assistant", parts: [
      { type: "tool_use", id: "ask", name, args }, reply, { type: "tool_result", id: "ask", name, content, ok },
    ] }], status);
    const live = partsFromOverlay({ sessionID: "s", turnID: "t", status, text, parts: [
      { type: "tool", callID: "ask", name, argsText: JSON.stringify(args), phase: ok ? "ok" : "error", resultContent: content, resultOk: ok }, reply,
    ] }, text);
    for (const parts of [saved, live]) {
      const view = render(parts, true);
      assert.equal(view.textContent?.includes(asked), sent);
      assert.equal(view.textContent?.includes(failed), !sent);
      assert.ok(view.textContent?.includes(text));
      assert.equal(parts[0].resultContent, content);
    }
  }
});

test("streamed web and file links keep their formatted label until the destination closes", () => {
  for (const destination of ["https://example.com/" + "long-path/".repeat(40) + "a(b)", "</folder/long name/report.md>", "/folder/a\\(b\\).md", "url (title with spaces)"]) {
    const prefix = "查看 [**报告**](";
    for (const end of new Set([0, 1, Math.ceil(destination.length / 2), destination.length - 1, destination.length])) {
      const fragment = renderStreamedText(prefix + destination.slice(0, end));
      assert.equal(fragment.querySelector("p")?.textContent, "查看 报告");
      assert.equal(fragment.querySelector("strong")?.textContent, "报告");
      assert.equal(fragment.querySelector("a"), null);
    }
    const completed = prefix + destination + ")";
    const link = renderStreamedText(completed).querySelector("a");
    assert.equal(link?.textContent, "报告");
    assert.equal(link?.outerHTML, renderStreamedText(completed, "completed").querySelector("a")?.outerHTML);
  }
});

test("pending link projection ends at the text part boundary or when streaming stops", () => {
  const text = "See [report](/folder/unfinished";
  for (const status of ["completed", "cancelled", "failed"]) {
    assert.equal(renderStreamedText(text, status).querySelector("p")?.textContent, text);
  }
  const saved = partsFromMessages([{ id: "reply", role: "assistant", parts: [{ type: "text", text }] }]);
  assert.equal(render(saved).querySelector("p")?.textContent, text);
  assert.equal(renderStreamedText(text, "streaming", []).querySelector("p")?.textContent, "See report");
  const parts = [{ type: "text", text }, { type: "thought", text: "thinking" }, { type: "text", text }];
  const paragraphs = renderStreamedText(text, "streaming", parts).querySelectorAll("p");
  assert.equal(paragraphs[0].textContent, text);
  assert.equal(paragraphs[paragraphs.length - 1].textContent, "See report");
});

test("link-like text in code, escapes and ordinary prose keeps its Markdown meaning", () => {
  for (const text of ["`[name](url`", "```text\n[name](url", "\\[literal](path", "[x](two words", "already [done](url) and plain text"]) {
    const actual = renderStreamedText(text);
    const final = renderStreamedText(text, "completed");
    assert.equal(actual.textContent, final.textContent);
    assert.equal(actual.querySelectorAll("a").length, final.querySelectorAll("a").length);
  }
});

test("Markdown fences preview by default and keep the original source available during streaming", async (context) => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  const writes: string[] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { writes.push(value); } } });
  context.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  function button(key: string) {
    const label = translate(key, "en");
    const match = [...host.querySelectorAll("button")].find(node => node.getAttribute("aria-label") === label);
    assert.ok(match, label);
    return match;
  }
  async function show(source: string, active: boolean) {
    const text = "````markdown\n" + source + (active ? "" : "\n````");
    await act(async () => root.render(createElement(TestProviders, { client }, createElement(TurnParts, {
      parts: [{ type: "text", key: "doc", text, active }], disclosureRootKey: "doc",
    }))));
  }
  const source = '# Guide\n\n1. Run `example`\n\n<img src="/files/demo.png" alt="Demo">\n\n```sh\nexample --help\n```';
  await show(source, true);
  assert.equal(host.querySelector("h1")?.textContent, "Guide");
  assert.equal(host.querySelector("li code")?.textContent, "example");
  assert.equal(host.querySelector("pre code")?.textContent, "example --help");
  assert.ok(host.querySelector('img[alt="Demo"]'));
  // The shell example inside the preview keeps its own wrap control.
  await act(async () => button("transcript.codeNoWrap").click());
  assert.equal(button("transcript.codeWrap").getAttribute("aria-pressed"), "false");
  const toggle = button("project.browserSource");
  const copy = button("common.copy");
  assert.deepEqual([...host.querySelectorAll("button")].slice(0, 2), [toggle, copy]);
  await act(async () => copy.click());
  assert.equal(writes.at(-1), source);
  await act(async () => toggle.click());
  const complete = source + "\n\nDone.";
  await show(complete, false);
  assert.equal(host.querySelector("h1"), null);
  assert.equal(host.querySelector("img"), null);
  assert.equal(host.querySelector("pre code")?.textContent, complete);
  assert.equal(button("editor.preview"), toggle);
  assert.deepEqual([...host.querySelectorAll("button")], [toggle, copy]);
  await act(async () => copy.click());
  assert.equal(writes.at(-1), complete);
  await act(async () => button("editor.preview").click());
  assert.equal(host.querySelector("h1")?.textContent, "Guide");
  assert.ok([...host.querySelectorAll("p")].some(node => node.textContent === "Done."));

  const shortFence = renderStreamedText("```MD\n# Heading\n```", "completed");
  assert.equal(shortFence.querySelector("h1")?.textContent, "Heading");
});

test("activity titles and the collapsed group follow each tool call through overlapping updates", async () => {
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const { AssistantOutput } = await server.ssrLoadModule("/src/components/transcript/AssistantOutput.tsx");
  const sessionID = "shimmer", turnID = "shimmer-turn";
  const client = new QueryClient();
  const send = (event: object) => useOverlayStore.getState().applyEvent({ sessionID, turnID, ...event });
  const command = { kind: "turn.tool", callID: "acp:cmd", name: "antigravity.run_command" };
  const search = { kind: "turn.tool", callID: "search", name: "builtin_web_search" };
  const approval = { approvalID: "approval", approvalKind: "agent_permission", callID: command.callID };
  const running = (key: string) => translate("transcript.toolRunningName", "en").replace("{name}", translate(key, "en"));
  const commandTitle = running("transcript.toolCommandRun");
  const searchTitle = running("transcript.toolWebSearch");
  function check(expected: string[]) {
    const { assistants, turnPhases } = useOverlayStore.getState();
    for (const open of [true, false]) {
      const view = createElement(AssistantOutput, {
        sessionID, token: "", disclosureRootKey: turnID,
        assistant: { kind: "live", overlay: assistants[turnID], phase: turnPhases[sessionID] },
        displaySettings: { showRawToolInfo: false },
        disclosure: { hasState: () => true, isOpen: () => open, setOpen: () => {} },
      });
      const root = JSDOM.fragment(renderToStaticMarkup(createElement(TestProviders, { client }, view)));
      assert.equal(root.querySelector("[data-turn-phase]"), null, "tool activity and its approval do not add a separate status row");
      const titles = Array.from(root.querySelectorAll("[data-transcript-activity-label]"), node => node.textContent || "");
      const labels = open ? expected : expected.slice(-1);
      assert.equal(titles.length, labels.length, JSON.stringify({ open, titles, labels }));
      labels.forEach((label, index) => assert.ok(titles[index].startsWith(label), `${titles[index]} starts with ${label}`));
    }
  }
  try {
    send({ ...command, phase: "streaming_args" });
    send({ ...search, phase: "streaming_args" });
    check([translate("transcript.toolPreparingName", "en").replace("{name}", translate("transcript.toolWebSearch", "en"))]);
    send({ ...command, phase: "running" });
    check([commandTitle]);
    send({ ...search, phase: "output", stream: "stdout", content: "progress" });
    check([commandTitle, searchTitle]);
    send({ ...approval, kind: "approval.requested" });
    check([searchTitle]);
    send({ ...approval, kind: "approval.resolved", status: "approved" });
    check([commandTitle, searchTitle]);
    send({ ...search, phase: "ok", ok: true });
    check([commandTitle]);
    send({ kind: "turn.cancelled", seq: 1 });
    check([]);
  } finally {
    client.clear();
    useOverlayStore.getState().clearSession(sessionID);
  }
});

test("thinking, file summaries, fallback phases and compaction share activity styling through completion", async () => {
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const { AssistantOutput, CompactRunMarker } = await server.ssrLoadModule("/src/components/transcript/AssistantOutput.tsx");
  const sessionID = "activity-states", turnID = "activity-states-turn";
  const client = new QueryClient();
  const send = (event: object) => useOverlayStore.getState().applyEvent({ sessionID, turnID, ...event });
  function activity(open: boolean) {
    const { assistants, turnPhases } = useOverlayStore.getState();
    return JSDOM.fragment(renderToStaticMarkup(createElement(TestProviders, { client }, createElement(AssistantOutput, {
      sessionID, token: "", disclosureRootKey: turnID,
      assistant: { kind: "live", overlay: assistants[turnID], phase: turnPhases[sessionID] },
      disclosure: { hasState: () => true, isOpen: () => open, setOpen: () => {} },
    }))));
  }
  function check(label: string | null, summary = "") {
    for (const open of [false, true]) {
      const root = activity(open);
      const labels = root.querySelectorAll("[data-transcript-activity-label]");
      assert.equal(labels.length, label === null ? 0 : 1, root.textContent || "");
      if (label !== null) {
        assert.ok(labels[0].textContent?.includes(label), label);
        assert.ok(labels[0].textContent?.includes(summary), summary);
      }
    }
  }
  try {
    send({ kind: "turn.started", seq: 1 });
    check(translate("session.processing", "en"));
    send({ kind: "turn.compaction", phase: "started" });
    check(translate("transcript.compactRunning", "en"));
    send({ kind: "turn.compaction", phase: "finished" });
    check(translate("session.processing", "en"));
    send({ kind: "turn.delta", part: "thought", delta: "Inspect the files" });
    check(translate("transcript.thinking", "en"));
    for (const [name, key, args] of [
      ["builtin_file_slice", "transcript.toolFileRead", { path: "internal/api/external_agents.go" }],
      ["builtin_file_search", "transcript.toolFileSearch", { path: "internal/api", pattern: "external" }],
      ["builtin_file_list", "transcript.toolFileList", { path: "cmd/puddingd" }],
    ] as const) {
      const tool = { kind: "turn.tool", callID: name, name, argsText: JSON.stringify(args) };
      send({ ...tool, phase: "streaming_args" });
      check(translate("transcript.toolPreparingName", "en").replace("{name}", translate(key, "en")));
      send({ ...tool, phase: "running" });
      check(translate("transcript.toolRunningName", "en").replace("{name}", translate(key, "en")));
      send({ ...tool, phase: "ok", ok: true, content: "{}" });
      check(translate(key, "en"), args.path);
    }
    const commandTitle = translate("transcript.toolCommandRun", "en");
    const exitLabel = translate("transcript.codeExitCode", "en").replace("{code}", "0");
    for (const wrapperFirst of [true, false]) {
      const args = { command: wrapperFirst ? "pwd" : "ls" };
      const execution = { kind: "turn.tool", callID: args.command, name: "builtin_command_run", argsText: JSON.stringify(args) };
      const wrapper = { kind: "turn.tool", callID: "host-" + args.command, name: "codex.run_tool",
        argsText: JSON.stringify({ tool: execution.name, arguments: args }) };
      if (wrapperFirst) send({ ...wrapper, phase: "running" });
      send({ ...execution, phase: "running" });
      send({ ...execution, phase: "ok", ok: true, content: JSON.stringify({ exitCode: 0, durationMs: 441 }) });
      check(commandTitle, args.command);
      if (!wrapperFirst) {
        send({ ...wrapper, phase: "running" });
        check(commandTitle, args.command);
      }
      send({ ...wrapper, phase: "ok", ok: true });
      check(commandTitle, args.command);
      const details = activity(true);
      assert.ok(details.textContent?.includes(translate("transcript.codeSucceeded", "en")) && details.textContent?.includes("441ms"));
      assert.ok(!details.textContent?.includes(exitLabel));
      send({ kind: "turn.delta", part: "text", delta: "Command finished." });
      check(null);
    }
    const failedRead = { kind: "turn.tool", callID: "failed", name: "builtin_file_slice", argsText: '{"path":"missing.go"}' };
    send({ ...failedRead, phase: "error", ok: false, content: "permission denied" });
    check(null);
    send({ kind: "turn.tool", callID: "host-failed", name: "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call",
      argsText: JSON.stringify({ tool: failedRead.name, arguments: JSON.parse(failedRead.argsText) }), phase: "ok", ok: true });
    check(null);
    send({ kind: "turn.delta", part: "text", delta: "Done" });
    check(null);
    send({ kind: "turn.completed", seq: 2 });
    check(null);
    for (const error of [undefined, { message: "Failed" }, { code: "compact_not_reduced", message: "No gain" }]) {
      const run = { sessionID, clientMessageID: "compact", startedAt: "", error };
      const root = JSDOM.fragment(renderToStaticMarkup(createElement(TestProviders, { client }, createElement(CompactRunMarker, { run, token: "" }))));
      assert.equal(root.querySelectorAll("[data-transcript-activity-label]").length, error ? 0 : 1);
    }
  } finally {
    client.clear();
    useOverlayStore.getState().clearSession(sessionID);
  }
});

test("tool activity is shared by all tool families, including unknown plugin tools and MCP forwarding", () => {
  for (const name of ["builtin_file_read", "builtin_file_slice", "builtin_file_list", "builtin_file_search", "builtin_command_run",
    "builtin_web_search", "builtin_browser_observe", "builtin_computer_observe", "builtin_media_read", "builtin_graphql_request",
    "builtin_request_user_input", "builtin_session_create", "builtin_widget_create", "builtin_content_read",
    "antigravity.run_command", "antigravity.read_file", "antigravity.mcp_pudding_host_demo_pudding_tools",
    "antigravity.mcp_pudding_host_demo_pudding_call", "custom_plugin.unlisted_tool"]) {
    for (const open of [false, true]) {
      const parts = partsFromOverlay({ sessionID: "tools", turnID: "tools-turn", status: "streaming", text: "", parts: [
        { type: "thought", text: "Earlier thinking" },
        { type: "tool", callID: "activity-tool", name, phase: "running", argsText: "{}" },
      ] }, "", "executing_tool");
      const root = render(parts, open);
      assert.equal(root.querySelectorAll("[data-transcript-activity-label]").length, 1, `${name}, open=${open}`);
      assert.equal(root.querySelectorAll('[data-slot="spinner"]').length, 1, "the visible spinner and sweep agree");
      const stopped = render(parts.map((part: any) => ({ ...part, active: false })), open);
      assert.equal(stopped.querySelectorAll("[data-transcript-activity-label]").length, 0, "historical tools never animate");
    }
  }
});

test("a late ACP failure updates its original tool row before the answer", () => {
  const parts = partsFromMessages([
    { id: "start", turnID: "turn", role: "assistant", parts: [{ type: "tool_use", id: "acp:slow", name: "antigravity.run_command", args: { command: "search" } }] },
    { id: "answer", turnID: "turn", role: "assistant", parts: [{ type: "text", text: "The answer" }] },
    { id: "finish", turnID: "turn", role: "tool", parts: [{ type: "tool_result", id: "acp:slow", name: "antigravity.run_command", ok: false, content: "terminated" }] },
  ]);
  assert.deepEqual(parts.map((part: any) => part.type), ["tool_use", "text"]);
  assert.equal(parts[0].resultOk, false);
  assert.equal(parts[0].resultContent, "terminated");
  assert.deepEqual(parts[0].args, { command: "search" });
  assert.equal(parts[1].text, "The answer");
});

for (const live of [false, true]) {
  test(`${live ? "live" : "canonical"} hosted MCP details preserve calls without duplicating the business summary`, () => {
    const host = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_";
    const calls = [
      { id: "acp:catalog", name: host + "discover_tools", ok: true, args: {} },
      { id: "acp:wrapper", name: host + "run_tool", ok: true, args: { tool: "builtin_file_read", arguments: { path: "a.ts" } } },
      { id: "file-read", name: "builtin_file_read", ok: true, args: { path: "a.ts" } },
      { id: "acp:failed", name: host + "run_tool", ok: false, args: { tool: "builtin_file_read", arguments: { path: "b.ts" } } },
      { id: "file-read-2", name: "builtin_file_read", ok: true, args: { path: "b.ts" } },
      { id: "acp:native", name: "antigravity.run_command", ok: true, args: {} },
    ];
    const parts = live ? partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "", parts: calls.map(call => ({
      type: "tool", callID: call.id, name: call.name, phase: call.ok ? "ok" : "error", resultOk: call.ok,
      argsText: JSON.stringify(call.args), resultContent: call.ok ? "{}" : "MCP transport failed",
    })) }, "") : partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: calls.flatMap(call => [
      { type: "tool_use", id: call.id, name: call.name, args: call.args },
      { type: "tool_result", id: call.id, name: call.name, ok: call.ok, content: call.ok ? "{}" : "MCP transport failed" },
    ]) }]);
    const before = structuredClone(parts);
    const t = (key: string) => translate(key, "en");
    const compact = render(parts).querySelector("summary")!;
    assert.ok(compact.textContent?.includes(t("transcript.toolFileRead")));
    assert.ok(compact.textContent?.includes(t("transcript.processHasErrors")));
    assert.ok(!compact.textContent?.includes(t("transcript.toolPuddingCatalog")));
    assert.ok(!compact.textContent?.includes("e40da5cc3d9d00dc"));
    for (const showRawInfo of [false, true]) {
      const opened = render(parts, true, showRawInfo);
      assert.ok(opened.textContent?.includes(t("transcript.toolPuddingCatalog")), "catalog reads remain regular tool actions");
      assert.ok(opened.textContent?.includes(t("transcript.toolCommandRun")), "native tools remain in the activity");
      assert.ok(opened.textContent?.includes(t("transcript.processHasErrors")), "transport failure remains in the activity summary");
      assert.ok(!opened.textContent?.includes(t("transcript.toolPuddingCall")), "neither successful nor failed forwarding duplicates the inline tool list");
      assert.equal(opened.querySelector("summary")?.querySelectorAll("button").length, 0, "no MCP badge on the activity group");
      const mcp = detailButtons(opened, "transcript.mcpCallRecord");
      const raw = detailButtons(opened, "transcript.codeRawData");
      assert.equal(mcp.length, showRawInfo ? 1 : 0, "only the catalog has an MCP-only record");
      assert.equal(raw.length, showRawInfo ? 3 : 0, "both paired tools and the native tool use the raw-data action");
      for (const button of [...mcp, ...raw]) {
        assert.equal(button.getAttribute("aria-haspopup"), "dialog");
        assert.equal(button.textContent, "", "the action is an icon");
      }
      assert.ok(!opened.textContent?.includes("MCP"), "a forwarding record does not add another visible row or badge");
    }
    assert.equal(parts.find((part: { id?: string }) => part.id === "acp:failed").resultContent, "MCP transport failed");
    assert.deepEqual(parts, before, "canonical and overlay records are not removed or paired by name");
  });
}

test("puddingHostToolKind recognizes the shared host and both historical ID formats without matching external servers", () => {
  assert.equal(puddingHostToolKind("antigravity.mcp_pudding_host_discover_tools"), "tools");
  assert.equal(puddingHostToolKind("antigravity.mcp_pudding_host_run_tool"), "call");
  assert.equal(puddingHostToolKind("acp_custom.mcp_pudding_host_discover_tools"), "tools");
  assert.equal(puddingHostToolKind("acp_custom.mcp_pudding_host_run_tool"), "call");
  assert.equal(puddingHostToolKind("acp_custom.mcp__pudding_host__discover_tools"), "tools");
  assert.equal(puddingHostToolKind("acp_custom.mcp__pudding_host__run_tool"), "call");
  assert.equal(puddingHostToolKind("acp_custom.mcp__other__run_tool"), undefined);
  assert.equal(puddingHostToolKind("acp_custom.mcp__pudding_host__run_tool_extra"), undefined);
  assert.equal(puddingHostToolKind("acp_custom.mcp_third_party_run_tool"), undefined);
  assert.equal(puddingHostToolKind("plugin.mcp_pudding_host_run_tool"), undefined);
  assert.equal(puddingHostToolKind("antigravity.mcp_pudding_run_tool"), undefined);
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", { ServerName: "pudding_host", ToolName: "discover_tools" }), "tools");
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", { ServerName: "pudding_host", ToolName: "run_tool" }), "call");
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", { ServerName: "pudding", ToolName: "run_tool" }), undefined);
  assert.equal(puddingHostToolKind("antigravity.mcp_pudding_host_7k3m9p2q4r8x_discover_tools"), "tools");
  assert.equal(puddingHostToolKind("antigravity.mcp_pudding_host_7k3m9p2q4r8x_run_tool"), "call");
  assert.equal(puddingHostToolKind("antigravity.mcp_pudding_host_e40da5cc3d9d00dc_run_tool"), "call");
  assert.equal(puddingHostToolKind("antigravity.mcp_pudding_host_demo_run_tool"), undefined);
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", { ServerName: "pudding_host_7k3m9p2q4r8x", ToolName: "discover_tools" }), "tools");
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", JSON.stringify({ ServerName: "pudding_host_e40da5cc3d9d00dc", ToolName: "run_tool", Arguments: { tool: "builtin_file_list" } })), "call");
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", { ServerName: "pudding_host_demo", ToolName: "run_tool" }), undefined);
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", { ServerName: "github", ToolName: "run_tool" }), undefined);
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", { ServerName: "pudding_host_7k3m9p2q4r8x", ToolName: "other" }), undefined);
  assert.equal(puddingHostToolKind("antigravity.run_command", { ServerName: "pudding_host_7k3m9p2q4r8x", ToolName: "run_tool" }), undefined);
  assert.equal(puddingHostToolKind("antigravity.call_mcp_tool", "{bad"), undefined);
  assert.equal(puddingHostToolKind("qoder-cn.mcp_call", { toolName: "mcp__pudding__run_tool" }), undefined);
  assert.equal(puddingHostToolKind("qoder-cn.mcp_call", { toolName: "mcp__pudding_host__shell" }), undefined);
  const args = { toolName: "mcp__pudding_host__run_tool", arguments: {} };
  assert.equal(puddingHostToolKind("acp_custom.other", args, "other"), "call");
  assert.equal(puddingHostToolKind("acp_custom.other", args, "execute"), undefined);
  assert.equal(puddingHostToolKind("acp_custom.other", { ...args, server: "external" }, "other"), undefined);
  assert.equal(puddingHostToolKind("acp_custom.mcp__other__run_tool", args, "other"), undefined);
});

for (const live of [false, true]) for (const name of ["antigravity.call_mcp_tool", "qoder-cn.mcp_call", "acp_custom.mcp_call", "acp_custom.call_mcp_tool", "acp_custom.Use a tool"]) {
  test(`${live ? "live" : "canonical"} ${name} host gateways merge and format like direct host tools while keeping third-party MCP calls`, () => {
    const gateway = (id: string, tool: string, args: object) => ({
      id, name, ok: true, toolKind: name === "acp_custom.Use a tool" ? "other" : undefined,
      args: name.endsWith(".call_mcp_tool")
        ? { ServerName: "pudding_host_7k3m9p2q4r8x", ToolName: tool, Arguments: args }
        : { toolName: "mcp__pudding_host__" + tool, arguments: args },
    });
    const calls = [
      gateway("acp:catalog", "discover_tools", { query: "builtin_file_read" }),
      gateway("acp:wrapper", "run_tool", { tool: "builtin_file_read", arguments: { path: "a.ts" } }),
      { id: "file-read", name: "builtin_file_read", ok: true, toolKind: undefined, args: { path: "a.ts" } },
      { id: "acp:third-party", name: "antigravity.call_mcp_tool", ok: true, toolKind: undefined, args: { ServerName: "github", ToolName: "get_issue", Arguments: { issue: 42 } } },
    ];
    const parts = live ? partsFromOverlay({ sessionID: "lazy-mcp", turnID: "turn", status: "completed", text: "", parts: calls.map(call => ({
      type: "tool", callID: call.id, name: call.name, toolKind: call.toolKind, phase: "ok", resultOk: true, argsText: JSON.stringify(call.args), resultContent: "{}",
    })) }, "") : partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: calls.flatMap(call => [
      { type: "tool_use", id: call.id, name: call.name, toolKind: call.toolKind, args: call.args },
      { type: "tool_result", id: call.id, name: call.name, ok: true, content: "{}" },
    ]) }]);
    const paired = mergeHostToolParts(parts).find((part: any) => part.id === "file-read");
    assert.equal(paired.mcpCall?.id, "acp:wrapper");
    assert.equal(paired.mcpCall.name, name, "retain the original gateway title in raw data");
    const t = (key: string) => translate(key, "en");
    const compact = render(parts).querySelector("summary")!;
    assert.ok(compact.textContent?.includes(t("transcript.toolFileRead")));
    assert.ok(compact.textContent?.includes(t("transcript.toolPluginMCP")));
    assert.ok(!compact.textContent?.includes(t("transcript.toolPuddingCatalog")));
    assert.ok(!compact.textContent?.includes(t("transcript.toolPuddingCall")));
    const opened = render(parts, true, true);
    assert.ok(opened.textContent?.includes(t("transcript.toolPuddingCatalog")));
    assert.ok(opened.textContent?.includes(t("transcript.toolFileRead")));
    assert.ok(opened.textContent?.includes(t("transcript.toolPluginMCP")));
    assert.ok(!opened.textContent?.includes(t("transcript.toolPuddingCall")));
    assert.equal(detailButtons(opened, "transcript.mcpCallRecord").length, 1);
    assert.equal(detailButtons(opened, "transcript.codeRawData").length, 2);
  });
}

for (const live of [false, true]) for (const raw of [false, true]) {
  test(`${live ? "live" : "canonical"} catalog-only greeting renders a normal tool even with raw info ${raw}`, () => {
    const name = live ? "codex.discover_tools" : "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_tools";
    const parts = live ? partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "", parts: [
      { type: "thought", text: "Read conversation instructions" },
      { type: "tool", callID: "acp:catalog", name, phase: "ok", resultOk: true, argsText: "{}", resultContent: "{}" },
    ] }, "") : partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: [
      { type: "thought", text: "Read conversation instructions" },
      { type: "tool_use", id: "acp:catalog", name, args: {} },
      { type: "tool_result", id: "acp:catalog", name, ok: true, content: "{}" },
    ] }]);
    const t = (key: string) => translate(key, "en");
    const result = render(parts, true, raw);
    assert.ok(result.textContent?.includes(t("transcript.toolPuddingCatalog")));
    assert.equal(detailButtons(result, "transcript.mcpCallRecord").length, raw ? 1 : 0);
    assert.equal(detailButtons(result, "transcript.codeRawData").length, 0);
    assert.equal(toolIcon(name), toolIcon("builtin_skill_read"), "uses the same reading icon as built-in tools");
  });
}

for (const name of ["codex.pudding_call", "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call", "acp_custom.mcp__pudding_host__run_tool"]) {
  test(`${name} pairs exact inputs once, retaining repeated executions and calls that never reached a tool`, () => {
    const wrapper = (id: string, args: object) => ({ type: "tool_use", id, name, turnID: "turn", args: { tool: "builtin_file_search", arguments: args } });
    const execution = (id: string, args: object) => ({ type: "tool_use", id, name: "builtin_file_search", turnID: "turn", args });
    const first = { path: "src", query: "first" }, second = { path: "src", query: "second" };
    const parts = [wrapper("acp:first", first), wrapper("acp:second", second), execution("second", second),
      execution("first", { query: "first", path: "src" }), wrapper("acp:repeat", first), execution("repeat", first),
      wrapper("acp:unexecuted", first), execution("different", { path: "src", query: "different" }),
      { ...execution("other-turn", first), turnID: "other" }];
    const before = structuredClone(parts);
    const merged = mergeHostToolParts(parts);
    assert.deepEqual(merged.map((part: any) => [part.id, part.mcpCall?.id]), [
      ["first", "acp:first"], ["second", "acp:second"], ["repeat", "acp:repeat"],
      ["acp:unexecuted", "acp:unexecuted"], ["different", undefined], ["other-turn", undefined],
    ]);
    assert.equal(merged[3].name, "builtin_file_search", "a pending call already uses the target tool");
    assert.deepEqual(mergeHostToolParts(merged), merged, "a second render projection cannot reuse an already paired execution");
    assert.deepEqual(parts, before, "canonical tool records remain intact");
  });
}

test("a rejected host request keeps its own approval when the same input is retried", () => {
  const args = { path: "one.txt" };
  const wrapper = { type: "tool_use", name: "acp_custom.mcp_call", toolKind: "other", turnID: "t",
    args: { toolName: "mcp__pudding_host__run_tool", arguments: { tool: "builtin_file_read", arguments: args } } };
  const parts = [
    { ...wrapper, id: "denied", approval: { source: "user", status: "denied" }, resultOk: false },
    { ...wrapper, id: "retry", resultOk: true },
    { type: "tool_use", id: "read", name: "builtin_file_read", turnID: "t", args, resultOk: true, approval: { source: "user", status: "approved" } },
  ];
  const merged = mergeHostToolParts(parts);
  assert.deepEqual(merged.map((part: any) => [part.id, part.mcpCall?.id]), [["denied", "denied"], ["read", "retry"]]);
  assert.equal(detailButtons(render(parts, true, true), "transcript.audit.title").length, 2);
});

test("only an ACP operation kind switches hosted file reads to counted summaries", () => {
  const reads = (name: string, toolKind?: string) => ["one.txt", "two.txt"].flatMap(path => [
    { type: "tool_use", id: "host:" + path, name, toolKind, args: { tool: "builtin_file_read", arguments: { path } }, resultOk: true },
    { type: "tool_use", id: "read:" + path, name: "builtin_file_read", args: { path }, resultOk: true },
  ]);
  for (const name of ["codex.run_tool", "antigravity.mcp_pudding_host_run_tool"]) {
    assert.equal(render(reads(name)).querySelector("summary")?.textContent, translate("transcript.processFilesRead", "en"));
  }
  assert.equal(render(reads("acp_custom.mcp__pudding_host__run_tool", "other")).querySelector("summary")?.textContent,
    translate("transcript.processToolCount", { name: translate("transcript.toolFileRead", "en"), count: 2 }, "en"));
});

test("streamed MCP calls show the target immediately and keep the same row and open details during execution", async () => {
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const name = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_run_tool";
  const sessionID = "mcp-transition", turnID = "mcp-transition-turn";
  const args = { path: "internal/tool/file.go", start: 1, end: 20 };
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  const originalAnimations = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, "getAnimations");
  Object.defineProperty(dom.window.HTMLElement.prototype, "getAnimations", { configurable: true, value: () => [] });
  const t = (key: string) => translate(key, "en");
  async function send(event: object) {
    useOverlayStore.getState().applyEvent({ kind: "turn.tool", sessionID, turnID, ...event });
    const overlay = useOverlayStore.getState().assistants[turnID];
    const phase = useOverlayStore.getState().turnPhases[sessionID]?.phase;
    const parts = partsFromOverlay(overlay, "", phase);
    await act(async () => root.render(createElement(TestProviders, { client }, createElement(TurnParts, {
      parts, sessionID, token: "", disclosureRootKey: turnID, displaySettings: { showRawToolInfo: true },
    }))));
    assert.ok(!host.textContent?.includes(t("transcript.toolPuddingCall")), "the forwarding name never appears, even for a single event");
    return mergeHostToolParts(parts);
  }
  try {
    const wrapper = { callID: "acp:wrapper", name, phase: "running" };
    assert.equal((await send({ ...wrapper, argsText: "{}" })).length, 0, "wait for the target instead of showing a transport row");
    assert.equal(host.textContent, "");
    const named = await send({ ...wrapper, argsText: JSON.stringify({ tool: "builtin_file_slice" }) });
    assert.equal(named[0].name, "builtin_file_slice", "the target name is enough to display the tool while arguments arrive");
    assert.ok(host.textContent?.includes(t("transcript.toolFileRead")));
    const pending = await send({ ...wrapper, argsText: JSON.stringify({ tool: "builtin_file_slice", arguments: args }) });
    assert.equal(pending.length, 1);
    assert.equal(pending[0].key, named[0].key);
    assert.equal(pending[0].name, "builtin_file_slice");
    assert.equal(pending[0].phase, "streaming_args", "transport preparation is not actual tool execution");
    assert.deepEqual(pending[0].args, args);
    assert.ok(host.textContent?.includes(t("transcript.toolFileRead")));
    const [button] = detailButtons(host, "transcript.mcpCallRecord");
    assert.ok(button);
    await act(async () => button.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    assert.ok(dialog);
    const pendingRecord = JSON.parse(dialog.querySelector("code")!.textContent!);
    assert.equal(pendingRecord.tool, name);
    assert.deepEqual(pendingRecord.input.arguments, args);
    assert.equal(pendingRecord.output, null);
    assert.equal(dialog.querySelector('[role="tablist"]'), null, "no internal execution record exists yet");
    const execution = { callID: "execution", name: "builtin_file_slice", argsText: JSON.stringify(args) };
    const started = await send({ ...execution, phase: "running" });
    assert.equal(started.length, 1);
    assert.equal(started[0].id, "execution", "real call identity is retained for tool actions");
    assert.equal(started[0].key, pending[0].key, "display identity does not change on handoff");
    assert.equal(document.querySelector('[role="dialog"]'), dialog, "the open dialog survives the internal event");
    assert.equal(detailButtons(host, "transcript.codeRawData")[0], button, "the same button now opens the tool's raw data");
    assert.equal(dialog.querySelector('[role="tab"][aria-selected="true"]')?.textContent, t("transcript.mcpCallRecord"),
      "an open MCP record stays selected as the internal execution arrives");
    const result = { path: args.path, content: "FILE_CONTENT" };
    await send({ ...execution, phase: "ok", ok: true, content: JSON.stringify(result) });
    await send({ ...wrapper, phase: "error", ok: false, content: "MCP delivery failed" });
    assert.equal(host.querySelector("[data-transcript-activity-label]"), null, "a failed MCP delivery stops the tool-row spinner");
    const record = JSON.parse(dialog.querySelector("code")!.textContent!);
    assert.equal(record.tool, name);
    assert.deepEqual(record.input.arguments, args);
    assert.equal(record.output, "MCP delivery failed");
    const raw = await selectRawTab(dialog, "transcript.internalToolJSON");
    assert.equal(raw.tool, "builtin_file_slice");
    assert.deepEqual(raw.input, args);
    assert.deepEqual(raw.output, result, "transport updates cannot overwrite the actual result");
    assert.equal("mcp" in raw, false, "each tab contains only its own record");
    assert.equal(detailButtons(host, "transcript.codeRawData").length, 1);
    assert.equal(detailButtons(host, "transcript.mcpCallRecord").length, 0);
  } finally {
    await act(async () => root.unmount()); client.clear(); host.remove();
    useOverlayStore.getState().clearSession(sessionID);
    if (originalAnimations) Object.defineProperty(dom.window.HTMLElement.prototype, "getAnimations", originalAnimations);
    else Reflect.deleteProperty(dom.window.HTMLElement.prototype, "getAnimations");
  }
});

test("tool approval details preserve the review and user override in live and saved turns with raw data off", async () => {
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const { contentPart } = await server.ssrLoadModule("@/contracts/api");
  const { turnToolEvent } = await server.ssrLoadModule("@/contracts/events");
  const { formatModelLabel } = await server.ssrLoadModule("/src/lib/model.ts");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  const sessionID = "audit", turnID = "audit-turn", id = "audit-call", name = "builtin_command_run";
  const args = { command: "go test ./..." };
  const review = { model: "reviewer", decision: "deny", reason: "The command exceeds the requested scope.", durationMs: 341, inputTokens: 252, outputTokens: 2, cost: 0.023 };
  const approval = { source: "user", status: "approved", review };
  const t = (key: string) => translate("transcript.audit." + key, "en");
  const saved = (audit?: object) => partsFromMessages([{ id: "assistant", turnID, role: "assistant", parts: [
    { type: "tool_use", id, name, args },
    contentPart.parse({ type: "tool_result", id, name, ok: true, content: "{}", approval: audit }),
  ] }]);
  const show = async (parts: object[]) => {
    await act(async () => root.render(createElement(TestProviders, { client }, createElement(TurnParts, {
      parts, sessionID, token: "", disclosureRootKey: turnID, displaySettings: { showRawToolInfo: false },
    }))));
    assert.equal(detailButtons(host, "transcript.codeRawData").length, 0);
    return detailButtons(host, "transcript.audit.title");
  };
  const checkDetails = async (badge: HTMLButtonElement, expected: string[], reason?: string) => {
    await act(async () => badge.click());
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.querySelector(`[title="${review.model}"]`)?.textContent, formatModelLabel(review.model));
    for (const value of expected) {
      assert.ok(dialog.textContent?.includes(value), "missing approval detail " + value);
    }
    assert.equal(dialog.textContent?.includes(t("reason")), Boolean(reason));
    if (reason) assert.ok(dialog.textContent?.includes(reason));
    await act(async () => badge.click());
  };
  try {
    assert.equal((await show(saved())).length, 0);
    const event = { kind: "turn.tool", callID: id, name, sessionID, turnID };
    useOverlayStore.getState().applyEvent({ ...event, phase: "running", argsText: JSON.stringify(args) });
    const prompt = { sessionID, turnID, callID: id, approvalID: "manual", approvalKind: "tool_call" };
    const live = () => partsFromOverlay(useOverlayStore.getState().assistants[turnID], "");
    useOverlayStore.getState().applyEvent({ ...prompt, kind: "approval.requested", payload: { modelReview: review } });
    const [pending] = await show(live());
    assert.ok(pending.getAttribute("aria-description")?.includes(t("pending")));
    await checkDetails(pending, [t("pending"), t("deny")], review.reason);
    useOverlayStore.getState().applyEvent({ ...prompt, kind: "approval.resolved", status: "approved" });
    const [overridden] = await show(live());
    assert.ok(overridden.getAttribute("aria-description")?.includes(t("deny")));
    assert.ok(overridden.getAttribute("aria-description")?.includes(t("approved")));
    useOverlayStore.getState().applyEvent(turnToolEvent.parse({ ...event, phase: "ok", ok: true, content: "{}", approval }));
    for (const parts of [live(), saved(approval)]) {
      const buttons = await show(parts);
      assert.equal(buttons.length, 1);
      const [badge] = buttons;
      assert.ok(badge.getAttribute("aria-description")?.includes(t("deny")));
      await checkDetails(badge, [t("approved"), t("deny"), "341 ms", "252 / 2", "0.023"], review.reason);
    }
    const question = "Confirm access to <project>.";
    const [asked] = await show(saved({ ...approval, review: { ...review, decision: "ask", reason: question } }));
    await checkDetails(asked, [t("approved"), t("ask")], question);
    const [legacy] = await show(saved({ ...approval, review: { ...review, reason: undefined } }));
    await checkDetails(legacy, [t("deny")]);
    const [blocked] = await show(saved({ source: "model", status: "denied", review }));
    assert.ok(blocked.getAttribute("aria-description")?.includes(t("modelDenied")));
    assert.ok(!blocked.getAttribute("aria-description")?.includes(t("modelApproved")));
    await checkDetails(blocked, [t("modelDenied"), t("deny")], review.reason);
    const [allowed] = await show(saved({ source: "model", status: "approved", review: { ...review, decision: "allow" } }));
    assert.ok(allowed.getAttribute("aria-description")?.includes(t("modelApproved")));
    await checkDetails(allowed, [t("modelApproved")]);
    const { useModelDisplayNameStore } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
    const { byKey } = useModelDisplayNameStore.getState();
    try {
      await act(() => useModelDisplayNameStore.setState({ byKey: { "local_agent:custom:reviewer": "Review Agent" } }));
      await act(async () => allowed.click());
      const label = document.querySelector(`[role="dialog"] [title="${review.model}"]`);
      assert.equal(label?.textContent, "Review Agent");
      await act(() => useModelDisplayNameStore.setState({ byKey: {
        "local_agent:custom:reviewer": "Review Agent", "other:reviewer": "Other reviewer",
      } }));
      assert.equal(label?.textContent, formatModelLabel(review.model));
      await act(async () => allowed.click());
    } finally {
      await act(() => useModelDisplayNameStore.setState({ byKey }));
    }
    const [manual] = await show(saved({ source: "user", status: "approved" }));
    assert.equal(manual.getAttribute("aria-description"), t("approved"));
    const [denied] = await show(saved({ source: "user", status: "denied" }));
    assert.equal(denied.getAttribute("aria-description"), t("denied"));
    for (const [source, reason, label] of [["rule", "safe_read", "ruleApproved"], ["user", "outside_scope", "approved"]]) {
      const [badge] = await show(saved({ source, status: "approved", reason }));
      assert.ok(badge.getAttribute("aria-description")?.includes(t(label)));
      await act(async () => badge.click());
      assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes(t("policy." + reason)));
      await act(async () => badge.click());
    }
    useOverlayStore.getState().clearSession(sessionID);
    const native = { turnID: "native-turn", callID: "acp:native" };
    useOverlayStore.getState().applyEvent({ ...event, ...native, name: "acp.execute", phase: "running", argsText: JSON.stringify(args) });
    useOverlayStore.getState().applyEvent({ ...prompt, ...native, approvalID: "acp", kind: "approval.requested",
      approvalKind: "agent_permission", payload: { approvalReason: "no_reviewer" } });
    const nativeParts = partsFromOverlay(useOverlayStore.getState().assistants[native.turnID], "", "awaiting_approval");
    const [nativePending] = await show(nativeParts);
    assert.ok(nativePending);
    assert.ok(nativePending.getAttribute("aria-description")?.includes(t("policy.no_reviewer")));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    useOverlayStore.getState().clearSession(sessionID);
  }
});

test("an MCP question offers an answer action only after the real tool execution arrives", () => {
  const name = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call";
  const parts = partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: [
    { type: "tool_use", id: "acp:question", name, args: { tool: "builtin_request_user_input", arguments: {} } },
    { type: "tool_result", id: "acp:question", name, ok: true, content: "{}" },
  ] }]);
  const execution = partsFromMessages([{ id: "execution-reply", turnID: "turn", role: "assistant", parts: [
    { type: "tool_use", id: "question", name: "builtin_request_user_input", args: {} },
    { type: "tool_result", id: "question", name: "builtin_request_user_input", ok: true, content: '{"requestID":"actual-question"}' },
  ] }]);
  const client = new QueryClient();
  try {
    for (const arrived of [false, true]) {
      const output = JSDOM.fragment(renderToStaticMarkup(createElement(TestProviders, { client }, createElement(TurnParts, {
        parts: arrived ? [...parts, ...execution] : parts, sessionID: "question-session", token: "", disclosureRootKey: "question",
      }))));
      assert.equal([...output.querySelectorAll("button")].some(node => node.textContent === translate("inputFlow.answerLater", "en")), arrived);
    }
  } finally { client.clear(); }
});

test("a forwarding call cannot make an execution waiting for approval look active", () => {
  const name = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call";
  const args = { command: "build" };
  const parts = partsFromOverlay({ sessionID: "media", turnID: "turn", status: "streaming", text: "", parts: [
    { type: "tool", callID: "acp:wrapper", name, phase: "running", argsText: JSON.stringify({ tool: "builtin_command_run", arguments: args }) },
    { type: "tool", callID: "execution", name: "builtin_command_run", phase: "running", argsText: JSON.stringify(args) },
    { type: "approval", approvalID: "approval", sessionID: "media", callID: "execution", approvalKind: "command" },
  ] }, "", "awaiting_approval");
  const output = render(parts, true, true);
  assert.equal(output.querySelectorAll('[data-slot="spinner"]').length, 0, "approval is still pending; the command has not started");
  assert.equal(output.querySelectorAll("[data-transcript-activity-label]").length, 0);
});

test("cancelling the MCP transport preserves an already failed execution", () => {
  const name = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call";
  for (const failed of [true, false]) {
    const parts = partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: [
      { type: "thought", text: "Change the file" },
      { type: "tool_use", id: "acp:wrapper", name, args: { tool: "builtin_file_write", arguments: { path: "output.txt" } } },
      { type: "tool_use", id: "execution", name: "builtin_file_write", args: { path: "output.txt" } },
      { type: "tool_result", id: "execution", name: "builtin_file_write", ok: !failed, content: failed ? "write failed" : "{}" },
      { type: "tool_result", id: "acp:wrapper", name, ok: false, summaryKind: "cancelled", content: "cancelled" },
    ] }]);
    const output = render(parts, true, true);
    assert.equal(output.textContent?.includes(translate("transcript.processHasErrors", "en")), failed);
    assert.equal(output.textContent?.includes(translate("transcript.codeCancelled", "en")), !failed);
    const merged = mergeHostToolParts(parts).find((part: any) => part.id === "execution");
    assert.equal(merged.resultOk, !failed);
    assert.equal(merged.mcpCall.summaryKind, "cancelled", "raw cancellation remains available in the plug dialog");
  }
});

test("live MCP calls use the same call's committed input when the running event omitted argsText", () => {
  const name = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call";
  const messages = [{ id: "message", turnID: "turn", role: "assistant", parts: [
    { type: "tool_use", id: "execution", name: "builtin_file_slice", args: { path: "internal/tool/file.go", start: 1, end: 20 } },
    { type: "tool_use", id: "other", name: "builtin_file_slice", args: { path: "other.go" } },
  ] }];
  const overlay = { sessionID: "media", turnID: "turn", status: "streaming", text: "", parts: [
    { type: "tool", callID: "acp:wrapper", name, phase: "running", argsText: JSON.stringify({ tool: "builtin_file_slice", arguments: messages[0].parts[0].args }) },
    { type: "tool", callID: "execution", name: "builtin_file_slice", phase: "running", argsText: "" },
  ] };
  const parts = partsFromOverlay(overlay, "", "executing_tool", messages);
  const merged = mergeHostToolParts(parts);
  assert.equal(merged.length, 1, "only the actual file tool is displayed");
  assert.equal(merged[0].id, "execution");
  assert.deepEqual(merged[0].args, messages[0].parts[0].args);
  assert.equal(merged[0].phase, "running", "committed input does not replace live progress");
  assert.equal(merged[0].mcpCall.id, "acp:wrapper");
  const root = render(parts, true, true);
  assert.ok(!root.textContent?.includes(translate("transcript.toolPuddingCall", "en")));
  const button = [...root.querySelectorAll("button")].find(button => button.getAttribute("aria-haspopup") === "dialog");
  assert.equal(button?.textContent, "", "the source action is an icon, not a text badge");
});

test("each raw-data action opens its own tool JSON and can show and copy its MCP record", async (context) => {
  const name = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call";
  const parts = partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: [
    { type: "tool_use", id: "acp:one", name, args: { tool: "builtin_file_read", arguments: { path: "one.txt" } } },
    { type: "tool_use", id: "one", name: "builtin_file_read", args: { path: "one.txt" } },
    { type: "tool_result", id: "one", name: "builtin_file_read", ok: true, content: JSON.stringify({ content: "FIRST_FILE" }) },
    { type: "tool_result", id: "acp:one", name, ok: true, content: JSON.stringify({ toolCallId: "one-transport", status: "completed" }) },
    { type: "tool_use", id: "acp:two", name, args: { tool: "builtin_file_read", arguments: { path: "two.txt" } } },
    { type: "tool_use", id: "two", name: "builtin_file_read", args: { path: "two.txt" } },
    { type: "tool_result", id: "two", name: "builtin_file_read", ok: true, content: JSON.stringify({ content: "SECOND_FILE" }) },
    { type: "tool_result", id: "acp:two", name, ok: false, content: "transport failed after execution" },
    { type: "tool_use", id: "direct", name: "builtin_file_read", args: { path: "direct.txt" } },
    { type: "tool_result", id: "direct", name: "builtin_file_read", ok: true, content: JSON.stringify({ content: "DIRECT_FILE" }) },
  ] }]);
  const copied: string[] = [];
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  context.after(() => {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  async function copyCurrent(dialog: Element) {
    const copy = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(button => button.getAttribute("aria-label") === translate("common.copy", "en"));
    assert.ok(copy);
    await act(async () => copy.click());
    return JSON.parse(copied.at(-1)!);
  }
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  const t = (key: string) => translate(key, "en");
  try {
    await act(async () => root.render(createElement(TestProviders, { client }, createElement(TurnParts, {
      parts, token: "", disclosureRootKey: "popup", displaySettings: { showRawToolInfo: true },
      disclosure: { hasState: () => true, isOpen: (key: string) => key.includes("process-compact:"), setOpen() {} },
    }))));
    const buttons = detailButtons(host, "transcript.codeRawData");
    assert.equal(buttons.length, 3);
    assert.equal(detailButtons(host, "transcript.mcpCallRecord").length, 0);
    assert.equal(host.querySelector("summary")?.contains(buttons[0]), false, "the action belongs to a child tool");
    const [first, second, direct] = buttons;
    for (const [index, button] of [first, second].entries()) {
      await act(async () => button.click());
      const dialog = document.querySelector('[role="dialog"]')!;
      assert.ok(dialog);
      assert.equal(dialog.querySelector('[role="tab"][aria-selected="true"]')?.textContent, t("transcript.internalToolJSON"));
      const raw = JSON.parse(dialog.querySelector("code")!.textContent!);
      assert.equal(raw.tool, "builtin_file_read");
      assert.deepEqual(raw.input, { path: index === 0 ? "one.txt" : "two.txt" });
      assert.equal(raw.output.content, index === 0 ? "FIRST_FILE" : "SECOND_FILE");
      assert.equal("mcp" in raw, false);
      assert.deepEqual(await copyCurrent(dialog), raw);
      const record = await selectRawTab(dialog, "transcript.mcpCallRecord");
      assert.equal(record.tool, name);
      assert.equal(record.input.tool, "builtin_file_read");
      assert.deepEqual(record.input.arguments, raw.input);
      assert.deepEqual(record.output, index === 0 ? { toolCallId: "one-transport", status: "completed" } : "transport failed after execution");
      assert.equal(dialog.textContent!.includes(index === 0 ? "FIRST_FILE" : "SECOND_FILE"), false, "large internal results do not bury the MCP record");
      assert.deepEqual(await copyCurrent(dialog), record);
      await act(async () => dialog.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!.click());
      assert.equal(document.querySelector('[role="dialog"]'), null);
      await act(async () => button.click());
      const reopened = document.querySelector('[role="dialog"]')!;
      assert.deepEqual(JSON.parse(reopened.querySelector("code")!.textContent!), raw, "reopening defaults to the executed tool");
      await act(async () => reopened.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!.click());
    }
    await act(async () => direct.click());
    const directDialog = document.querySelector('[role="dialog"]')!;
    assert.equal(directDialog.querySelector('[role="tablist"]'), null, "ordinary tools keep their existing JSON view");
    assert.deepEqual(JSON.parse(directDialog.querySelector("code")!.textContent!), { tool: "builtin_file_read", input: { path: "direct.txt" }, output: { content: "DIRECT_FILE" } });
  } finally {
    await act(async () => root.unmount()); client.clear(); host.remove();
  }
});

test("host calls that end before execution retain their status and MCP details without the forwarding name", () => {
  const name = "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_call";
  const t = (key: string) => translate(key, "en");
  for (const knownTarget of [false, true]) for (const status of ["ok", "error", "cancelled"]) {
    const parts = partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "", parts: [
      { type: "tool", callID: "acp:done", name, phase: status === "ok" ? "ok" : "error", resultOk: status === "ok",
        argsText: JSON.stringify(knownTarget ? { tool: "builtin_file_read", arguments: { path: "a.ts" } } : {}),
        resultContent: "RAW_MCP_RESULT", summaryKind: status === "cancelled" ? "cancelled" : undefined },
    ] }, "");
    const output = render(parts, true, true);
    assert.ok(!output.textContent?.includes(t("transcript.toolPuddingCall")));
    assert.ok(output.textContent?.includes(t(knownTarget ? "transcript.toolFileRead" : "transcript.tool")));
    assert.equal(output.textContent?.includes(t("transcript.codeCancelled")), status === "cancelled");
    if (status === "error" && !knownTarget) assert.ok(output.textContent?.includes(t("transcript.toolFailed")));
    assert.equal(detailButtons(output, "transcript.mcpCallRecord").length, 1);
    assert.equal(detailButtons(output, "transcript.codeRawData").length, 0);
    const projected = mergeHostToolParts(parts)[0];
    assert.equal(projected.resultContent, undefined, "the transport envelope is not a builtin result");
    assert.equal(projected.mcpCall.resultContent, "RAW_MCP_RESULT");
    assert.equal(projected.mcpCall.resultOk, status === "ok");
  }
});

test("running commands show their input in the row and group before the first output", () => {
  const t = (key: string) => translate("transcript." + key, "en");
  const command = "set -e\ncd Unity/OAC\n" + "echo running\n".repeat(10) + "echo complete";
  const startedAt = new Date(Date.now() - 27_000).toISOString();
  for (const [name, field, toolKind] of [
    ["codex.commandExecution", "command"],
    ["antigravity.run_command", "CommandLine"],
    ["acp_custom.shell", "cmd", "execute"],
    ["builtin_command_run", "command"],
  ]) {
    const args = { [field]: command, cwd: "/project", description: "not part of the command" };
    const overlay = { sessionID: "s", turnID: "t", status: "streaming", text: "", parts: [
      { type: "thought", text: "checking" },
      { type: "tool", callID: "cmd", name, toolKind, phase: "running", startedAt,
        argsText: JSON.stringify(args), approval: { source: "user", status: "approved" } },
    ] };
    const parts = partsFromOverlay(overlay, "", "executing_tool");
    const row = render([parts.at(-1)], true);
    for (const view of [render(parts), row]) {
      const summary = view.querySelector("summary")!.textContent!;
      assert.ok(summary.startsWith(t("toolRunningName").replace("{name}", t("toolCommandRun"))), name);
      assert.match(summary, /\d+.*set -e cd Unity\/OAC/, "show elapsed time and the command together");
      assert.ok(!summary.includes("echo complete") && !summary.includes("not part of the command"));
    }
    assert.ok(row.textContent?.includes(command), name);
    assert.ok(row.textContent?.includes(t("codeRunning")));
    assert.ok(!row.textContent?.includes(t("codeNoOutput")));
    assert.equal(detailButtons(row, "transcript.audit.title").length, 1);
  }
});

for (const live of [false, true]) {
  test(`${live ? "live" : "saved"} Codex commands show a neutral group, readable terminal output and the original exit codes`, () => {
    const name = "codex.commandExecution";
    const approval = { source: "user", status: "approved" };
    const calls = [
      { command: "pwd && git status --short && rg --files", exitCode: 128, aggregatedOutput: "/project\nfatal: not a git repository\n" },
      { command: "ls -la", exitCode: 0, aggregatedOutput: "docs/" },
      { command: "rg -n example docs", exitCode: 1, aggregatedOutput: "" },
    ].map(({ command, exitCode, aggregatedOutput }, i) => {
      const args = { command: `/bin/bash -lc "${command}"`, cwd: "/project" };
      const content = JSON.stringify({ type: "commandExecution", ...args, commandActions: [{ type: "unknown", command }],
        status: exitCode ? "failed" : "completed", exitCode, aggregatedOutput, durationMs: 2348 });
      return { id: "codex:" + i, args, command, content, ok: exitCode === 0, exitCode, aggregatedOutput };
    });
    const parts = live ? partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: "", parts: calls.map(call => ({
      type: "tool", callID: call.id, name, phase: call.ok ? "ok" : "error", resultOk: call.ok, resultContent: call.content,
      argsText: JSON.stringify(call.args), approval,
    })) }, "") : partsFromMessages([{ id: "m", turnID: "t", role: "assistant", parts: calls.flatMap(call => [
      { type: "tool_use", name, id: call.id, args: call.args },
      { type: "tool_result", name, id: call.id, content: call.content, ok: call.ok, approval },
    ]) }]);
    const before = structuredClone(parts);
    const t = (key: string) => translate("transcript." + key, "en");
    const group = translate("transcript.processToolCount", { name: t("toolCommandRun"), count: 3 }, "en");
    assert.equal(render(parts).querySelector("summary")?.textContent, group);
    const expanded = render(parts, true, false);
    assert.equal(expanded.querySelector("summary")?.textContent, group);
    assert.equal(detailButtons(expanded, "transcript.audit.title").length, 3);
    assert.equal(detailButtons(expanded, "transcript.codeRawData").length, 0);
    assert.ok(!expanded.textContent?.includes("aggregatedOutput"));
    for (const [i, call] of calls.entries()) {
      const row = render([parts[i]], true, true);
      const header = row.querySelector("summary")!;
      assert.equal(header.textContent, t("toolCommandRun") + call.command);
      assert.ok(!row.querySelector(`[role="img"][aria-label="${t("toolFailed")}"]`));
      assert.ok(row.textContent?.includes(t("codeTerminal")));
      assert.ok(row.textContent?.includes(call.args.command));
      assert.ok(row.textContent?.includes(call.aggregatedOutput || t("codeNoOutput")));
      assert.equal(row.textContent?.includes(t("codeExitCode").replace("{code}", String(call.exitCode))), call.exitCode !== 0);
      assert.equal(row.textContent?.includes(t("codeSucceeded")), call.ok);
      assert.equal(detailButtons(row, "transcript.codeRawData").length, 1);
    }
    assert.deepEqual(parts, before);
  });

  test(`${live ? "live" : "canonical"} native ACP summaries describe results instead of counting protocol fields`, () => {
    const t = (key: string) => translate(key, "en");
    for (const call of [
      { name: "codex.commandExecution", args: { command: "/usr/bin/false" }, output: { exitCode: 1 }, ok: false, label: "transcript.toolCommandRun", summary: "/usr/bin/false", code: 1 },
      { name: "codex.fileChange", args: { changes: [{ path: "src/new.ts" }] }, output: { changes: [{ path: "src/new.ts" }] }, ok: true, label: "transcript.toolFilePatch", summary: "src/new.ts" },
      { name: "antigravity.run_command", args: { CommandLine: "test-command" }, output: { exit_code: 7, output: "test failure" }, ok: true, label: "transcript.toolCommandRun", summary: "test-command", code: 7 },
      { name: "antigravity.run_command", args: { CommandLine: "test-command" }, output: { exit_code: 7, output: "test failure" }, ok: false, label: "transcript.toolCommandRun", summary: "test-command", code: 7 },
      { name: "antigravity.run_command", args: { CommandLine: "background-command" }, output: { task_id: "async-task" }, ok: true, label: "transcript.toolCommandRun", summary: t("transcript.toolAgentReturned") },
      { name: "antigravity.read_file", args: { Path: "src/example.ts" }, output: null, ok: true, label: "transcript.toolFileRead", summary: "src/example.ts" },
      { name: "antigravity.manage_task", args: { Action: "status", TaskId: "task-123" }, output: null, ok: true, label: "transcript.toolAgentTask", summary: "task-123" },
      { name: "antigravity.write_to_file", args: { TargetFile: "src/new.ts" }, output: null, ok: true, label: "transcript.toolFileWrite", summary: "src/new.ts" },
      { name: "antigravity.edit_file", args: { TargetFile: "src/new.ts" }, output: null, ok: false, label: "transcript.toolFilePatch", summary: t("transcript.toolFailed") },
      { name: "antigravity.grep_search", args: { Query: "TODO" }, output: null, ok: true, label: "transcript.toolAgentSearchContent", summary: "TODO" },
      { name: "antigravity.search_web", args: { Query: "ACP specification" }, output: null, ok: true, label: "transcript.toolWebSearch", summary: "ACP specification" },
      { name: "antigravity.browser_subagent", args: { TaskName: "Check documentation" }, output: null, ok: true, label: "transcript.toolAgentBrowser", summary: "Check documentation" },
      { name: "antigravity.invoke_subagent", args: {}, output: null, ok: true, label: "transcript.toolAgentInvoke", summary: t("transcript.toolAgentReturned") },
      { name: "antigravity.list_resources", args: { server_name: "docs" }, output: null, ok: true, label: "transcript.toolAgentResources", summary: "docs" },
      { name: "antigravity.ask_question", args: {}, output: null, ok: true, label: "transcript.toolRequestUserInput", summary: t("transcript.toolAgentReturned") },
      { name: "antigravity.run_command", args: {}, output: { exit_code: -1 }, ok: false, label: "transcript.toolCommandRun", summary: t("transcript.toolFailed") },
      { name: "antigravity.unknown_action", args: {}, output: null, ok: true, label: "transcript.toolAgentCall", summary: "unknown action" },
      { name: "qoder-cn.Search mcp_get", args: { toolName: "mcp__pudding_host__discover_tools" }, output: null, ok: true, label: "transcript.toolAgentCall", summary: "Search mcp get" },
      { name: "acp_test.pwd && ls -la", args: {}, output: null, ok: true, label: "transcript.toolAgentCall", summary: "pwd && ls -la" },
    ]) {
      const result = JSON.stringify(call.name.startsWith("codex.") ? call.output : { sessionUpdate: "tool_call_update", toolCallId: "native", status: call.ok ? "completed" : "failed",
        rawOutput: call.output, content: [{ type: "content", content: { type: "text", text: "native output" } }] });
      const parts = live ? partsFromOverlay({ sessionID: "native", turnID: "turn", status: "completed", text: "", parts: [
        { type: "tool", callID: "acp:native", name: call.name, argsText: JSON.stringify(call.args), phase: call.ok ? "ok" : "error", resultContent: result, resultOk: call.ok },
      ] }, "") : partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: [
        { type: "tool_use", id: "acp:native", name: call.name, args: call.args },
        { type: "tool_result", id: "acp:native", name: call.name, content: result, ok: call.ok },
      ] }]);
      const before = structuredClone(parts);
      const output = render(parts, true, true);
      const header = output.querySelector("summary") ?? output;
      assert.ok(header.textContent?.includes(t(call.label)), `${call.name}: localized action`);
      assert.ok(header.textContent?.includes(call.summary), `${call.name}: ${call.summary}`);
      if (call.code != null) {
        assert.ok(output.textContent?.includes(t("transcript.codeExitCode").replace("{code}", String(call.code))));
        assert.ok(!output.querySelector(`[role="img"][aria-label="${t("transcript.toolFailed")}"]`));
        if (call.code === 7) assert.ok(output.textContent?.includes("test failure"));
      }
      assert.ok(!output.textContent?.includes(t("transcript.toolReturnedItems").replace("{count}", "1")), "ACP content blocks are not retrieved data");
      assert.equal([...output.querySelectorAll("button")].filter(button => button.getAttribute("aria-label") === t("transcript.codeRawData")).length, 1, "original call remains inspectable");
      assert.deepEqual(parts, before, "formatting must not rename stored tools or change their results");
    }
  });
}

test("Codex edits use the patch file picker in live and saved transcripts and preserve the raw event", async (context) => {
  const { host, root } = createImagePreviewRoot(context);
  const client = new QueryClient();
  context.after(() => client.clear());
  const tool = "codex.fileChange";
  const input = { changes: [
    { path: "/docs/one.md", kind: { type: "update", move_path: null }, diff: "@@ -19 +19 @@\n-old heading\n+new heading\n@@ -61 +61 @@\n-old footer\n+new footer\n" },
    { path: "/docs/two.md", kind: { type: "add" }, diff: "+literal plus\nsecond line\n" },
    { path: "/docs/three.md", kind: { type: "delete" }, diff: "deleted text\n" },
    { path: "/docs/old.md", kind: { type: "update", move_path: "/docs/four.md" }, diff: "" },
  ] };
  const output = { type: "fileChange", id: "edit", ...input, status: "completed" };
  const result = JSON.stringify(output);
  const live = partsFromOverlay({ sessionID: "edit", turnID: "t", status: "completed", text: "", parts: [
    { type: "tool", callID: "edit", name: tool, argsText: JSON.stringify(input), phase: "ok", resultContent: result, resultOk: true },
  ] }, "");
  const saved = partsFromMessages([
    { role: "assistant", parts: [{ type: "tool_use", id: "edit", name: tool, args: input }] },
    { role: "tool", parts: [{ type: "tool_result", id: "edit", name: tool, ok: true, content: result, approval: { source: "user", status: "approved" } }] },
  ]);
  const t = (key: string) => translate("transcript." + key, "en");
  for (const parts of [live, saved]) {
    const header = render(parts).querySelector("summary")!;
    assert.ok(header.textContent?.includes(t("toolFilePatch")));
    assert.ok(header.textContent?.includes(t("codeFiles").replace("{count}", "4")));
    assert.ok(header.textContent?.includes("+4 −3"));
  }
  await act(async () => root.render(createElement(TestProviders, { client }, createElement(TurnParts, {
    parts: saved, token: "", disclosureRootKey: tool, displaySettings: { showRawToolInfo: true },
  }))));
  assert.equal(detailButtons(host, "transcript.audit.title").length, 1);
  assert.equal(host.querySelectorAll("mark").length, 0);
  await act(async () => host.querySelector("summary")!.click());
  const files = [...host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")];
  assert.equal(files.length, 4);
  assert.equal(files[0].getAttribute("aria-pressed"), "true");
  assert.match(host.textContent!, /old heading.*new heading.*old footer.*new footer/s);
  assert.deepEqual([...host.querySelectorAll("mark")].map(mark => mark.textContent), ["old", "new", "old", "new"]);
  assert.ok(!host.textContent?.includes("second line"));
  await act(async () => files[1].click());
  assert.equal(files[1].getAttribute("aria-pressed"), "true");
  assert.match(host.textContent!, /\+literal plus.*second line/s);
  assert.equal(host.querySelectorAll("mark").length, 0, "switching to a new file clears the previous inline highlights");
  assert.ok(!host.textContent?.includes("new heading"));
  await act(async () => files[2].click());
  assert.ok(host.textContent?.includes("deleted text"));
  assert.match(files[3].textContent!, /old\.md.*four\.md/);
  assert.ok(files[3].textContent?.includes(translate("turnFiles.renamed", "en")));
  await act(async () => files[3].click());
  assert.ok(!host.textContent?.includes("deleted text"));
  await act(async () => detailButtons(host, "transcript.codeRawData")[0].click());
  const dialog = document.querySelector('[role="dialog"]')!;
  assert.deepEqual(JSON.parse(dialog.querySelector("code")!.textContent!), { tool, input, output });
  await act(async () => dialog.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!.click());
});

test("failed, cancelled and pending Codex edits never show the proposed patch as applied", () => {
  const changes = [{ path: "one.ts", kind: { type: "add" }, diff: "unapplied change\n" }];
  const call = { type: "tool_use", id: "edit", name: "codex.fileChange", args: { changes } };
  for (const state of [
    { phase: "running" },
    { phase: "error", resultOk: false, resultContent: JSON.stringify({ status: "failed", changes }) },
    { phase: "error", resultOk: false, summaryKind: "cancelled", resultContent: "cancelled" },
  ]) {
    const row = render([{ ...call, ...state }], true);
    assert.ok(!row.textContent?.includes("unapplied change"));
    assert.ok(!row.textContent?.includes("+1"));
  }
});

test("native terminal cards keep the exact original command and result in the raw-data dialog", async (context) => {
  const { host, root } = createImagePreviewRoot(context);
  const client = new QueryClient();
  context.after(() => client.clear());
  const input = { command: "wc -l demo.txt", description: "private" };
  for (const [tool, output, text] of [
    ["codex.commandExecution", { type: "commandExecution", status: "completed", exitCode: 0, aggregatedOutput: "42 demo.txt" }, "42 demo.txt"],
    ["acp_custom.native_action", { sessionUpdate: "tool_call_update", status: "failed", rawOutput: { exit_code: 1, output: "missing" } }, "missing"],
  ] as const) {
    const parts = [{ type: "tool_use", id: tool, name: tool, toolKind: "execute", args: input, resultOk: output.status === "completed", resultContent: JSON.stringify(output) }];
    await act(async () => root.render(createElement(TestProviders, { client }, createElement(TurnParts, {
      parts, token: "", disclosureRootKey: tool, displaySettings: { showRawToolInfo: true },
    }))));
    await act(async () => host.querySelector("summary")!.click());
    assert.ok(host.textContent?.includes(text));
    assert.ok(!host.textContent?.includes("private"));
    await act(async () => detailButtons(host, "transcript.codeRawData")[0].click());
    const dialog = document.querySelector('[role="dialog"]')!;
    assert.deepEqual(JSON.parse(dialog.querySelector("code")!.textContent!), { tool, input, output });
    await act(async () => dialog.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!.click());
  }
});

test("command exits never mask execution errors, refused approvals, transport errors or other failed tools", () => {
  const normal = { type: "tool_use", id: "done", name: "builtin_command_run", args: { command: "example" },
    phase: "error", resultOk: false, resultContent: '{"reason":"non_zero_exit","exitCode":1}' };
  const t = (key: string) => translate("transcript." + key, "en");
  const failure = `[role="img"][aria-label="${t("toolFailed")}"]`;
  assert.equal(render([normal]).querySelector(failure), null);
  for (const extra of [
    { name: "codex.commandExecution", resultContent: '{"status":"failed","exitCode":null}' },
    { name: "antigravity.run_command", resultContent: '{"rawOutput":{"exit_code":-1}}' },
    { name: "acp_custom.native", toolKind: "execute", resultContent: '{"rawOutput":{"exit_code":124,"timed_out":true}}' },
    { name: "acp_custom.native", toolKind: "edit", resultContent: '{"rawOutput":{"exitCode":1}}' },
    { resultContent: '{"exitCode":1,"reason":"start_failed"}' },
    { resultContent: '{"exitCode":0,"reason":"process_cleanup_failed"}' },
    { resultContent: '{"exitCode":1,"signal":"killed"}' },
    { approval: { source: "user", status: "denied" }, resultContent: '{"ok":false,"status":"denied"}' },
    { mcpCall: { type: "tool_use", id: "transport", name: "codex.run_tool", resultOk: false, resultContent: "delivery failed" } },
  ]) {
    const group = render([normal, { ...normal, id: "error", ...extra }], true);
    assert.ok(group.querySelector("summary")?.textContent?.includes(t("processHasErrors")), JSON.stringify(extra));
    assert.equal(group.querySelectorAll(failure).length, 1);
    if (extra.approval) assert.equal(detailButtons(group, "transcript.audit.title").length, 1);
  }
});

test("ACP operation, target and result survive live updates, reconnect and history without changing tool identity", async (context) => {
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const { contentPart } = await server.ssrLoadModule("@/contracts/api");
  const { turnToolEvent } = await server.ssrLoadModule("@/contracts/events");
  const t = (key: string) => translate("transcript." + key, "en");
  const cases = [
    { kind: "read", args: { file_path: "/very/long/path/to/an/isolated/workspace/documents/notes.txt" }, label: "toolFileRead", target: "notes.txt" },
    { kind: "search", args: { pattern: "acp_marker", path: "src" }, label: "toolAgentSearch", target: "acp_marker" },
    { kind: "execute", args: { command: "wc -l demo.txt" }, label: "toolCommandRun", target: "wc -l demo.txt", output: { exit_code: 0 }, outcome: t("codeSucceeded") },
    { kind: "edit", args: { filePath: "src/page.ts" }, label: "toolFilePatch", target: "src/page.ts", output: { additions: 12, deletions: 3 }, outcome: "+12 −3" },
    { kind: "delete", args: { path: "old.md" }, label: "toolFileDelete", target: "old.md" },
    { kind: "move", args: { from: "old.md", to: "new.md" }, label: "toolFileMove", target: "old.md → new.md" },
    { kind: "fetch", args: { url: "https://user:private@example.org/docs?token=private#private" }, label: "toolWebFetch", target: "example.org/docs" },
    { kind: "think", args: {}, label: "thought", target: "" },
    { kind: "switch_mode", args: { modeId: "plan" }, label: "toolAgentSwitchMode", target: "plan" },
    { kind: "other", name: "acp_custom.mcp_call", args: { toolName: "mcp__docs__find_pages" }, label: "toolPluginMCP", target: "find_pages" },
    { kind: "future_kind", args: { command: "private" }, label: "toolAgentCall", target: "native action" },
  ];
  for (const row of cases) {
    const sessionID = "acp-session-" + row.kind, turnID = "acp-turn-" + row.kind, id = "acp:" + row.kind;
    context.after(() => useOverlayStore.getState().clearSession(sessionID));
    const name = row.name ?? "acp_custom.native_action";
    const args = { ...row.args, description: "private" };
    const event = { kind: "turn.tool", callID: id, name, sessionID, turnID };
    const send = (data: object) => useOverlayStore.getState().applyEvent(turnToolEvent.parse({ ...event, ...data }));
    const live = () => partsFromOverlay(useOverlayStore.getState().assistants[turnID], "", "executing_tool");
    const label = t(row.label);
    send({ phase: "running", toolKind: row.kind, argsText: "{}" });
    send({ phase: "running", argsText: JSON.stringify(args) });
    const running = render(live()).querySelector("summary")!.textContent!;
    assert.ok(running.includes(row.label === "toolAgentCall" ? label : t("toolRunningName").replace("{name}", label)), row.kind);
    assert.ok(running.includes(row.target) && !running.includes("private"), running);
    const content = JSON.stringify({ sessionUpdate: "tool_call_update", status: "completed", rawOutput: row.output ?? "private" });
    send({ phase: "ok", ok: true, content });
    const use = contentPart.parse({ type: "tool_use", id, name, args, toolKind: row.kind });
    const result = contentPart.parse({ type: "tool_result", id, name, content, ok: true });
    const messages = [{ id: "reply", turnID, role: "assistant", parts: [use, result] }];
    const joined = partsFromOverlay({ sessionID, turnID, status: "completed", text: "", parts: [
      { type: "tool", callID: id, name, phase: "ok", resultContent: content, resultOk: true, argsText: "" },
    ] }, "", undefined, messages);
    for (const parts of [live(), partsFromMessages(messages), joined]) {
      assert.equal(parts.length, 1);
      assert.equal(parts[0].name, name);
      const text = render(parts).querySelector("summary")!.textContent!;
      assert.ok(text.includes(label) && text.includes(row.target), row.kind + " " + text);
      const details = render(parts, true, false);
      assert.ok(!details.textContent?.includes("private"));
      if (row.kind === "execute") {
        assert.ok(details.textContent?.includes(row.outcome!));
        assert.ok(!details.textContent?.includes(t("codeExitCode").replace("{code}", "0")));
        assert.equal(detailButtons(render(parts, true, true), "transcript.codeRawData").length, 1);
      } else {
        if (row.outcome) assert.ok(text.includes(row.outcome), text);
        assert.ok(render(parts, true, true).textContent?.includes("private"));
      }
    }
  }
});

test("ACP history uses explicit update kinds only, preserves cancellation and keeps special tools intact", () => {
  const t = (key: string) => translate("transcript." + key, "en");
  const id = "acp:cmd", name = "acp_any.action";
  const args = { command: "go test ./..." };
  const legacy = (content: object) => partsFromMessages([{ id: "msg", turnID: "t", role: "assistant", parts: [
    { type: "tool_use", id, name, args }, { type: "tool_result", id, name, content: JSON.stringify(content), ok: false },
  ] }]);
  const exited = legacy({ sessionUpdate: "tool_call_update", kind: "execute", rawOutput: { exitCode: 2, stdout: "hello", stderr: "test output" } });
  const text = render(exited, true).textContent!;
  for (const value of [t("toolCommandRun"), args.command, t("codeExitCode").replace("{code}", "2"), "hello", "test output"]) assert.ok(text.includes(value));
  assert.ok(!text.includes(t("toolFailed")));
  const failed = legacy({ sessionUpdate: "tool_call_update", kind: "execute", rawOutput: { exitCode: 2, timedOut: true } });
  const failure = render(failed).textContent!;
  for (const value of [t("toolCommandRun"), args.command, t("toolFailed"), t("codeExitCode").replace("{code}", "2")]) assert.ok(failure.includes(value));
  assert.ok(render(legacy({ kind: "execute" })).textContent?.includes(t("toolAgentCall")));
  const cancelled = { type: "tool_use", name, id, args, toolKind: "execute", phase: "error", resultOk: false, summaryKind: "cancelled" };
  for (const parts of [[cancelled], [{ type: "thought", text: "test" }, cancelled]]) {
    const title = render(parts).querySelector("summary")!.textContent!;
    assert.ok(title.includes(t("toolCommandRun")) && title.includes(t("codeCancelled")), title);
    assert.ok(!title.includes(t("toolFailed")) && !title.includes(t("processHasErrors")));
  }
  const special = { type: "tool_use", name: "antigravity.manage_task", toolKind: "edit", args: { TaskId: "task-42" }, resultOk: true };
  assert.ok(render([special]).textContent?.includes(t("toolAgentTask")));
  assert.ok(!render([special, ...exited]).textContent?.includes(t("processHasErrors")));
  const grouped = render([special, ...failed]).querySelector("summary")!.textContent!;
  assert.ok(grouped.includes(t("toolCommandRun")) && grouped.includes(t("toolAgentTask")) && grouped.includes(t("processHasErrors")));
});

for (const live of [true, false]) {
  test(`${live ? "live" : "saved"} ACP groups count real operations in order and keep forwarding details`, () => {
    const args = { path: "one.txt" };
    const read = { name: "acp_custom.Read one.txt", toolKind: "read", args: { file_path: args.path } };
    const search = { name: "acp_custom.find", toolKind: "search", args: { pattern: "marker" } };
    const run = { name: "acp_custom.shell", toolKind: "execute", args: { command: "pwd" } };
    const target = { tool: "builtin_file_read", arguments: args };
    const gateway = { name: "acp_custom.mcp__pudding_host__run_tool", toolKind: "other", args: target };
    const execution = { name: target.tool, args, toolKind: undefined };
    const calls = [
      { name: "acp_custom.mcp__pudding_host__discover_tools", toolKind: "other", args: {} },
      read, search, gateway, execution, run, search,
      { name: "acp_custom.mcp_call", toolKind: "other", args: { toolName: "mcp__pudding_host__run_tool", arguments: target } },
      execution,
    ];
    const approval = { source: "user", status: "approved" };
    const parts = live ? partsFromOverlay({ sessionID: "test", turnID: "t", status: "completed", text: "", parts:
      calls.map(({ name, args, toolKind }, i) => ({
        type: "tool", callID: String(i), name, toolKind, argsText: JSON.stringify(args), phase: "ok",
        resultContent: "{}", resultOk: true, approval: i === 4 ? approval : undefined,
      })) }, "") : partsFromMessages([{ id: "m", role: "assistant", turnID: "t", parts:
      calls.flatMap(({ name, args, toolKind }, i) => [
        { type: "tool_use", id: String(i), name, toolKind, args },
        { type: "tool_result", id: String(i), name, ok: true, content: "{}", approval: i === 4 ? approval : undefined },
      ]) }]);
    const label = (key: string, count: number) => translate("transcript.processToolCount", {
      name: translate("transcript." + key, "en"), count,
    }, "en");
    const expected = [label("toolFileRead", 3), label("toolAgentSearch", 2), label("toolCommandRun", 1)].join(" · ");
    assert.equal(render(parts).querySelector("summary")?.textContent, expected);
    const native = parts.filter((tool: { toolKind?: string }) => tool.toolKind && tool.toolKind !== "other");
    assert.equal(render(native).querySelector("summary")?.textContent,
      [label("toolFileRead", 1), label("toolAgentSearch", 2), label("toolCommandRun", 1)].join(" · "));
    assert.equal(render([parts[2], parts[6]]).querySelector("summary")?.textContent, label("toolAgentSearch", 2));
    const opened = render(parts, true, true);
    assert.equal(opened.querySelector("summary")?.textContent, expected);
    assert.equal(detailButtons(opened, "transcript.codeRawData").length, 6);
    assert.equal(detailButtons(opened, "transcript.mcpCallRecord").length, 1);
    assert.equal(detailButtons(opened, "transcript.audit.title").length, 1);
    assert.deepEqual(mergeHostToolParts(parts).flatMap((tool: { id: string; mcpCall?: { id: string } }) =>
      tool.mcpCall ? [[tool.id, tool.mcpCall.id]] : []),
      [["4", "3"], ["8", "7"]]);
    const failed = { ...gateway, type: "tool_use", turnID: "t", id: "failed", resultOk: false, args: {} };
    const failure = render([...parts, failed], true, true);
    assert.equal(failure.querySelector("summary")?.textContent, expected + translate("transcript.processHasErrors", "en"));
    assert.equal(detailButtons(failure, "transcript.mcpCallRecord").length, 2);
    const cancelled = render([...parts, { ...failed, summaryKind: "cancelled" }]);
    assert.equal(cancelled.querySelector("summary")?.textContent, expected + translate("transcript.codeCancelled", "en"));
  });
}

test("generic ACP tool rows shorten the preview, preserve details and group only unadapted calls", () => {
  const t = (key: string) => translate(key, "en");
  const label = t("transcript.toolAgentCall");
  const command = "which qodercli 2>/dev/null || qodercli --version";
  const preview = command.slice(0, 37) + "...";
  const call = { type: "tool_use", id: "command", name: "qoder-cn." + command, args: { command, description: "Check version" }, resultOk: true, resultContent: '{"rawOutput":"1.2.0"}' };
  const thought = { type: "thought", text: "Inspect tools" };
  for (const tool of [call, { ...call, phase: "running", active: true, resultOk: undefined, resultContent: undefined }]) {
    const collapsed = render([tool]);
    assert.ok(collapsed.textContent?.includes(label));
    assert.ok(collapsed.textContent?.includes(preview));
    assert.ok(!collapsed.textContent?.includes(command));

    const parts = [thought, tool];
    assert.equal(render(parts).querySelector("summary")?.textContent, label);
    const expanded = render(parts, true);
    assert.equal(expanded.querySelector("summary")?.textContent, label);
    assert.ok([...expanded.querySelectorAll("summary")].some(row => row.textContent?.includes(preview)));
  }
  const opened = render([call], true, true);
  assert.ok(opened.textContent?.includes(call.name));
  assert.ok(opened.textContent?.includes("Check version"));
  assert.ok(opened.textContent?.includes("1.2.0"));
  const privateView = render([call], true, false);
  assert.ok(privateView.textContent?.includes(command));
  assert.ok(!privateView.textContent?.includes("Check version"));
  assert.ok(!privateView.textContent?.includes("1.2.0"));

  const multiple = t("transcript.processMultipleTools");
  const generic = [call, thought, { ...call, id: "lookup", name: "qoder-cn.Search mcp_get" },
    { ...call, id: "custom", name: "antigravity.custom_action" }];
  assert.equal(render(generic).querySelector("summary")?.textContent, multiple);
  const read = { ...call, id: "read", name: "antigravity.read_file", args: { Path: "src/main.go" } };
  assert.equal(render([call, read]).querySelector("summary")?.textContent, `${label} · ${t("transcript.toolFileRead")}`);
  const grouped = render([...generic, read], true);
  assert.equal(grouped.querySelector("summary")?.textContent, `${multiple} · ${t("transcript.toolFileRead")}`);
  assert.ok(grouped.textContent?.includes("Search mcp get"));
  assert.ok(grouped.textContent?.includes("src/main.go"));
  assert.ok(render([{ ...call, resultOk: false }]).textContent?.includes(t("transcript.toolFailed")));
});

test("an Antigravity plan stays in its tool group and offers Markdown preview and source in live and saved turns", async (context) => {
  const name = "antigravity.exit_plan_mode";
  const id = "acp:plan";
  const plan = "Review the project.\n\n## Changes\n\n1. Update [README.md](/work/README.md).\n\n```sh\nnpm test\n```";
  const input = { plan };
  const result = JSON.stringify({ sessionUpdate: "tool_call_update", toolCallId: "plan", name: "exit_plan_mode",
    status: "completed", content: null, rawInput: input, rawOutput: null });
  const live = partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: "", parts: [
    { type: "tool", callID: "read", name: "antigravity.read_file", phase: "ok", resultOk: true },
    { type: "tool", callID: id, name, argsText: JSON.stringify(input), phase: "running" },
    { type: "thought", text: "Considering changes" },
  ] }, "", "executing_tool");
  const savedResult = { type: "tool_result", id, name, content: result, ok: true };
  const saved = partsFromMessages([{ id: "message", turnID: "t", parts: [
    { type: "tool_use", id: "read", name: "antigravity.read_file" },
    { type: "tool_use", id, name, args: input }, savedResult, { type: "thought", text: "Considering changes" },
  ] }]);

  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  context.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const show = (parts: unknown[]) => act(async () => root.render(createElement(TestProviders, { client }, createElement(TurnParts, {
    parts, sessionID: "s", disclosureRootKey: "t", displaySettings: { showRawToolInfo: false },
  }))));
  await show(live);
  assert.equal(host.children.length, 1, "the plan does not split the surrounding tools and thought into separate rows");
  const group = host.querySelector("details");
  assert.ok(group && !group.open);
  const groupTrigger = group.querySelector("summary")!;
  await act(async () => groupTrigger.click());
  const nameLabel = translate("transcript.toolAgentExitPlanMode", "en");
  const trigger = [...group.querySelectorAll("summary")].find(node => node !== groupTrigger && node.textContent?.includes(nameLabel));
  assert.ok(trigger);
  assert.equal(trigger.tabIndex, 0);
  assert.equal(host.querySelector("h2"), null);
  await act(async () => trigger.click());
  function checkPreview() {
    assert.deepEqual([...host.querySelectorAll("h2")].map(node => node.textContent), ["Changes"]);
    assert.equal(host.querySelector("ol li a")?.textContent, "README.md");
    assert.equal(host.querySelector("pre code")?.textContent, "npm test");
  }
  function viewButton(key: string) {
    const button = [...host.querySelectorAll("button")].find(node => node.getAttribute("aria-label") === translate(key, "en"));
    assert.ok(button);
    return button;
  }
  checkPreview();
  await act(async () => viewButton("project.browserSource").click());
  await show(saved);
  assert.equal(host.children.length, 1);
  assert.equal(host.querySelector("h2"), null);
  assert.equal(host.querySelector("pre code")?.textContent, plan);
  await act(async () => viewButton("editor.preview").click());
  checkPreview();
  const resultOnly = partsFromMessages([{ id: "history", parts: [savedResult] }]);
  assert.ok(render(resultOnly).querySelector("summary")?.textContent?.includes("Review the project."));
  assert.equal(render(resultOnly, true).querySelector("h2")?.textContent, "Changes");
});

test("a native handoff shows the same single expandable plan live and on replay", () => {
  const name = "builtin_handoff_execution", id = "handoff", plan = "# Isolate execution\n\n## Verify\n\nRun tests.";
  const live = partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: "", parts: [
    { type: "tool", callID: id, name, argsText: JSON.stringify({ plan }), phase: "running" },
  ] }, "", "executing_tool");
  const saved = partsFromMessages([{ id: "p", turnID: "t", parts: [
    { type: "tool_use", id, name, args: { plan } },
    { type: "tool_result", id, name, ok: true, content: JSON.stringify({ status: "completed" }) },
  ] }]);
  const legacy = partsFromMessages([{ id: "p", turnID: "t", parts: [
    { type: "tool_use", id, name: "builtin_exit_plan_mode", args: { plan } },
    { type: "tool_result", id, name: "builtin_exit_plan_mode", ok: true, content: '{"status":"completed"}' },
  ] }]);
  for (const parts of [live, saved, legacy]) {
    assert.equal(render(parts).querySelector("h2"), null);
    const opened = render(parts, true);
    assert.deepEqual([...opened.querySelectorAll("h2")].map(node => node.textContent), ["Verify"]);
    assert.ok(opened.querySelector("summary")?.textContent?.includes(translate("transcript.toolHandoffExecution", "en")));
  }
  assert.ok(render(saved).querySelector("summary")?.textContent?.includes("Isolate execution"));
});

for (const live of [false, true]) test(`${live ? "live" : "saved"} handoff distinguishes steering, stopping, decisions and real failures`, () => {
  const t = (key: string) => translate(key, "en");
  const name = "builtin_handoff_execution", args = { plan: "# Edit the file" };
  const project = (status: string, summaryKind?: string, summary?: string, withFailure = false) => {
    const calls = [
      { id: "wrapper", name: "codex.run_tool", args: { tool: name, arguments: args }, ok: true, content: "{}" },
      { id: "handoff", name, args, ok: false, summaryKind, content: JSON.stringify({ status, summary }) },
      { id: "read", name: "builtin_file_read", args: { path: "a.go" }, ok: !withFailure, content: withFailure ? "read failed" : "{}" },
    ];
    return live ? partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: "", parts: calls.map(call => ({
      type: "tool", callID: call.id, name: call.name, argsText: JSON.stringify(call.args), phase: call.ok ? "ok" : "error",
      resultOk: call.ok, resultContent: call.content, summaryKind: call.summaryKind,
    })) }, "") : partsFromMessages([{ id: "p", turnID: "t", parts: calls.flatMap(call => [
      { type: "tool_use", id: call.id, name: call.name, args: call.args },
      { type: "tool_result", id: call.id, name: call.name, ok: call.ok, content: call.content, summaryKind: call.summaryKind },
    ]) }]);
  };
  for (const [parts, key, failed] of [
    [project("blocked", "handoff_steered"), "transcript.handoffSteered", false],
    [project("blocked", undefined, "Execution paused for updated user guidance."), "transcript.handoffSteered", false],
    [project("cancelled", "cancelled"), "transcript.codeProcessStatus.stopped", false],
    [project("blocked", "handoff_decision"), "transcript.handoffDecision", false],
    [project("failed"), "transcript.handoffFailed", true],
    [project("blocked", undefined, "The user declined approval."), "transcript.handoffBlocked", true],
    [project("blocked", "handoff_unverified"), "transcript.handoffUnverified", true],
    [project("blocked", undefined, "Verification needs successful checks or post-edit reads. Executor reported: done"), "transcript.handoffUnverified", true],
    [project("blocked", "handoff_steered", undefined, true), "transcript.handoffSteered", true],
  ] as const) {
    const compact = render(parts).querySelector("summary")!;
    assert.equal(compact.textContent?.includes(t("transcript.processHasErrors")), failed, key);
    const opened = render(parts, true);
    assert.ok(opened.textContent?.includes(t(key)), key);
    const warning = [...opened.querySelectorAll('[role="img"]')].some(icon => icon.getAttribute("aria-label") === t("transcript.handoffDecision"));
    assert.equal(warning, key === "transcript.handoffDecision");
  }
});

test("submission shows one review with its summary and outstanding work, using the checked status", () => {
  const name = "builtin_submit_review", id = "review";
  const args = { status: "completed", summary: ["Checked the manifest", "Updated the tests."], verification: ["read"], remaining: ["Check on Windows"] };
  const live = partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: "", parts: [
    { type: "tool", callID: "wrapper", name: "codex.run_tool", argsText: JSON.stringify({ tool: name, arguments: args }), phase: "ok", resultOk: true },
    { type: "tool", callID: id, name, argsText: JSON.stringify(args), phase: "ok", resultOk: true, resultContent: '{"status":"completed"}' },
  ] }, "", "awaiting_followup");
  const replay = (status: string, submitted = args.status) => partsFromMessages([{ id: "p", turnID: "t", parts: [
    { type: "tool_use", id, name, args: { ...args, status: submitted, summary: args.summary.join("\n") } },
    { type: "tool_result", id, name, ok: status === "completed", content: JSON.stringify({ status }) },
  ] }]);
  for (const parts of [live, replay("completed")]) {
    const output = render(parts, true);
    assert.equal(output.querySelector('[data-slot="spinner"]'), null);
    const label = translate("transcript.toolSubmitReview", "en");
    assert.equal([...output.querySelectorAll("summary")].filter(node => node.textContent?.includes(label)).length, 1);
    assert.ok(output.querySelector("summary")?.textContent?.includes("Checked the manifest"));
    assert.ok(output.textContent?.includes("Updated the tests."));
    assert.ok(output.textContent?.includes(translate("transcript.handoffRemaining", "en")));
    assert.ok(output.textContent?.includes("Check on Windows"));
  }
  const unverified = render(replay("blocked"));
  assert.ok(unverified.querySelector("summary")?.textContent?.includes(translate("transcript.handoffUnverified", "en")));
  const blocked = render(replay("blocked", "blocked"));
  assert.ok(blocked.querySelector("summary")?.textContent?.includes(translate("transcript.handoffBlocked", "en")));
  const failed = render(replay("failed"));
  assert.ok(failed.querySelector("summary")?.textContent?.includes(translate("transcript.toolFailed", "en")));
});

test("a hosted review requesting a decision is yellow even when Codex repeats the blocked result", () => {
  const name = "builtin_submit_review", args = { status: "blocked", summary: "Choose a location" };
  const content = JSON.stringify({ status: "blocked" });
  for (const delivered of [true, false]) {
    const wrapper = delivered ? { result: { content: [{ type: "text", text: content }] } } : { error: "transport failed" };
    const parts = partsFromOverlay({ sessionID: "s", turnID: "t", status: "streaming", text: "", parts: [
      { type: "tool", callID: "wrapper", name: "codex.run_tool", argsText: JSON.stringify({ tool: name, arguments: args }),
        phase: "error", resultOk: false, resultContent: JSON.stringify(wrapper) },
      { type: "tool", callID: "review", name, argsText: JSON.stringify(args), phase: "error", resultOk: false,
        resultContent: content, summaryKind: "handoff_decision" },
      { type: "tool", callID: "read", name: "builtin_file_read", argsText: "{}", phase: "ok", resultOk: true },
    ] }, "");
    const group = render(parts).querySelector("summary")!;
    assert.equal(group.textContent?.includes(translate("transcript.processHasErrors", "en")), !delivered);
    assert.equal(group.textContent?.includes(translate("transcript.handoffDecision", "en")), delivered);
  }
});

test("a submitted plan leaves activity to the executor while its receipt is pending", async () => {
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const name = "builtin_handoff_execution", args = { plan: "# Check the project\n\nRead package.json" };
  const toolName = translate("transcript.toolHandoffExecution", "en");
  const running = translate("transcript.toolRunningName", "en");
  for (const viaHost of [false, true]) {
    const sessionID = "handoff-" + viaHost, turnID = sessionID + "-turn";
    const send = (event: object) => useOverlayStore.getState().applyEvent({ sessionID, turnID, kind: "turn.tool", ...event });
    const view = (open: boolean) => {
      const { assistants, turnPhases } = useOverlayStore.getState();
      return render(partsFromOverlay(assistants[turnID], "", turnPhases[sessionID]?.phase), open);
    };
    const plan = { callID: "handoff", name, argsText: JSON.stringify(args) };
    const wrapper = { callID: "forward", name: "codex.run_tool", argsText: JSON.stringify({ tool: name, arguments: args }) };
    const read = { callID: "read", name: "builtin_file_read", argsText: JSON.stringify({ path: "package.json" }) };
    try {
      if (viaHost) send({ ...wrapper, phase: "running" });
      else send({ ...plan, phase: "streaming_args" });
      assert.equal(view(true).querySelectorAll('[data-slot="spinner"]').length, 1);
      send({ ...plan, phase: "running" });
      if (viaHost) send({ ...wrapper, phase: "ok", ok: true });
      const submitted = view(true);
      assert.equal(submitted.querySelector('[data-slot="spinner"]'), null);
      assert.ok(submitted.querySelector("summary")?.textContent?.includes("Check the project"));
      send({ ...read, phase: "running" });
      for (const open of [false, true]) {
        const output = view(open);
        assert.equal(output.querySelectorAll('[data-slot="spinner"]').length, 1);
        assert.ok(output.querySelector("[data-transcript-activity-label]")?.textContent?.includes(translate("transcript.toolFileRead", "en")));
        assert.ok(!output.textContent?.includes(running.replace("{name}", toolName)));
        if (open) assert.ok(output.textContent?.includes("Check the project"));
      }
      send({ ...read, phase: "ok", ok: true, content: "{}" });
      for (const open of [false, true]) {
        assert.ok(view(open).querySelector("[data-transcript-activity-label]")?.textContent?.includes("package.json"));
      }
      send({ ...plan, phase: "error", ok: false, content: '{"status":"blocked"}' });
      send({ kind: "turn.completed", seq: 2 });
      const ended = view(true);
      assert.equal(ended.querySelector('[data-slot="spinner"]'), null);
      assert.ok(ended.textContent?.includes(translate("transcript.handoffBlocked", "en")));
    } finally {
      useOverlayStore.getState().clearSession(sessionID);
    }
  }
});

test("saved handoffs keep nested results and disclosure keys separate when both APIs reused a call ID", () => {
  const id = "handoff", plan = "builtin_exit_plan_mode", patch = "builtin_file_patch";
  const parts = partsFromMessages([{ id: "p", turnID: "t", parts: [
    { type: "tool_use", id, name: plan, args: { plan: "Edit the manifest" } },
    { type: "tool_use", id, name: patch, args: { path: "manifest.txt" } },
    { type: "tool_result", id, name: patch, ok: true, content: "patched" },
    { type: "tool_result", id, name: plan, ok: false, content: "verification blocked" },
  ] }]);
  assert.deepEqual(parts.map(p => p.type === "tool_use" && [p.name, p.resultName, p.resultOk, p.resultContent]), [
    [plan, plan, false, "verification blocked"],
    [patch, patch, true, "patched"],
  ]);
  assert.notEqual(parts[0].key, parts[1].key);
});

test("empty plans and other agents' tool inputs keep their normal presentation", () => {
  for (const [name, plan] of [["antigravity.exit_plan_mode", "   "], ["antigravity.exit_plan_mode", []], ["codex.exit_plan_mode", "## Unrelated"]]) {
    const output = render([{ type: "tool_use", id: "call", name, args: { plan } }], true);
    assert.equal(output.querySelector("details"), null);
  }
});

test("recent outputs omit uploads, inspection copies, stale paths and undone edits, keeping the latest review", async () => {
  const { conversationOutputs } = await server.ssrLoadModule("/src/components/conversationOutputs.ts");
  const file = (path: string, kind = "added") => ({ path, kind, rootPath: "/project", binary: /\.(pdf|xlsx)$/.test(path) });
  const attachment = (id: string) => ({ ...image(id), type: "attachment", origin: "tool" });
  const result = conversationOutputs([
    { id: "first", fileChanges: [file("old.ts"), file("dropped.pdf"), file("previous.xlsx")], messages: [] },
    { id: "last", fileChanges: [file("dropped.pdf", "deleted"), { ...file("current.xlsx", "renamed"), originalPath: "previous.xlsx" }, file("main.ts")],
      messages: [
        { role: "user", parts: [attachment("input")] },
        { role: "assistant", parts: [{ type: "tool_use", id: "inspect", name: "builtin_browser_screenshot" }] },
        { role: "tool", parts: [{ type: "tool_result", id: "inspect", attachments: [image("internal"), image("shared")] }, attachment("internal")] },
        { role: "tool", parts: [{ type: "tool_result", name: "builtin_attachment_present", attachments: [image("result")] }, attachment("result")] },
        { role: "assistant", parts: [{ type: "text", text: "[video](/project/clip.mp4) [audio](/project/mix.wav) [installer](file:///project/app.dmg) [web](https://example.org/demo.mp4)" }] },
        { role: "assistant", parts: [{ type: "text", text: "[workbook](/project/current.xlsx) [report](/project/r%201.pdf) [web](https://example.org/w.pdf) `[example](a.txt)` ![shared](/sessions/media/attachments/shared.png)" }] },
      ] },
    { id: "undone", messages: [], fileChangeState: "undone", fileChanges: [file("ignored.txt"), file("ignored.ts")] },
  ]);
  assert.deepEqual(result.map(item => item.attachment?.name || item.path || item.turnID).sort(),
    ["/project/app.dmg", "/project/clip.mp4", "/project/current.xlsx", "/project/mix.wav", "/project/r 1.pdf", "last", "result.png", "shared.png"]);
  assert.deepEqual(result.find(item => item.kind === "changes").changes.map(file => file.path), ["main.ts"]);
});

test("output paging skips web links and undone changes without loading transcript pages", async context => {
  const { loadOutputTurns, conversationOutputs } = await server.ssrLoadModule("/src/components/conversationOutputs.ts");
  const sessionID = "outputs", createdAt = "2026-12-01T05:00:00Z";
  const turn = (id: string, href = `/work/${id}.md`) => ({
    id, sessionID, clientMessageID: id, status: "completed", createdAt, updatedAt: createdAt,
    messages: [{ id, sessionID, turnID: id, role: "assistant", kind: "text", text: "", createdAt, turnIndex: 1,
      parts: [{ type: "text", text: `[file](${href})` }] }],
  });
  const pages = [
    [turn("4"), turn("web", "https://example.org/news.md"), turn("5"), { ...turn("undo"), fileChangeState: "undone" }, turn("6")],
    [turn("1"), turn("2"), turn("3")],
  ];
  const cursors: (string | null)[] = [];
  context.mock.method(globalThis, "fetch", async input => {
    const url = new URL(String(input), "http://localhost");
    assert.equal(url.pathname, "/sessions/outputs/output-turns");
    cursors.push(url.searchParams.get("before"));
    return Response.json({ turns: pages.shift(), hasMore: true });
  });
  const turns = await loadOutputTurns("token", sessionID, new AbortController().signal);
  assert.deepEqual(cursors, [null, "4"]);
  assert.deepEqual(conversationOutputs(turns).map(item => item.path), [6, 5, 4, 3, 2].map(id => `/work/${id}.md`));
});

test("only five producing turns count, before merging file versions", async () => {
  const { conversationOutputs } = await server.ssrLoadModule("/src/components/conversationOutputs.ts");
  const turns = Array.from({ length: 6 }, (_, index) => ({
    id: String(index), updatedAt: String(index),
    messages: [{ role: "assistant", parts: [{ type: "text", text: `[Report](/project/${Math.min(index, 4)}.md)` }] }],
  }));
  const recent = conversationOutputs(turns.slice(1));
  assert.deepEqual(recent.map(item => item.createdAt), ["5", "3", "2", "1"]);
  assert.deepEqual(conversationOutputs(turns), recent, "older links cannot enter the list");
  assert.deepEqual(conversationOutputs(turns, "5"), recent, "a cached live turn counts once");
  assert.deepEqual(conversationOutputs(turns, "6"), recent, "a new empty turn keeps the list");
  const plain = Array.from({ length: 12 }, (_, i) => ({ id: "plain" + i, messages: [] }));
  assert.deepEqual(conversationOutputs([...turns, ...plain]), recent);
  const attachment = { ...image("latest"), sourcePath: "/project/4.md" };
  const live = conversationOutputs(turns, "6", [{ type: "tool", attachments: [attachment] }]);
  assert.deepEqual(live.map(item => item.attachment?.id ?? item.path), [attachment.id, "/project/3.md", "/project/2.md"]);
});

test("output versions follow the same project path across links, files and delivered image copies", async () => {
  const { conversationOutputs } = await server.ssrLoadModule("/src/components/conversationOutputs.ts");
  const first = { id: "first", messages: [{ role: "assistant", parts: [
    { type: "text", text: "[chart](./charts/a%201.png) [other](/other/a%201.png) [old](old.pdf)" },
  ] }] };
  const last = { id: "last", messages: [], fileChanges: [
    { kind: "added", rootPath: "/work", path: "charts/a 1.png", binary: true },
    { kind: "deleted", rootPath: "/work", path: "old.pdf", binary: true },
  ] };
  const saved = conversationOutputs([first, last], undefined, [], "/work");
  assert.deepEqual(saved.map(item => item.path), ["/work/charts/a 1.png", "/other/a 1.png"]);
  const copy = (id: string) => ({ ...image(id), sourcePath: "/work/charts/a 1.png" });
  const delivered = { id: "image", messages: [{ role: "assistant", parts: [
    { ...copy("old"), type: "attachment" },
    { type: "tool_result", name: "builtin_attachment_present", ok: true, attachments: [copy("new")] },
  ] }] };
  const outputs = conversationOutputs([first, last, delivered], "next", [
    { type: "tool", phase: "error", attachments: [copy("failed")] },
  ], "/work");
  assert.deepEqual(outputs.map(item => item.attachment?.id ?? item.path), ["new", "/other/a 1.png"]);
});

test("only successful Studio writes across recent turns count as outputs, including live commits", async () => {
  const { conversationOutputs } = await server.ssrLoadModule("/src/components/conversationOutputs.ts");
  const widget = { widget: { id: "widget" }, revisionHash: "v1" };
  const result = (name: string, data: object, ok = true) => ({ type: "tool_result", name, ok, content: JSON.stringify(data) });
  const turn = (id: string, ...parts: object[]) => ({ id, messages: [{ role: "tool", parts }] });
  const first = turn("first", result("widget_commit", widget));
  const last = turn("last",
    result("widget_open", widget),
    result("builtin_page_edit", { itemID: "lease" }),
    result("builtin_page_create", { itemID: "failed", revisionID: "r1" }, false),
    result("builtin_page_edit", { itemID: "document", revisionID: "r2" }),
    result("builtin_sheet_create", { itemID: "sheet", revisionID: "r1" }),
    result("builtin_sheet_edit", { itemID: "sheet", revisionID: "r2" }));
  const ids = (items: { itemID: string }[]) => items.map(item => item.itemID);
  assert.deepEqual(ids(conversationOutputs([first])), ["widget"]);
  assert.deepEqual(ids(conversationOutputs([first, last])), ["document", "sheet", "widget"]);
  const live = { type: "tool", name: "widget_commit", resultContent: JSON.stringify(widget), phase: "ok" };
  assert.deepEqual(ids(conversationOutputs([first, last], "next", [{ ...live, phase: "running" }])), ["document", "sheet", "widget"]);
  assert.deepEqual(ids(conversationOutputs([first, last], "next", [live])), ["widget", "document", "sheet"]);
});

test("activity card uses cached outputs, leaves plans in the transcript and opens the selected image, file and review", async context => {
  const { ConversationActivityCard } = await server.ssrLoadModule("/src/components/ConversationActivityCard.tsx");
  const { useConversationOutputs } = await server.ssrLoadModule("/src/components/conversationOutputs.ts");
  const { useSessionWorkspaceArtifacts } = await server.ssrLoadModule("/src/hooks/useSessionWorkspaceArtifacts.ts");
  const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const { useProjectFileReveal, consumeProjectFileReveal } = await server.ssrLoadModule("/src/state/projectRevealStore.ts");
  const { host, root } = createImagePreviewRoot(context);
  const sessionID = "rail-media";
  const client = new QueryClient();
  const change = { id: "source", sessionID, turnID: "saved", path: "main.ts", rootPath: "/project", kind: "modified", additions: 42, deletions: 7 };
  const attachment = { type: "attachment", name: "photo.png", id: "image", mime: "image/png", url: "/sessions/rail-media/attachments/image" };
  const saved = { id: "saved", sessionID, status: "completed", updatedAt: "2026-10-01T10:00:00Z",
    messages: [
      { role: "assistant", parts: [attachment, { type: "text", text: "[Slides](/project/demo.pptx) [Report](./report.pdf)" }] },
      { role: "tool", parts: [{ type: "tool_result", name: "builtin_page_create", ok: true, content: JSON.stringify({ itemID: "doc-item", revisionID: "r1" }) }] },
    ],
    fileChanges: [change, { ...change, id: "report", path: "report.pdf", binary: true }] };
  client.setQueryData(queryKeys.outputTurns(sessionID), [saved]);
  client.setQueryData(queryKeys.projectBrowserRoots(sessionID), { roots: [
    { id: "root", path: "/project", name: "project" },
    { id: "temp", path: "/scratch", name: "temp", temporary: true },
  ] });
  const mount = { sessionID, createdBySessionID: sessionID, visible: true, createdAt: "2026-11-01T10:00:00Z", updatedAt: "2026-09-01T10:00:00Z" };
  client.setQueryData(queryKeys.studioMounts(sessionID), { items: [
    { ...mount, id: "doc", itemID: "doc-item", kind: "page", title: "notes", sourceSessionID: sessionID },
    { ...mount, id: "mail", itemID: "mail", kind: "widget", title: "Mail board", sourceSessionID: "other" },
    { ...mount, id: "clock", itemID: "clock", kind: "widget", title: "Clock" },
    { ...mount, id: "old", itemID: "old", kind: "widget", title: "Reopened", sourceSessionID: sessionID },
  ] });
  client.setQueryData(queryKeys.browserTabs(sessionID), { tabs: [
    { id: "tab", sessionID, title: "Docs", url: "https://example.org/", createdAt: mount.createdAt },
  ] });
  const revealedPaths: string[] = [];
  mockImageDesktop(context, { revealPath: async (path: string) => { revealedPaths.push(path); return true; } });
  const fetch = context.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/sessions/rail-media/project/tree") {
      return Response.json({ projectID: "project", roots: [{ id: "root", path: "/project", name: "project" }] });
    }
    assert.equal(url.pathname, "/sessions/rail-media/project/entry");
    assert.equal(url.searchParams.get("path"), "demo.pptx");
    return Response.json({ rootID: "root", path: "demo.pptx", type: "file" });
  });
  let preview: { id: string; url: string }, reveal: { serial: number; absolutePath: string; sessionID: string };
  let review: { turnID: string; fileChanges: unknown[] };
  function View() {
    const outputs = useConversationOutputs("token", sessionID, true);
    reveal = useProjectFileReveal(sessionID);
    review = useFilePreviews(sessionID)[0];
    return createElement(ConversationActivityCard, {
      outputs, sessionID, token: "token", preview: true, onPreviewImage: (item: typeof preview) => { preview = item; },
      artifacts: useSessionWorkspaceArtifacts(sessionID, "token"),
    });
  }
  context.after(() => {
    if (reveal) consumeProjectFileReveal(sessionID, reveal.serial);
    useOverlayStore.getState().clearSession(sessionID);
    clearFilePreviews();
    discardWorkspaceSession(sessionID);
    client.clear();
  });
  await act(async () => root.render(createElement(TestProviders, { client }, createElement(AppTooltipProvider, null, createElement(View)))));
  const click = async (text: string) => {
    const target = [...host.querySelectorAll("button")].find(button => button.textContent.includes(text));
    assert.ok(target, text);
    await act(async () => target.click());
  };
  const page = buttonWithLabel(host, translate("workspace.openArtifact", "en") + ": Docs");
  assert.equal(page.closest("[hidden]"), null, "pages start expanded even alongside other outputs");
  await click(translate("workspace.activity.pages", "en"));
  assert.ok(page.closest("[hidden]"));
  await click(translate("workspace.activity.pages", "en"));
  assert.equal(page.closest("[hidden]"), null);
  assert.ok(!host.textContent.includes("notes"), "reopening an older output does not promote it ahead of newer work");
  await click(translate("session.showMore", "en").replace("{count}", "2"));
  assert.ok(host.textContent.includes("notes"));
  assert.equal(host.textContent.split("report.pdf").length - 1, 1, "relative link and binary change share one row");
  await act(async () => {
    client.setQueryData(queryKeys.turns(sessionID), { pages: [{ turns: [saved] }, { turns: [
      { ...saved, id: "old", messages: [{ role: "assistant", parts: [{ type: "text", text: "[Old](/project/old.md)" }] }] },
    ] }] });
  });
  assert.ok(!host.textContent.includes("old.md"), "scrolling history does not add outputs");
  const header = [...host.querySelectorAll("button[aria-expanded]")].find(button =>
    button.textContent.includes(translate("workspace.activity.recent", "en"))) as HTMLButtonElement;
  const row = (title: string) => buttonWithLabel(host, translate("workspace.openArtifact", "en") + ": " + title);
  await act(async () => header.click());
  assert.equal(header.getAttribute("aria-expanded"), "false");
  assert.ok(row("notes").closest("[hidden]"));
  assert.equal(row("Mail board").closest("[hidden]"), null);
  assert.equal(row("Clock").closest("[hidden]"), null);
  assert.equal(row("Reopened").closest("[hidden]"), null);
  await click(translate("workspace.activity.widgets", "en"));
  assert.ok(row("Mail board").closest("[hidden]"));
  assert.ok(row("Clock").closest("[hidden]"));
  assert.ok(row("Reopened").closest("[hidden]"), "opening an old widget from this session belongs with opened widgets");
  await act(async () => header.click());
  await act(async () => useOverlayStore.getState().applyEvent({
    kind: "turn.tool", sessionID, turnID: "live", callID: "plan", name: "builtin_plan_update", phase: "ok", ok: true,
    content: JSON.stringify({ plan: [{ step: "Inspect", status: "completed" }, { step: "Build", status: "in_progress" }] }),
  }));
  const overlay = useOverlayStore.getState().assistants.live;
  const plan = extractTurnPlan({ assistant: { kind: "live", overlay } });
  assert.equal(plan.currentStep.step, "Build");
  assert.equal(plan.completedCount, 1);
  assert.ok(!host.textContent.includes(plan.currentStep.step));
  assert.equal(host.querySelector('[role="progressbar"]'), null);
  await act(async () => useOverlayStore.getState().clearSession(sessionID));
  assert.equal(host.querySelector('[role="progressbar"]'), null);
  assert.equal(fetch.mock.callCount(), 0, "reading the activity card must not refetch history or open local files");
  const slides = host.querySelector('[role="link"]');
  assert.ok(slides);
  await act(async () => {
    slides.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  assert.deepEqual(revealedPaths, ["/project/demo.pptx"]);
  await click("photo.png");
  assert.equal(preview.id, attachment.id);
  assert.equal(new URL(preview.url).pathname, attachment.url);
  await click("report.pdf");
  assert.equal(reveal.absolutePath, "/project/report.pdf");
  assert.equal(reveal.sessionID, sessionID);
  const reviewLabel = translate("transcript.turnFilesReview", "en") + " · " + translate("transcript.turnFilesSummaryOne", "en").replace("{count}", "1");
  const reviewButton = buttonWithLabel(host, reviewLabel);
  assert.match(reviewButton.textContent, /\+42\s*−7/);
  await act(async () => reviewButton.click());
  assert.equal(review.turnID, "saved");
  assert.deepEqual(review.fileChanges, [change]);
});

test("a review in the parent project loads the child turn's file change", async context => {
  const { ChildProjectNavigation } = await server.ssrLoadModule("/src/components/project/ChildProjectNavigation.tsx");
  const { TurnFileChanges } = await server.ssrLoadModule("/src/components/transcript/TurnFileChanges.tsx");
  const { TurnFileDiffSurface } = await server.ssrLoadModule("/src/components/workspace/TurnFileDiffSurface.tsx");
  const { host, root } = createImagePreviewRoot(context);
  const client = new QueryClient();
  const parent = "parent-review", sessionID = "child-review", turnID = "edit";
  const change = { id: "doc", path: "doc.md", rootPath: "/project", sessionID, turnID, kind: "added",
    additions: 1, deletions: 0, binary: false, tooLarge: false, oldSize: 0, newSize: 4, createdAt: "2026-09-01T10:00:00Z" };
  const requests: string[] = [];
  context.mock.method(globalThis, "fetch", async (input: string) => {
    requests.push(new URL(input, document.baseURI).pathname);
    return Response.json({ ...change, newContent: "test" });
  });
  context.after(() => {
    clearFilePreviews();
    for (const id of [parent, sessionID]) discardWorkspaceSession(id);
    client.clear();
  });
  function ParentPreview() {
    const [preview] = useFilePreviews(parent);
    return preview && createElement(TurnFileDiffSurface, { active: true, preview, token: "test-token" });
  }
  await act(async () => root.render(createElement(TestProviders, { client }, createElement(AppTooltipProvider, null,
    createElement(ChildProjectNavigation, { parentSessionID: parent, token: "test-token" },
      createElement(TurnFileChanges, { sessionID, turnID, changes: [change], token: "test-token" })),
    createElement(ParentPreview)))));
  await act(async () => buttonWithLabel(host, translate("transcript.turnFilesReview", "en")).click());
  assert.deepEqual(requests, ["/sessions/child-review/turns/edit/file-changes/doc"]);
  assert.equal(getWorkspaceSessionUI(sessionID).presentation, "hidden");
});

test("reopening a review from the start page keeps its tab and selected file", async context => {
  const { ConversationOutputRow } = await server.ssrLoadModule("/src/components/ConversationOutputRow.tsx");
  const { WorkspaceStartContext } = await server.ssrLoadModule("/src/hooks/useSessionWorkspacePresentation.ts");
  const { useWorkspaceBrowserSurface } = await server.ssrLoadModule("/src/components/workspace/useWorkspaceBrowserSurface.ts");
  const { openTurnFileChanges } = await server.ssrLoadModule("/src/state/filePreviewStore.ts");
  const { host, root } = createImagePreviewRoot(context);
  const client = new QueryClient();
  const sessionID = "start-review", turnID = "edit";
  const changes = ["first.ts", "second.ts"].map(path => ({ id: path, path, additions: 1, deletions: 0 }));
  context.after(() => {
    clearFilePreviews();
    discardWorkspaceSession(sessionID);
    client.clear();
  });
  setWorkspaceActiveTab(sessionID, "project");
  openTurnFileChanges(sessionID, turnID, changes, "second.ts");
  setWorkspaceActiveTab(sessionID, "library");
  let reviews: { id: string; selectedFileChangeID: string }[] = [];
  function View() {
    const { openTabFromStart } = useWorkspaceBrowserSurface({ sessionID, token: "", enabled: false });
    reviews = useFilePreviews(sessionID);
    return createElement(WorkspaceStartContext.Provider, { value: { openTab: openTabFromStart } },
      createElement(ConversationOutputRow, { sessionID, item: { kind: "changes", turnID, changes } }));
  }
  await act(async () => root.render(createElement(TestProviders, { client }, createElement(View))));
  const original = reviews[0];
  assert.equal(original.selectedFileChangeID, "second.ts");
  const label = translate("transcript.turnFilesReview", "en") + " · " + translate("transcript.turnFilesSummary", "en").replace("{count}", "2");
  await act(async () => buttonWithLabel(host, label).click());
  assert.equal(getWorkspaceSessionUI(sessionID).activeTab, "project");
  assert.deepEqual(getWorkspaceSessionUI(sessionID).tabOrder, ["project", "library"]);
  assert.deepEqual(reviews.map(review => [review.id, review.selectedFileChangeID]), [[original.id, "second.ts"]]);
  await act(async () => openTurnFileChanges(sessionID, turnID, changes, "first.ts"));
  assert.equal(reviews[0].selectedFileChangeID, "first.ts", "explicit file requests still take priority");
});

test("live plan survives a burst of tool updates and still reflects revised steps and progress", async () => {
  const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
  const sessionID = "plan-burst", turnID = "plan-burst-turn";
  const send = (event: object) => useOverlayStore.getState().applyEvent({ kind: "turn.tool", sessionID, turnID, ...event });
  const plan = (callID: string, step: string, status: string) => send({
    callID, name: "builtin_plan_update", phase: "ok", ok: true, content: JSON.stringify({ plan: [{ step, status }] }),
  });
  function LivePlan() {
    const overlay = useOverlayStore(state => state.assistants[turnID]);
    const current = extractTurnPlan({ assistant: { kind: "live", overlay } });
    return createElement(TurnPlanCard, { plan: current, visible: true });
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    plan("start", "Read files", "in_progress");
    await act(async () => root.render(createElement(LivePlan)));
    // Reproduce separate EventSource deliveries even when the transport batches.
    await act(async () => {
      for (let i = 0; i < 66; i++) {
        const read = { callID: "read-" + i, name: "builtin_file_slice" };
        flushSync(() => send({ ...read, phase: "running" }));
        flushSync(() => send({ ...read, phase: "ok", ok: true, content: "{}" }));
      }
    });
    assert.equal(host.querySelector('[data-turn-plan-step="in_progress"]')?.textContent, "Read files");
    await act(async () => plan("revise", "Run checks", "in_progress"));
    assert.equal(host.querySelector('[data-turn-plan-step="in_progress"]')?.textContent, "Run checks");
    await act(async () => plan("finish", "Run checks", "completed"));
    assert.equal(host.querySelector('[data-turn-plan-step="completed"]')?.textContent, "Run checks");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    useOverlayStore.getState().clearSession(sessionID);
  }
});

test("each plan update appears in the process log while TurnPlanCard keeps the latest progress", async () => {
  const plan = [{ step: "Inspect", status: "in_progress" }, { step: "Implement", status: "pending" }];
  const calls = [
    { id: "c1", name: "builtin_plan_update", args: { plan }, content: JSON.stringify({ ok: true, plan }) },
    { id: "c2", name: "antigravity.update_steps", args: { steps: [{ status: "done", title: "Inspect" }, { status: "in_progress", title: "Implement" }] }, content: "{}" },
  ];
  const history = partsFromMessages([{ id: "m1", turnID: "t1", role: "assistant",
    parts: calls.flatMap(({ id, name, args, content }) => [
      { type: "tool_use", id, name, args },
      { type: "tool_result", id, name, content, ok: true },
    ]),
  }]);
  const stream = partsFromOverlay({ sessionID: "s1", turnID: "t1", status: "streaming", text: "",
    parts: calls.map(({ id, name, args, content }) => ({
      type: "tool", callID: id, name, argsText: JSON.stringify(args), phase: "ok", resultOk: true, resultContent: content,
    })),
  }, "");
  const label = translate("transcript.toolAgentSteps", "en");
  for (const parts of [history, stream]) {
    assert.equal(render(parts).querySelector("summary")?.textContent, label);
    const expanded = render(parts, true, true);
    assert.equal(detailButtons(expanded, "transcript.codeRawData").length, 2);
    for (const done of [0, 1]) {
      const progress = translate("transcript.toolAgentStepsProgress", { done, total: 2 }, "en");
      assert.ok(expanded.textContent?.includes(progress));
      const row = render([parts[done]]);
      assert.ok(row.textContent?.includes(label));
      assert.ok(row.textContent?.includes(progress));
    }
  }

  // extractTurnPlan supports canonical antigravity.update_steps and keeps the latest update.
  const canonicalPlan = extractTurnPlan({
    assistant: {
      kind: "canonical",
      messages: [{
        id: "m1",
        turnID: "t1",
        role: "assistant",
        parts: [
          { type: "tool_use", id: "c1", name: "antigravity.update_steps", args: { steps: [{ status: "in_progress", title: "Step 1" }, { status: "pending", title: "Step 2" }] } },
          { type: "tool_use", id: "c2", name: "antigravity.update_steps", args: { steps: [{ status: "done", title: "Step 1" }, { status: "in_progress", title: "Step 2" }] } },
        ],
      }],
    },
  });
  assert.equal(canonicalPlan?.completedCount, 1);
  assert.equal(canonicalPlan?.totalCount, 2);
  assert.equal(canonicalPlan?.currentStep?.step, "Step 2");

  // extractTurnPlan supports live builtin_plan_update overlay parts.
  const livePlan = extractTurnPlan({
    assistant: {
      kind: "live",
      canonicalReady: false,
      overlay: {
        sessionID: "s1",
        turnID: "t2",
        status: "streaming",
        text: "",
        parts: [
          {
            type: "tool",
            callID: "c3",
            name: "builtin_plan_update",
            argsText: JSON.stringify({ plan: [{ step: "Read code", status: "completed" }, { step: "Run tests", status: "in_progress" }] }),
            phase: "ok",
            resultOk: true,
            resultContent: JSON.stringify({ ok: true, plan: [{ step: "Read code", status: "completed" }, { step: "Run tests", status: "in_progress" }] }),
          },
        ],
      },
    },
  });
  assert.equal(livePlan?.completedCount, 1);
  assert.equal(livePlan?.totalCount, 2);
  assert.equal(livePlan?.steps[0]?.status, "completed");
  assert.equal(livePlan?.steps[1]?.status, "in_progress");

  // TurnPlanCard animates in when visible and animates out before unmounting when hidden.
  const host = dom.window.document.createElement("div");
  dom.window.document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(createElement(TurnPlanCard, { plan: livePlan!, visible: true }));
    });
    assert.ok(host.querySelector("[data-turn-plan-card]"));
    assert.equal(host.querySelectorAll("[data-turn-plan-step]").length, 2);
    assert.equal(host.querySelector("button"), null);

    await act(async () => {
      root.render(createElement(TurnPlanCard, { plan: livePlan!, visible: false }));
    });
    assert.equal(host.querySelector("[data-turn-plan-card]")?.getAttribute("data-turn-plan-stage"), "exiting");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    assert.equal(host.querySelector("[data-turn-plan-card]"), null);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }

});

test("live plan updates carry activity while internal markers stay hidden", () => {
  for (const [hiddenPhase, activePhase] of [
    ["running", "executing_tool"],
    ["ok", "awaiting_followup"],
  ] as const) {
    const overlayParts = partsFromOverlay({
      sessionID: "s1",
      turnID: "t3",
      status: "streaming",
      text: "",
      parts: [
        { type: "tool", callID: "vis-1", name: "builtin_file_read", argsText: "{\"path\":\"a.ts\"}", phase: "ok", resultOk: true, resultContent: "{}" },
        { type: "tool", callID: "plan-1", name: "builtin_plan_update", argsText: "{\"plan\":[{\"step\":\"Step 1\",\"status\":\"in_progress\"}]}", phase: "ok", resultOk: true },
        { type: "tool", callID: "topic", name: "builtin_set_turn_topic", phase: hiddenPhase, resultOk: hiddenPhase === "ok" ? true : undefined },
      ],
    }, "", activePhase);
    const read = overlayParts.find((part) => part.type === "tool_use" && part.id === "vis-1");
    const update = overlayParts.find((part) => part.type === "tool_use" && part.id === "plan-1");
    assert.equal(read?.active, false);
    assert.equal(update?.active, true, `${activePhase}: the plan update is the last visible tool`);
  }

  // Hidden markers after assistant text should not re-activate an earlier tool.
  const afterTextParts = partsFromOverlay({
    sessionID: "s1",
    turnID: "t4",
    status: "streaming",
    text: "Working on it",
    parts: [
      { type: "tool", callID: "vis-1", name: "builtin_file_read", argsText: "{\"path\":\"a.ts\"}", phase: "ok", resultOk: true, resultContent: "{}" },
      { type: "text", text: "Working on it" },
      { type: "tool", callID: "tip", name: "builtin_set_next_prompt", phase: "ok", resultOk: true },
    ],
  }, "Working on it", "awaiting_followup");
  const earlierTool = afterTextParts.find((part) => part.type === "tool_use" && part.id === "vis-1");
  assert.equal(earlierTool?.type === "tool_use" && earlierTool.active, false);
});

for (const live of [false, true]) test(`${live ? "live" : "canonical"} cancelled ACP calls keep their raw result without hiding earlier errors`, () => {
  const t = (key: string) => translate(key, "en");
  const raw = JSON.stringify({ sessionUpdate: "tool_call_update", status: "failed", rawOutput: null });
  for (const content of [raw, "cancelled"]) {
    const calls = [
      { id: "acp:stopped", name: "antigravity.run_command", content, summaryKind: content === raw ? "cancelled" : undefined },
      { id: "acp:failed", name: "antigravity.read_file", content: "file does not exist", summaryKind: undefined },
    ];
    const project = (includeFailure: boolean) => {
      const selected = includeFailure ? calls : calls.slice(0, 1);
      return live ? partsFromOverlay({ sessionID: "native", turnID: "turn", status: "cancelled", text: "", parts: selected.map(call => ({
        type: "tool", callID: call.id, name: call.name, phase: "error", resultOk: false, resultContent: call.content, summaryKind: call.summaryKind,
      })) }, "") : partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: selected.flatMap(call => [
        { type: "tool_use", id: call.id, name: call.name, args: {} },
        { type: "tool_result", id: call.id, name: call.name, ok: false, content: call.content, summaryKind: call.summaryKind },
      ]) }]);
    };
    const stoppedParts = project(false);
    const stopped = render(stoppedParts, true, true);
    assert.ok(stopped.textContent?.includes(t("transcript.codeCancelled")));
    assert.equal(stopped.textContent?.includes(t("transcript.toolFailed")), false);
    assert.equal(stopped.textContent?.includes(t("transcript.processHasErrors")), false);
    assert.equal(stoppedParts[0].resultContent, content, "raw cancellation data remains inspectable");
    const mixed = render(project(true), true, true);
    assert.ok(mixed.textContent?.includes(t("transcript.codeCancelled")));
    assert.ok(mixed.textContent?.includes(t("transcript.toolFailed")));
    assert.ok(mixed.textContent?.includes(t("transcript.processHasErrors")));
  }
});

test("current and historical capability requests display their approval outcome", () => {
  for (const name of ["builtin_request_capability", "request_capability"]) {
    for (const [status, label] of Object.entries({
      approved: "transcript.approvalApproved",
      denied: "transcript.approvalDenied",
      already_available: "transcript.capabilityAlreadyAvailable",
    })) {
      const parts = partsFromMessages([{ id: "reply", turnID: "turn", role: "assistant", parts: [
        { type: "tool_use", id: "cap", name, args: { targetMode: "work" } },
        { type: "tool_result", id: "cap", name, ok: status !== "denied", content: JSON.stringify({ status }) },
      ] }]);
      const text = render(parts, true).textContent;
      assert.ok(text?.includes(translate("transcript.toolRequestCapability", "en")), name);
      assert.ok(text?.includes(translate(label, "en")), `${name}: ${status}`);
    }
  }
});

test("a failed catalog read remains visible beside a successful built-in tool", () => {
  const parts = partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "", parts: [
    { type: "tool", callID: "acp:catalog", name: "antigravity.mcp_pudding_host_e40da5cc3d9d00dc_pudding_tools", phase: "error", resultOk: false, argsText: "{}", resultContent: "catalog unavailable" },
    { type: "tool", callID: "read", name: "builtin_file_read", phase: "ok", resultOk: true, argsText: "{}", resultContent: "{}" },
  ] }, "");
  const summary = render(parts).querySelector("summary")!;
  assert.ok(summary.textContent?.includes(translate("transcript.processHasErrors", "en")));
  assert.ok(summary.textContent?.includes(translate("transcript.toolPuddingCatalog", "en")));
});

test("browser details retain requested post URLs alongside the control tree", () => {
  const observation = {
    linkFilter: "/status/", text: "1h <https://feed.example/u/status/1> 骑车",
    controlTree: [{ depth: 0, elementIndex: 1 }], elements: [{ index: 1, tag: "a", text: "1h" }],
  };
  const parts = partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "", parts: [
    { type: "tool", callID: "post", name: "builtin_browser_observe", phase: "ok", resultOk: true, resultContent: JSON.stringify({ observation }) },
  ] }, "");
  assert.ok(render(parts, true).textContent?.includes("#1 · a · 1h\n\n" + observation.text));
});

test("browser table details show the caption, headers and data in column order", () => {
  const table = { name: "Orders", headers: ["Order", "Cost"], rows: [["A", "12"], ["B", "20"]] };
  const parts = partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "", parts: [
    { type: "tool", callID: "table", name: "builtin_browser_observe", phase: "ok", resultOk: true, resultContent: JSON.stringify({ observation: { table } }) },
  ] }, "");
  assert.ok(render(parts, true).textContent?.includes("Orders\nOrder\tCost\nA\t12\nB\t20"));
});

for (const live of [false, true]) {
  test(`${live ? "live" : "canonical"} browser and computer tools disclose the returned records without a screenshot`, () => {
    const controls = [
      { index: 0, role: "AXWindow" },
      { index: 1, parentIndex: 3, role: "AXTextArea", label: "Search" },
      { index: 2, parentIndex: 0, role: "AXToolbar" },
      { index: 3, parentIndex: 0, role: "AXWebArea" },
      { index: 4, parentIndex: 2, role: "AXTextField", label: "Address" },
      { elementID: "legacy", role: "AXGroup" },
      ...Array.from({ length: 194 }, (_, offset) => ({
        index: offset + 6, role: "AXButton", label: `Button ${offset + 6}`, actions: ["press"],
      })),
    ];
    const tools = [
      { name: "builtin_browser_observe", output: { observation: {
        query: "E-2173", text: "[102] E-2173 Lin",
        controlTree: [{ depth: 0, role: "row", name: "E-2173 Lin" }, { depth: 1, elementIndex: 23 }],
        elements: [{ index: 23, tag: "button", accessibleName: "Edit", ref: "pudding-ref:second" }],
      } }, detail: "row · E-2173 Lin\n  #23 · button · Edit · pudding-ref:second\n\n[102] E-2173 Lin" },
      { name: "builtin_browser_open", output: {
        tab: { id: "post" }, textMode: "document", text: "Opening paragraph",
      }, detail: "Opening paragraph" },
      { name: "builtin_browser_wait", output: { action: { action: "wait", result: {
        matched: true, textMode: "document", text: "Results loaded",
      } } }, detail: "Results loaded" },
      { name: "builtin_browser_scroll", output: { action: { action: "scroll", result: {
        moved: true, textMode: "viewport", text: "Next post <https://feed.example/status/42>",
      } } }, detail: "Next post <https://feed.example/status/42>" },
      { name: "builtin_computer_observe", output: { observation: { elements: controls, truncated: true } }, detail: "Button 199" },
      { name: "builtin_computer_list_apps", output: { result: { apps: [{ name: "Notes", appID: "test.notes" }] } }, detail: "test.notes" },
      { name: "builtin_computer_use_app", output: { result: { windows: [{ windowID: 27, title: "Notebook" }] } }, detail: "Notebook" },
      { name: "builtin_computer_act", output: {
        result: { actions: [{ type: "set_value", elementID: "note-editor", effectVerified: true }] },
        observation: { elements: [{ index: 0, role: "AXTextArea", value: "current draft" }] },
      }, detail: `note-editor · ${translate("computer.action.verified", "en")}\n#0 · AXTextArea · current draft` },
      { name: "builtin_computer_quit_app", output: { result: { name: "Notes", closed: true } }, detail: translate("computer.preview.completed", "en") },
    ];
    const parts = live ? partsFromOverlay({ sessionID: "media", turnID: "turn", status: "completed", text: "",
      parts: tools.map(({ name, output }) => ({ type: "tool", callID: name, name, phase: "ok", resultOk: true, resultContent: JSON.stringify(output) })),
    }, "") : partsFromMessages([{ id: "reply", sessionID: "media", turnID: "turn", role: "assistant",
      parts: tools.flatMap(({ name, output }) => [
        { type: "tool_use", id: name, name, args: {} },
        { type: "tool_result", id: name, name, ok: true, content: JSON.stringify(output) },
      ]),
    }]);
    const closed = render(parts), opened = render(parts, true);
    for (const { detail } of tools) {
      assert.ok(!closed.textContent?.includes(detail));
      assert.ok([...opened.querySelectorAll("details[open] pre")].some(pre => pre.textContent?.includes(detail)), detail);
    }
    const expectedTree = [
      "#0 · AXWindow",
      "├─ #2 · AXToolbar",
      "│  └─ #4 · AXTextField · Address",
      "└─ #3 · AXWebArea",
      "   └─ #1 · AXTextArea · Search",
      "legacy · AXGroup",
    ].join("\n");
    assert.ok(opened.textContent?.includes(expectedTree));
    assert.ok(opened.textContent?.includes(translate("transcript.codeTruncated", "en")));
    assert.equal(opened.querySelectorAll("img").length, 0);
  });

  test(`${live ? "live" : "canonical"} inspection images stay in one compact run and open without duplication`, () => {
    const names = ["builtin_browser_screenshot", "builtin_desktop_screenshot", "builtin_computer_observe", "builtin_computer_act", "widget_inspect", "builtin_media_read", "builtin_attachment_read_image"];
    const parts = project(names, live);
    const closed = render(parts);
    assert.equal(closed.querySelectorAll("details").length, 1, "screenshots do not split the process group");
    assert.equal(closed.querySelectorAll("img").length, 0, "closed process images are not mounted");
    const opened = render(parts, true);
    assert.equal(opened.querySelectorAll("img").length, names.length, "each original image remains inspectable exactly once");
    assert.equal(new Set([...opened.querySelectorAll("img")].map(node => node.getAttribute("src"))).size, names.length);
  });

  test(`${live ? "live" : "canonical"} a single screenshot is folded even without neighboring tools`, () => {
    const parts = project(["builtin_browser_screenshot"], live);
    assert.equal(render(parts).querySelectorAll("img").length, 0);
    assert.equal(render(parts, true).querySelectorAll("img").length, 1);
  });

  test(`${live ? "live" : "canonical"} delivered camera and other tool images remain visible`, () => {
    for (const name of ["builtin_camera_capture", "builtin_attachment_present", "external_image_tool"]) {
      const fragment = render(project([name], live));
      const images = fragment.querySelectorAll("img");
      assert.equal(images.length, 1, `${name} remains visible without expanding tools`);
      assert.equal(images[0].closest("details"), null);
    }
  });

  test(`${live ? "live" : "canonical"} inspecting a delivered image preserves its display at the delivery`, () => {
    for (const names of [["builtin_camera_capture", "builtin_media_read"], ["builtin_media_read", "builtin_camera_capture"]]) {
      const parts = project(names, live, true);
      const delivered = parts.findIndex((part: { type: string }) => part.type === "attachment");
      const camera = parts.findIndex((part: { name?: string }) => part.name === "builtin_camera_capture");
      assert.equal(delivered, camera + 1, "image stays at the delivering tool rather than an earlier observation");
      const fragment = render(parts);
      assert.equal(fragment.querySelectorAll("img").length, 1);
      assert.equal(fragment.querySelector("img")?.closest("details"), null);
      assert.equal(render(parts, true).querySelectorAll("img").length, 2, "both the delivery and inspection are accessible");
    }
  });
}

test("an interrupted computer action discloses actual foreground changes alongside its observation", () => {
  const parts = [{ type: "tool_use", id: "act", name: "builtin_computer_act", resultOk: false, resultContent: JSON.stringify({
    outcome: "unknown", error: "interrupted", result: { actions: [], completedCount: 0, failure: {
      outcome: "unknown", pointerProgress: { eventsPosted: 2, eventsPlanned: 4, appActiveBefore: false, appActiveAfter: true },
    } }, observation: { elements: [{ index: 0, role: "AXWindow", label: "Project" }] },
  }) }];
  const opened = render(parts, true);
  assert.ok(opened.textContent?.includes(translate("computer.action.unknown", "en")));
  const details = opened.querySelector("details pre")?.textContent;
  assert.ok(details?.includes("2/4"));
  assert.ok(details?.includes(`${translate("computer.action.background", "en")} → ${translate("computer.action.foreground", "en")}`));
  assert.ok(details?.includes("#0 · AXWindow · Project"));
});

test("inspection tools only offer a disclosure for available content", () => {
  for (const name of ["builtin_computer_observe", "builtin_browser_screenshot", "builtin_media_read", "widget_inspect"]) {
    const parts = [{ type: "tool_use", id: "observe", name, resultOk: true, resultContent: '{"ok":true}' }];
    assert.equal(render(parts, true).querySelectorAll("details").length, 0, name);
  }
  const parts = [{ type: "tool_use", id: "observe", name: "builtin_computer_observe", attachments: [image("window")],
    resultOk: true, resultContent: JSON.stringify({ observationError: { code: "no_tree", message: "Window is unavailable" } }) }];
  const opened = render(parts, true);
  assert.equal(opened.querySelectorAll("img").length, 1);
  assert.ok(opened.querySelector("details pre")?.textContent?.includes("Window is unavailable"));
});

test("an assistant explicitly showing an inspection image in Markdown keeps it visible", () => {
  const parts = [...project(["builtin_browser_screenshot"], false), { type: "text", text: "![查看结果](/sessions/media/attachments/image-0.png)" }];
  const fragment = render(parts);
  assert.equal(fragment.querySelectorAll("img").length, 1);
  assert.equal(fragment.querySelector("img")?.closest("details"), null);
});

test("project media uses a temporary desktop URL, keeps remote HTTP and stops on tab changes", async context => {
  const { host, root } = createImagePreviewRoot(context);
  const client = new QueryClient();
  context.after(() => client.clear());
  const selection = { rootID: "r", path: "film.mp4" };
  const sessionID = "film";
  const src = "pudding-media://preview/film";
  const open = context.mock.fn(async () => ({ src }));
  const release = context.mock.fn(async () => {});
  mockImageDesktop(context, { openProjectMedia: open, releaseLocalMedia: release });
  const pause = context.mock.method(dom.window.HTMLMediaElement.prototype, "pause", () => {});
  const fetch = context.mock.method(globalThis, "fetch", async (input: string) => {
    assert.equal(new URL(input, document.baseURI).pathname, "/sessions/film/project/entry");
    return Response.json({ ...selection, type: "file" });
  });
  const render = (active: boolean, remote = false) => act(async () => root.render(
    createElement(TestProviders, { client },
      createElement(ClientCapabilitiesContext.Provider, { value: remote ? remoteCapabilities : desktopCapabilities },
        createElement(AppTooltipProvider, null, createElement(ProjectFileViewer, {
          sessionID, active, selection, absolutePath: "/project/film.mp4", token: "test-token", dirtyKeys: new Set(),
          openFiles: [{ sessionID, selection }], tabs: [{ ...selection, pinned: true }], previewTabs: [],
          roots: [{ id: "r", name: "project", path: "/project" }],
        }))))));
  await render(true);
  const video = host.querySelector("video")!;
  assert.equal(video.src, src);
  assert.equal(video.preload, "auto");
  assert.equal(video.autoplay, false);
  assert.deepEqual(open.mock.calls[0].arguments, [{ sessionID, ...selection }]);
  assert.equal(fetch.mock.callCount(), 0);
  await render(false);
  assert.equal(pause.mock.calls[0].this, video);
  assert.deepEqual(release.mock.calls[0].arguments, [src]);
  assert.equal(host.querySelector("video"), null);
  await render(true, true);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const remotePlayer = host.querySelector("video")!;
  assert.equal(new URL(remotePlayer.src).pathname, "/sessions/film/project/resources/r/film.mp4");
  assert.equal(remotePlayer.preload, "metadata");
  assert.equal(open.mock.callCount(), 1);
  await render(false, true);
  assert.equal(release.mock.callCount(), 1);
});

test("file start page creates by button or double click, Git start page stays separate", async context => {
  const { host, root } = createImagePreviewRoot(context);
  let created = 0;
  const render = (sidebarView: string) => act(async () => root.render(createElement(ProjectFileViewer, {
    active: true, sidebarView, sessionID: "empty", roots: [], tabs: [], openFiles: [], previewTabs: [], dirtyKeys: new Set(),
    onNewFile: () => { created++; },
  })));
  await render("files");
  const button = Array.from(host.querySelectorAll("button")).find(element => element.textContent?.includes(translate("project.browserNewFile")));
  assert.ok(button);
  await act(async () => button.click());
  const doubleClick = () => act(async () => { host.querySelector("section")!.dispatchEvent(new dom.window.MouseEvent("dblclick", { bubbles: true })); });
  await doubleClick();
  assert.equal(created, 2);
  await render("git");
  await doubleClick();
  assert.equal(created, 2);
});
