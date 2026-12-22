import assert from "node:assert/strict";
import { test } from "node:test";

const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
} });
values.set("pudding.workspace.ui.v7", JSON.stringify({
  restored: { presentation: "focused", activeTab: "studio:table", tabOrder: ["project", "browser:two", "library", "studio:table", "studio:closed"],
    closedStudioTabs: { "studio:closed": "2026-09-05T12:00:00Z", "studio:bad": "not a date" },
    project: { activeTab: "file:diff", tabOrder: ["file:diff", "browser:two"] } },
}));
const workspace = await import("../src/state/workspaceStore.ts");
const reconcileWidget = (sessionID: string, ids: string[]) => workspace.updateWorkspaceSessionUI(sessionID, (current) => workspace.resolveStudioTabs(current, ids.map(id => ({ id, visible: true, updatedAt: "2026-09-05T12:00:00Z" }))));

test("recent browser tabs stay in memory per session, restore their positions and expire on discard", () => {
  const session = "restore-browser";
  for (const id of ["left", "middle", "right"]) workspace.openWorkspaceTab(session, workspace.browserWorkspaceTabKey(id));
  workspace.rememberClosedBrowserTab(session, "middle", "https://example.org/private");
  workspace.closeWorkspaceTab(session, "browser:middle");
  assert.equal(workspace.lastClosedBrowserTab("another"), undefined);
  const entry = workspace.lastClosedBrowserTab(session)!;
  assert.equal(entry.url, "https://example.org/private");
  assert.ok(!values.get("pudding.workspace.ui.v7")!.includes(entry.url));
  workspace.openWorkspaceTab(session, "browser:replacement");
  workspace.finishBrowserTabRestore(session, entry, "replacement");
  assert.deepEqual(workspace.getWorkspaceSessionUI(session).tabOrder, ["browser:left", "browser:replacement", "browser:right"]);
  assert.equal(workspace.lastClosedBrowserTab(session), undefined);
  workspace.rememberClosedBrowserTab(session, "left", "https://example.org/left");
  workspace.discardWorkspaceSession(session);
  assert.equal(workspace.lastClosedBrowserTab(session), undefined);
});

test("a workspace without a remembered selection opens on a new tab and keeps it selected as resources arrive", () => {
  const sessionID = "new-overview";
  assert.equal(workspace.getWorkspaceSessionUI(sessionID).activeTab, "library");
  workspace.setWorkspaceOpen(sessionID, true);
  workspace.reconcileWorkspaceTabs(sessionID, "browser", ["browser:page"]);
  workspace.reconcileWorkspaceTabs(sessionID, "task", ["task:scheduled"]);
  reconcileWidget(sessionID, ["result"]);
  const state = workspace.getWorkspaceSessionUI(sessionID);
  assert.equal(state.activeTab, "library");
  assert.equal(state.presentation, "standard");
  assert.deepEqual(state.tabOrder, ["library", "browser:page", "studio:result"]);
});

test("restoring missing or invalid selections uses the start page without replacing explicit project or content selections", () => {
  for (const activeTab of [undefined, null, "invalid", "task:"]) {
    const state = workspace.parseWorkspaceSession({ activeTab, tabOrder: ["library", "task:", "browser:page"] });
    assert.equal(state.activeTab, "library");
    assert.deepEqual(state.tabOrder, ["library", "browser:page"]);
  }
  assert.equal(workspace.parseWorkspaceSession({ activeTab: "file:diff" }).activeTab, "project");
  assert.equal(workspace.parseWorkspaceSession({ activeTab: "browser:page" }).activeTab, "browser:page");
});

test("focus presentation keeps each conversation's workspace selection and order", () => {
  workspace.openWorkspaceTab("focus-a", "studio:table");
  const before = workspace.getWorkspaceSessionUI("focus-a");
  workspace.setWorkspacePresentation("focus-a", "focused");
  workspace.openWorkspaceTab("focus-b", "browser:other");
  workspace.setWorkspaceOpen("focus-a", false);
  assert.equal(workspace.getWorkspaceSessionUI("focus-a").presentation, "focused");
  workspace.setWorkspacePresentation("focus-a", "standard");
  assert.deepEqual(workspace.getWorkspaceSessionUI("focus-a"), before);
  workspace.setWorkspaceOpen("focus-a", false);
  assert.equal(workspace.getWorkspaceSessionUI("focus-a").presentation, "hidden");
  assert.equal(workspace.getWorkspaceSessionUI("focus-b").activeTab, "browser:other");
});

