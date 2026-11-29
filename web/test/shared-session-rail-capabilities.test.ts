import assert from "node:assert/strict";
import { after, test } from "node:test";
import React from "react";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("", { url: "http://localhost" });
Object.defineProperty(globalThis, "window", { configurable: true, value: dom.window });
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: dom.window.sessionStorage });
Object.defineProperty(dom.window, "innerWidth", { value: 1440 });
dom.window.matchMedia = () => ({ matches: true }) as MediaQueryList;
after(() => dom.window.close());

const server = await createTestViteServer();
const { SessionItem } = await server.ssrLoadModule("/src/components/session-rail/SessionItem.tsx");
const { ProjectSortHeader } = await server.ssrLoadModule("/src/components/session-rail/RailControls.tsx");
const { CommandApprovalsDialog } = await server.ssrLoadModule("/src/components/session-rail/CommandApprovalsDialog.tsx");
const { ClientCapabilitiesContext, desktopCapabilities, remoteCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
const { SidebarProvider } = await server.ssrLoadModule("/src/components/ui/sidebar.tsx");
const { TooltipProvider } = await server.ssrLoadModule("/src/components/ui/tooltip.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
const session = { id: "session_shared", title: "Canonical shared title", provider: "mock", model: "mock", activeMode: "chat", modeLease: "none", pinned: false, pinnedOrder: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), running: false, approvalMode: "auto", backgroundProcessCount: 0 };
function renderItem(capabilities: typeof remoteCapabilities) {
  const noop = () => {};
  const promise = async () => {};
  return renderToStaticMarkup(React.createElement(ClientCapabilitiesContext.Provider, { value: capabilities },
    React.createElement(TooltipProvider, null, React.createElement(SidebarProvider, null, React.createElement(SessionItem, {
      session, scheduledTaskCount: 0, selected: true, running: false, completed: false, waitingForReply: true,
      archivePending: false, hasProjects: true, projectChangePending: false, suppressInteractiveState: false, dragging: false,
      onSelect: noop, onOpenSplit: noop, onDirectories: noop, onCommandApprovals: noop, onOpenProjectPicker: noop, onPinChange: noop,
      onRemoveProject: promise, onArchive: noop, onRename: promise, onPointerDragStart: noop, onPointerDragMove: noop,
      onPointerDragEnd: noop, onPointerDragCancel: noop,
    })))));
}

test("shared remote session row retains canonical title and waiting attention without unauthorized management controls", () => {
  const remote = renderItem(remoteCapabilities);
  assert.match(remote, /Canonical shared title/);
  assert.match(remote, /data-session-item-id="session_shared"/);
  assert.match(remote, /data-session-attention="waiting"/);
  assert.equal(JSDOM.fragment(remote).querySelector(`button[aria-label="${translate("session.archive")}"]`), null);
  assert.equal(JSDOM.fragment(remote).querySelector(`button[aria-label="${translate("session.actions")}"]`), null);
  const desktop = renderItem(desktopCapabilities);
  assert.ok(JSDOM.fragment(desktop).querySelector(`button[aria-label="${translate("session.archive")}"]`));
  assert.match(desktop, /data-session-attention="waiting"/);
});

test("remote project groups expose local sorting but no project creation action", () => {
  const markup = renderToStaticMarkup(React.createElement(ProjectSortHeader, {
    collapsed: false, mode: "activity", onModeChange() {}, onToggle() {},
  }));
  assert.equal(JSDOM.fragment(markup).querySelector(`button[aria-label="${translate("project.add")}"]`), null);
});

test("command approval configuration cannot mount or request data under remote capabilities", () => {
  const client = new QueryClient();
  const markup = renderToStaticMarkup(React.createElement(QueryClientProvider, { client },
    React.createElement(ClientCapabilitiesContext.Provider, { value: remoteCapabilities },
      React.createElement(CommandApprovalsDialog, { token: "", sessionID: session.id, onClose() {} }))));
  assert.equal(markup, "");
  assert.equal(client.isFetching(), 0);
});
