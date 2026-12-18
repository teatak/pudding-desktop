import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestViteServer } from "./vite-test-server.ts";

const values = new Map<string, string>();
let writes = 0;
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { writes++; values.set(key, value); },
} });
const server = await createTestViteServer();
const { clampSidebarWidth, sidebarMaximumWidth } = await server.ssrLoadModule("/src/lib/sidebarLayout.ts");
const { sessionRailLayout, workspaceLayout, layoutStorageKeys } = await server.ssrLoadModule("/src/lib/layoutConstants.ts");
const { resolveCenteredLayoutPresentation } = await server.ssrLoadModule("/src/lib/centeredLayout.ts");
const rail = await server.ssrLoadModule("/src/state/railStore.ts");
const { readPanelPixelSize } = await server.ssrLoadModule("/src/lib/panelLayout.ts");

function readRail() {
  let snapshot: { width: number; collapsed: boolean; animating: boolean; style: Record<string, string> };
  function Probe() {
    const width = rail.useRailWidth();
    snapshot = { width, collapsed: rail.useRailCollapsed(), animating: rail.useRailAnimating(), style: rail.useSidebarWidthProps(width).style };
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return snapshot!;
}

test("sidebar starts at 220px and clamps drag widths to whole pixels in 200–360px", () => {
  assert.equal(readRail().width, 220);
  assert.equal(clampSidebarWidth(100), 200);
  assert.equal(clampSidebarWidth(260.7), 261);
  assert.equal(clampSidebarWidth(500), 360);
  assert.equal(clampSidebarWidth(300, 260), 260);
});

test("sidebar growth reserves conversation space, including the docked workspace's share", () => {
  assert.equal(sidebarMaximumWidth(1440), 360);
  assert.equal(sidebarMaximumWidth(700), 280);
  assert.equal(sidebarMaximumWidth(600), 200);
  assert.equal(sidebarMaximumWidth(1220, 0.55), 251);
  assert.equal(sidebarMaximumWidth(1440, 0.55), 360);
  assert.equal(sidebarMaximumWidth(1221, 0.55), 251);
});

test("the drag limit leaves the expanded sidebar visible instead of triggering auto collapse", () => {
  for (const [layoutWidth, leftGroupRatio, workspaceDockRequested] of [[700, 1, false], [1220, 0.55, true], [1440, 0.55, true]] as const) {
    const width = sidebarMaximumWidth(layoutWidth, leftGroupRatio);
    const state = resolveCenteredLayoutPresentation({
      constraints: { dockedMinimumWidth: workspaceLayout.drawerBreakpointPx, railChatMinimumWidth: width + workspaceLayout.minChatPx, thirdColumnMinimumWidth: workspaceLayout.minWorkspacePx },
      focused: false, layoutWidth, leftGroupRatio, workspaceDockRequested,
    });
    assert.equal(state.railResponsiveCollapsed, false);
  }
});

test("drag updates the shared width without animation, and saves once on release", () => {
  rail.setRailWidth(260);
  rail.setRailWidth(300);
  assert.equal(writes, 0);
  assert.deepEqual(readRail(), { width: 300, collapsed: false, animating: false, style: { "--shell-sidebar-width": "300px", "--shell-sidebar-expanded-width": "300px" } });
  rail.saveRailWidth();
  rail.saveRailWidth();
  assert.equal(writes, 1);
  assert.equal(values.get(layoutStorageKeys.sessionRailWidth), "300");
  assert.equal(readPanelPixelSize(layoutStorageKeys.sessionRailWidth, sessionRailLayout.defaultWidthPx, sessionRailLayout.minWidthPx, sessionRailLayout.maxWidthPx), 300);
});

test("only the docked layout reserves space for the saved conversation split", () => {
  const constraints = { dockedMinimumWidth: workspaceLayout.drawerBreakpointPx, railChatMinimumWidth: 220 + workspaceLayout.minChatPx, thirdColumnMinimumWidth: workspaceLayout.minWorkspacePx };
  for (const layoutWidth of [500, 760, 1200, 1600]) {
    for (const leftGroupRatio of [0.4, 0.55, 0.7]) {
      const input = { constraints, layoutWidth, leftGroupRatio, workspaceDockRequested: true };
      const normal = resolveCenteredLayoutPresentation({ ...input, focused: false });
      const focused = resolveCenteredLayoutPresentation({ ...input, focused: true });
      assert.equal(normal.railResponsiveCollapsed, layoutWidth === 500 || (layoutWidth === 1200 && leftGroupRatio === 0.4));
      assert.equal(focused.railResponsiveCollapsed, layoutWidth === 500);
      assert.equal(focused.workspaceOverlay, false);
    }
  }
});

test("manual and responsive collapse preserve resized width without manual toggle animation", () => {
  rail.toggleRail();
  assert.equal(readRail().animating, false);
  assert.equal(readRail().style["--shell-sidebar-width"], "0px");
  rail.setRailResponsiveCollapsed(true);
  rail.setRailResponsiveCollapsed(false);
  assert.equal(readRail().collapsed, true);
  rail.finishRailAnimation();
  rail.toggleRail();
  rail.finishRailAnimation();
  assert.equal(readRail().style["--shell-sidebar-width"], "300px");
  rail.setRailResponsiveCollapsed(true);
  assert.equal(readRail().collapsed, true);
  assert.equal(readRail().width, 300);
  rail.setRailResponsiveCollapsed(false);
  assert.equal(readRail().style["--shell-sidebar-width"], "300px");
  assert.equal(values.get(layoutStorageKeys.sessionRailWidth), "300");
});

test("reset stores the default width and invalid saved values use the default", () => {
  rail.setRailWidth(sessionRailLayout.defaultWidthPx);
  rail.saveRailWidth();
  assert.equal(readRail().width, 220);
  assert.equal(values.get(layoutStorageKeys.sessionRailWidth), "220");
  for (const value of ["invalid", "199", "361", "Infinity"]) {
    values.set("invalid-width", value);
    assert.equal(readPanelPixelSize("invalid-width", 220, 200, 360), 220);
  }
});

test("sidebar groups persist independent module preferences across rehydration", async () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  const { useRailGroupStore: store } = await server.ssrLoadModule("/src/state/railGroupStore.ts");
  store.getState().setExpanded("studio.opened", false);
  store.getState().setExpanded("plugins.builtin", false);
  store.getState().setExpanded("studio.opened", true);
  const persisted = values.get(store.persist.getOptions().name)!;
  assert.deepEqual(JSON.parse(persisted).state.collapsed, { "studio.opened": false, "plugins.builtin": true });
  store.setState({ collapsed: {} });
  values.set(store.persist.getOptions().name, persisted);
  await store.persist.rehydrate();
  assert.deepEqual(store.getState().collapsed, { "studio.opened": false, "plugins.builtin": true });
  Reflect.deleteProperty(globalThis, "window");
});