test("a saved session restores its known tabs and drops anything invalid", () => {
  assert.deepEqual(workspace.getWorkspaceSessionUI("restored"), {
    presentation: "focused", activeTab: "studio:table", tabOrder: ["project", "browser:two", "library", "studio:table"],
    project: { activeTab: "file:diff", tabOrder: ["file:diff"] }, closedStudioTabs: { "studio:closed": "2026-09-05T12:00:00Z" },
  });
});

test("project and library preserve the common content order and project preview selection", () => {
  workspace.openWorkspaceTab("switch", "browser:one");
  workspace.openWorkspaceTab("switch", "studio:table");
  workspace.openWorkspaceTab("switch", "browser:two");
  workspace.openWorkspaceTab("switch", "file:diff");
  workspace.openWorkspaceView("switch", "library");
  workspace.openWorkspaceView("switch", "project");
  const state = workspace.getWorkspaceSessionUI("switch");
  assert.equal(state.activeTab, "project");
  assert.equal(state.project.activeTab, "file:diff");
  assert.deepEqual(state.tabOrder, ["browser:one", "studio:table", "browser:two", "project", "library"]);
  assert.deepEqual(workspace.getWorkspaceSessionUI("unrelated").tabOrder, []);
});

test("closing the selected tab chooses its mixed neighbour, then hides the workspace after the last tab", () => {
  for (const id of ["browser:left", "studio:middle", "browser:right"] as const) workspace.openWorkspaceTab("close", id);
  workspace.setWorkspaceActiveTab("close", "studio:middle");
  workspace.closeWorkspaceTab("close", "studio:middle");
  assert.equal(workspace.getWorkspaceSessionUI("close").activeTab, "browser:right");
  workspace.closeWorkspaceTab("close", "browser:right");
  assert.equal(workspace.getWorkspaceSessionUI("close").activeTab, "browser:left");
  workspace.closeWorkspaceTab("close", "browser:left");
  assert.equal(workspace.getWorkspaceSessionUI("close").activeTab, "library");
  assert.equal(workspace.getWorkspaceSessionUI("close").presentation, "hidden");
});

test("reconcile one resource type keeps the other type and mixed ordering", () => {
  const ids = ["browser:a", "studio:a", "browser:b", "studio:b"] as const;
  for (const id of ids) workspace.openWorkspaceTab("reconcile", id);
  workspace.setWorkspaceTabOrder("reconcile", ["studio:b", "browser:a", "studio:a", "browser:b"]);
  workspace.reconcileWorkspaceTabs("reconcile", "browser", ["browser:a", "browser:new"]);
  assert.deepEqual(workspace.getWorkspaceSessionUI("reconcile").tabOrder, ["studio:b", "browser:a", "studio:a", "browser:new"]);
  reconcileWidget("reconcile", ["a", "b", "new"]);
  assert.deepEqual(workspace.getWorkspaceSessionUI("reconcile").tabOrder, ["studio:b", "browser:a", "studio:a", "browser:new", "studio:new"]);
});

test("mixed bulk close preserves project files, scopes to its session and keeps canvas content closed on refetch", () => {
  const ids = ["browser:left", "studio:a", "browser:middle", "studio:b", "browser:right"] as const;
  for (const sessionID of ["batch-owner", "batch-other"]) {
    for (const id of ids) workspace.openWorkspaceTab(sessionID, id);
    workspace.openWorkspaceTab(sessionID, "file:diff");
  }
  workspace.setWorkspaceActiveTab("batch-owner", "studio:a");
  workspace.closeWorkspaceTabs("batch-owner", ["studio:a", "browser:middle", "studio:b"]);
  reconcileWidget("batch-owner", ["a", "b"]);
  const state = workspace.getWorkspaceSessionUI("batch-owner");
  assert.equal(state.activeTab, "browser:right");
  assert.deepEqual(state.tabOrder, ["browser:left", "browser:right", "project"]);
  assert.equal(state.project.activeTab, "file:diff");
  assert.equal(Object.keys(state.closedStudioTabs).length, 2);
  assert.equal(new Set(Object.values(state.closedStudioTabs)).size, 1);
  assert.deepEqual(workspace.getWorkspaceSessionUI("batch-other").tabOrder, [...ids, "project"]);
});

test("closing an inactive resource while the library is shown does not change the view", () => {
  workspace.openWorkspaceTab("library", "browser:one");
  workspace.openWorkspaceView("library", "library");
  workspace.closeWorkspaceTab("library", "browser:one");
  assert.equal(workspace.getWorkspaceSessionUI("library").activeTab, "library");
});

test("the start page has a single place in the tab order and can remain open on its own", () => {
  const id = "resource-page";
  const restored = workspace.parseWorkspaceSession({
    activeTab: "library", tabOrder: ["project", "library", "browser:one"],
    project: { activeTab: "file:draft", tabOrder: ["file:draft"] },
  });
  workspace.replaceWorkspaceSessionUI(id, restored);
  workspace.openWorkspaceView(id, "library");
  workspace.openWorkspaceView(id, "library");
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "library");
  assert.deepEqual(workspace.getWorkspaceSessionUI(id).tabOrder, ["project", "library", "browser:one"]);
  workspace.openWorkspaceView(id, "project");
  assert.equal(workspace.getWorkspaceSessionUI(id).project.activeTab, "file:draft");
  workspace.closeWorkspaceTabs(id, ["project", "browser:one"]);
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "library");
  workspace.openWorkspaceView(id, "library");
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "library");
  assert.deepEqual(workspace.getWorkspaceSessionUI(id).tabOrder, ["library"]);
  assert.equal(workspace.getWorkspaceSessionUI(id).presentation, "standard");
});

test("closing the last top-level tab exits focus and manual reopen starts fresh", () => {
  for (const key of ["library", "project", "browser:one", "studio:doc", "task:daily", "child:agent"] as const) {
    const id = "last-" + key;
    workspace.openWorkspaceTab(id, key);
    workspace.setWorkspacePresentation(id, "focused");
    workspace.closeWorkspaceTab(id, key);
    const closed = workspace.getWorkspaceSessionUI(id);
    assert.deepEqual(closed.tabOrder, []);
    assert.equal(closed.presentation, "hidden");
    assert.deepEqual(workspace.parseWorkspaceSession(closed), closed);
    workspace.setWorkspaceOpen(id, true);
    const reopened = workspace.getWorkspaceSessionUI(id);
    assert.equal(reopened.presentation, "standard");
    assert.equal(reopened.activeTab, "library");
    assert.deepEqual(reopened.tabOrder, ["library"]);
  }
});

test("manual collapse preserves tabs, navigation replaces the start page in place and close all hides only the owner", () => {
  const id = "mixed-home";
  const keys = ["child:agent", "library", "project"] as const;
  for (const key of keys) workspace.openWorkspaceTab(id, key);
  workspace.openWorkspaceView(id, "library");
  workspace.setWorkspaceOpen(id, false);
  workspace.setWorkspaceOpen(id, true);
  assert.deepEqual(workspace.getWorkspaceSessionUI(id).tabOrder, keys);
  workspace.replaceWorkspaceStartTab(id, "library", "browser:page");
  assert.deepEqual(workspace.getWorkspaceSessionUI(id).tabOrder, ["child:agent", "browser:page", "project"]);
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "browser:page");
  workspace.openWorkspaceView(id, "library");
  workspace.replaceWorkspaceStartTab(id, "library", "browser:page", true);
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "browser:page");
  assert.deepEqual(workspace.getWorkspaceSessionUI(id).tabOrder, ["child:agent", "browser:page", "project", "library"]);
  workspace.closeWorkspaceTab(id, "library");
  workspace.closeWorkspaceTab(id, "browser:page");
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "project");
  workspace.openWorkspaceView(id, "library");
  workspace.setWorkspaceActiveTab(id, "browser:announced");
  workspace.replaceWorkspaceStartTab(id, "library", "browser:announced");
  assert.deepEqual(workspace.getWorkspaceSessionUI(id).tabOrder, ["child:agent", "project", "browser:announced"]);
  workspace.openWorkspaceView("other-owner", "project");
  workspace.closeWorkspaceTabs(id, ["child:agent", "project", "browser:announced"]);
  assert.equal(workspace.getWorkspaceSessionUI(id).presentation, "hidden");
  assert.equal(workspace.getWorkspaceSessionUI("other-owner").presentation, "standard");
});

test("opening the project replaces the start page or returns to the existing project and its selected file", () => {
  const id = "start-project";
  workspace.setWorkspacePresentation(id, "focused");
  workspace.replaceWorkspaceStartTab(id, "library", "project");
  assert.deepEqual(workspace.getWorkspaceSessionUI(id).tabOrder, ["project"]);
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "project");
  assert.equal(workspace.getWorkspaceSessionUI(id).presentation, "focused");

  workspace.openWorkspaceTab(id, "file:draft");
  workspace.openWorkspaceTab(id, "child:agent");
  workspace.openWorkspaceTab(id, "browser:blank");
  workspace.replaceWorkspaceStartTab(id, "browser:blank", "project");
  const state = workspace.getWorkspaceSessionUI(id);
  assert.deepEqual(state.tabOrder, ["project", "child:agent", "browser:blank"]);
  assert.equal(state.activeTab, "project");
  assert.equal(state.project.activeTab, "file:draft");
  assert.equal(state.presentation, "focused");
});

test("only a new or closed resource takes the start page position", () => {
  for (const target of ["child:one", "task:daily", "studio:doc", "project"] as const) {
    const id = "replace-middle-" + target;
    workspace.openWorkspaceTab(id, "browser:left");
    workspace.openWorkspaceTab(id, "studio:doc");
    workspace.closeWorkspaceTab(id, "studio:doc");
    workspace.openWorkspaceView(id, "library");
    workspace.openWorkspaceTab(id, "browser:right");
    workspace.openWorkspaceView(id, "library");
    workspace.replaceWorkspaceStartTab(id, "library", target);
    const state = workspace.getWorkspaceSessionUI(id);
    assert.equal(state.activeTab, target);
    assert.deepEqual(state.tabOrder, ["browser:left", target, "browser:right"]);
    assert.equal(state.closedStudioTabs[target], undefined);
    for (const source of ["library", "browser:blank"] as const) {
      workspace.openWorkspaceTab(id, source);
      workspace.setWorkspaceTabOrder(id, ["browser:left", source, target, "browser:right"]);
      const before = workspace.getWorkspaceSessionUI(id);
      workspace.replaceWorkspaceStartTab(id, source, target);
      assert.deepEqual(workspace.getWorkspaceSessionUI(id), { ...before, activeTab: target });
      workspace.closeWorkspaceTab(id, source);
    }
  }
});

test("legacy invisible canvas seeds closed state once; explicit reveal reopens the same item", () => {
  const items = [{ id: "legacy", visible: false, updatedAt: "2026-09-05T12:00:00Z" }];
  const reconcile = () => workspace.updateWorkspaceSessionUI("legacy-canvas", current => workspace.resolveStudioTabs(current, items));
  reconcile();
  assert.deepEqual(workspace.getWorkspaceSessionUI("legacy-canvas").tabOrder, []);
  workspace.openWorkspaceTab("legacy-canvas", "studio:legacy");
  reconcile();
  assert.deepEqual(workspace.getWorkspaceSessionUI("legacy-canvas").tabOrder, ["studio:legacy"]);
  workspace.closeWorkspaceTab("legacy-canvas", "studio:legacy");
  reconcile();
  assert.deepEqual(workspace.getWorkspaceSessionUI("legacy-canvas").tabOrder, []);
});

test("project preview reconciliation and close stay inside the project", () => {
  workspace.openWorkspaceTab("preview", "file:diff");
  workspace.reconcileWorkspaceTabs("preview", "project", ["file:diff", "studio:one", "browser:one"]);
  assert.deepEqual(workspace.getWorkspaceSessionUI("preview").project.tabOrder, ["file:diff"]);
  workspace.openWorkspaceTab("preview", "browser:one");
  workspace.closeWorkspaceTab("preview", "file:diff");
  assert.equal(workspace.getWorkspaceSessionUI("preview").activeTab, "browser:one");
  assert.equal(workspace.getWorkspaceSessionUI("preview").project.activeTab, "project");
});

test("renderer restart preserves mixed drag order, selected resource and closed canvas", async () => {
  for (const id of ["browser:a", "studio:a", "browser:b", "studio:b"] as const) workspace.openWorkspaceTab("restart", id);
  workspace.setWorkspaceTabOrder("restart", ["studio:b", "browser:b", "studio:a", "browser:a"]);
  workspace.setWorkspaceActiveTab("restart", "browser:b");
  workspace.closeWorkspaceTab("restart", "studio:a");
  const fresh = await import(new URL("../src/state/workspaceStore.ts?unified-restart", import.meta.url).href);
  const state = fresh.getWorkspaceSessionUI("restart");
  assert.equal(state.activeTab, "browser:b");
  assert.deepEqual(state.tabOrder, ["studio:b", "browser:b", "browser:a"]);
  fresh.updateWorkspaceSessionUI("restart", current => fresh.resolveStudioTabs(current, ["a", "b"].map(id => ({ id, visible: true, updatedAt: "2026-09-05T12:00:00Z" }))));
  assert.deepEqual(fresh.getWorkspaceSessionUI("restart").tabOrder, state.tabOrder);
  fresh.openWorkspaceTab("restart", "studio:a");
  assert.deepEqual(fresh.getWorkspaceSessionUI("restart").tabOrder, [...state.tabOrder, "studio:a"]);
});

const { resolveCenteredLayoutPresentation } = await import("../src/lib/centeredLayout.ts");
const constraints = { dockedMinimumWidth: 800, railChatMinimumWidth: 688, thirdColumnMinimumWidth: 380 };

test("focus only auto-collapses the sidebar below 720px and never overlays the workspace", () => {
  for (const [layoutWidth, railResponsiveCollapsed] of [
    [560, true], [599, true], [600, true], [620, true], [719, true],
    [720, false], [800, false], [1024, false], [1440, false],
  ] as const) {
    assert.deepEqual(resolveCenteredLayoutPresentation({ constraints, layoutWidth, leftGroupRatio: 0.55, workspaceDockRequested: true, focused: true }), {
      railResponsiveCollapsed, workspaceOverlay: false,
    });
  }
});

test("leaving focus restores the normal sidebar and workspace breakpoints", () => {
  assert.deepEqual(resolveCenteredLayoutPresentation({ constraints, layoutWidth: 719, leftGroupRatio: 0.55, workspaceDockRequested: true, focused: false }), {
    railResponsiveCollapsed: false, workspaceOverlay: true,
  });
  assert.deepEqual(resolveCenteredLayoutPresentation({ constraints, layoutWidth: 1024, leftGroupRatio: 0.55, workspaceDockRequested: true, focused: false }), {
    railResponsiveCollapsed: true, workspaceOverlay: false,
  });
  assert.deepEqual(resolveCenteredLayoutPresentation({ constraints, layoutWidth: 1440, leftGroupRatio: 0.55, workspaceDockRequested: true, focused: false }), {
    railResponsiveCollapsed: false, workspaceOverlay: false,
  });
  assert.deepEqual(resolveCenteredLayoutPresentation({ constraints, layoutWidth: 560, leftGroupRatio: 0.55, workspaceDockRequested: true, focused: false }), {
    railResponsiveCollapsed: true, workspaceOverlay: true,
  });
});

test("a closing workspace keeps its presentation while the rail already takes its closed state", () => {
  const docked = { constraints, layoutWidth: 948, leftGroupRatio: 0.55, workspaceDockRequested: true, focused: false };
  assert.deepEqual(resolveCenteredLayoutPresentation(docked), { railResponsiveCollapsed: true, workspaceOverlay: false });
  assert.deepEqual(resolveCenteredLayoutPresentation({ ...docked, workspaceClosing: true }), {
    railResponsiveCollapsed: false, workspaceOverlay: false,
  });
  assert.deepEqual(resolveCenteredLayoutPresentation({ ...docked, layoutWidth: 760, workspaceClosing: true }), {
    railResponsiveCollapsed: false, workspaceOverlay: true,
  });
});


test("project closes like a resource, preserves file state, stays closed on reload and explicitly reopens", async () => {
  workspace.openWorkspaceTab("project-close", "file:diff");
  workspace.reconcileWorkspaceTabs("project-close", "project", ["file:diff"]);
  workspace.openWorkspaceTab("project-close", "browser:one");
  workspace.openWorkspaceView("project-close", "project");
  workspace.closeWorkspaceTab("project-close", "project");
  let state = workspace.getWorkspaceSessionUI("project-close");
  assert.equal(state.activeTab, "browser:one");
  assert.deepEqual(state.project, { activeTab: "file:diff", tabOrder: ["file:diff"] });
  const fresh = await import(new URL("../src/state/workspaceStore.ts?project-closed", import.meta.url).href);
  assert.deepEqual(fresh.getWorkspaceSessionUI("project-close").tabOrder, ["browser:one"]);
  fresh.closeWorkspaceTab("project-close", "browser:one");
  assert.equal(fresh.getWorkspaceSessionUI("project-close").activeTab, "library");
  fresh.openWorkspaceView("project-close", "project");
  state = fresh.getWorkspaceSessionUI("project-close");
  assert.equal(state.project.activeTab, "file:diff");
  assert.deepEqual(state.tabOrder, ["project"]);
});

test("child conversations are scoped workspace tabs and survive resource reconciliation", () => {
  workspace.openWorkspaceTab("parent-collab", workspace.childWorkspaceTabKey("child-one"));
  workspace.openWorkspaceTab("parent-collab", workspace.childWorkspaceTabKey("child-two"));
  workspace.reconcileWorkspaceTabs("parent-collab", "browser", ["browser:page"]);
  reconcileWidget("parent-collab", ["artifact"]);
  let state = workspace.getWorkspaceSessionUI("parent-collab");
  assert.equal(state.activeTab, "child:child-two");
  assert.equal(state.presentation, "standard");
  assert.equal(workspace.workspaceTabResourceID(state.activeTab, "child"), "child-two");
  assert.ok(state.tabOrder.includes("child:child-one"));
  assert.equal(workspace.getWorkspaceSessionUI("child-one").presentation, "hidden");
  assert.deepEqual(workspace.parseWorkspaceSession(JSON.parse(values.get("pudding.workspace.ui.v7")!)["parent-collab"]), state);
  workspace.closeWorkspaceTab("parent-collab", "child:child-two");
  state = workspace.getWorkspaceSessionUI("parent-collab");
  assert.ok(!state.tabOrder.includes("child:child-two"));
  assert.ok(state.tabOrder.includes("child:child-one"));
});

test("scheduled task details close and reopen as session-owned views while other resource tabs reconcile", () => {
  const key = workspace.scheduledTaskWorkspaceTabKey("daily-weather");
  for (const sessionID of ["task-owner", "task-other"]) workspace.openWorkspaceTab(sessionID, key);
  workspace.openWorkspaceTab("task-owner", "child:weather-agent");
  workspace.setWorkspaceActiveTab("task-owner", key);
  workspace.reconcileWorkspaceTabs("task-owner", "browser", ["browser:weather"]);
  reconcileWidget("task-owner", ["weather-report"]);
  let state = workspace.getWorkspaceSessionUI("task-owner");
  assert.equal(state.activeTab, "task:daily-weather");
  assert.equal(workspace.workspaceTabResourceID(state.activeTab, "task"), "daily-weather");
  assert.equal(workspace.workspaceTabResourceID(state.activeTab, "child"), undefined);
  workspace.closeWorkspaceTab("task-owner", key);
  workspace.reconcileWorkspaceTabs("task-owner", "task", [key, "task:new-task"]);
  state = workspace.getWorkspaceSessionUI("task-owner");
  assert.equal(state.activeTab, "child:weather-agent");
  assert.deepEqual(state.tabOrder, ["child:weather-agent", "browser:weather", "studio:weather-report"]);
  assert.deepEqual(state.closedStudioTabs, {});
  assert.equal(workspace.getWorkspaceSessionUI("task-other").activeTab, key);
  workspace.openWorkspaceTab("task-owner", key);
  workspace.openWorkspaceTab("task-owner", key);
  assert.deepEqual(workspace.getWorkspaceSessionUI("task-owner").tabOrder, [...state.tabOrder, key]);
  assert.equal(workspace.getWorkspaceSessionUI("task-owner").activeTab, key);
});

test("scheduled task reference order and selection survive renderer restart without opening new definitions", async () => {
  workspace.openWorkspaceTab("task-restart", "task:one");
  workspace.openWorkspaceTab("task-restart", "browser:page");
  workspace.openWorkspaceTab("task-restart", "task:two");
  workspace.setWorkspaceTabOrder("task-restart", ["task:two", "browser:page", "task:one"]);
  const fresh = await import(new URL("../src/state/workspaceStore.ts?scheduled-task-restart", import.meta.url).href);
  fresh.reconcileWorkspaceTabs("task-restart", "task", ["task:one", "task:two", "task:new"]);
  assert.equal(fresh.getWorkspaceSessionUI("task-restart").activeTab, "task:two");
  assert.deepEqual(fresh.getWorkspaceSessionUI("task-restart").tabOrder, ["task:two", "browser:page", "task:one"]);
  fresh.closeWorkspaceTabs("task-restart", ["task:two", "browser:page", "task:one"]);
  fresh.reconcileWorkspaceTabs("task-restart", "task", ["task:one", "task:two", "task:new"]);
  assert.equal(fresh.getWorkspaceSessionUI("task-restart").activeTab, "library");
  assert.deepEqual(fresh.getWorkspaceSessionUI("task-restart").tabOrder, []);
});

test("removing a task definition only prunes its open detail and keeps the selected neighbouring view", () => {
  for (const sessionID of ["task-deleted", "task-unaffected"]) {
    workspace.openWorkspaceTab(sessionID, "task:deleted");
    workspace.openWorkspaceTab(sessionID, "studio:report");
    workspace.openWorkspaceTab(sessionID, "task:remaining");
  }
  workspace.setWorkspaceActiveTab("task-deleted", "task:deleted");
  workspace.reconcileWorkspaceTabs("task-deleted", "task", ["task:remaining"]);
  assert.equal(workspace.getWorkspaceSessionUI("task-deleted").activeTab, "studio:report");
  assert.deepEqual(workspace.getWorkspaceSessionUI("task-deleted").tabOrder, ["studio:report", "task:remaining"]);
  assert.ok(workspace.getWorkspaceSessionUI("task-unaffected").tabOrder.includes("task:deleted"));
  workspace.openWorkspaceView("task-deleted", "library");
  workspace.reconcileWorkspaceTabs("task-deleted", "task", []);
  assert.equal(workspace.getWorkspaceSessionUI("task-deleted").activeTab, "library");
  assert.deepEqual(workspace.getWorkspaceSessionUI("task-deleted").tabOrder, ["studio:report", "library"]);
});

test("explicit resource opens notify their owner, including reopens; background updates remain silent", () => {
  const id = "resource-owner";
  const opened: string[] = [];
  const stop = workspace.subscribeWorkspaceOpen(sessionID => opened.push(sessionID));
  workspace.setWorkspaceActiveTab(id, "browser:existing");
  workspace.reconcileWorkspaceTabs(id, "browser", ["browser:existing"]);
  workspace.setWorkspacePresentation(id, "standard");
  assert.deepEqual(opened, []);
  workspace.openWorkspaceTab(id, "browser:existing");
  workspace.openWorkspaceTab(id, "browser:existing");
  workspace.openWorkspaceView(id, "project");
  workspace.setWorkspaceOpen(id, true);
  assert.deepEqual(opened, [id, id, id, id]);
  workspace.setWorkspaceOpen(id, false);
  assert.equal(opened.length, 4);
  stop();
  workspace.openWorkspaceTab(id, "browser:existing");
  assert.equal(opened.length, 4);
  assert.equal(workspace.getWorkspaceSessionUI(id).activeTab, "browser:existing");
});

test("closing an active project preview tab selects its remaining neighbour before falling back to project", () => {
  const id = "project-preview-close";
  workspace.openWorkspaceTab(id, "file:diff-1");
  workspace.openWorkspaceTab(id, "file:diff-2");
  workspace.openWorkspaceTab(id, "file:diff-3");
  workspace.reconcileWorkspaceTabs(id, "project", ["project", "file:diff-1", "file:diff-2", "file:diff-3"]);
  workspace.setWorkspaceActiveTab(id, "file:diff-2");

  workspace.closeWorkspaceTabs(id, ["file:diff-2"]);
  let state = workspace.getWorkspaceSessionUI(id);
  assert.equal(state.project.activeTab, "file:diff-3");
  assert.deepEqual(state.project.tabOrder, ["file:diff-1", "file:diff-3"]);

  workspace.closeWorkspaceTabs(id, ["file:diff-3"]);
  state = workspace.getWorkspaceSessionUI(id);
  assert.equal(state.project.activeTab, "file:diff-1");
  assert.deepEqual(state.project.tabOrder, ["file:diff-1"]);

  workspace.closeWorkspaceTabs(id, ["file:diff-1"]);
  state = workspace.getWorkspaceSessionUI(id);
  assert.equal(state.project.activeTab, "project");
  assert.deepEqual(state.project.tabOrder, []);
  assert.deepEqual(state.tabOrder, ["project"]);
  assert.equal(state.presentation, "standard");
});
