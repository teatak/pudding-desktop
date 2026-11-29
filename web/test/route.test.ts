import assert from "node:assert/strict";
import { test } from "node:test";

import { isChatSpaceRoute, isSettingsSectionID, resolveStudioNavigationRoute, restoreInitialAppRoute, routeAfterSessionArchive, routeForActivityView, routeForAssistantSession, routeForChatSpace, routeForNewChat, routeForScheduledTask, routeForSettings, routeForStudio, routeFromScheduledTask, saveLastAppRoute, type AppSearch } from "../src/lib/route.ts";

test("session-ID entries resolve to the assistant's dedicated page", () => {
  for (const search of [
    { session: "assistant" },
    { session: "assistant", draft: "1", project: "old-project", widgetDraft: "old-widget" },
    { session: "assistant", split: "assistant" },
  ]) assert.deepEqual(routeForAssistantSession(search, "assistant"), { view: "assistant" });
  const canonical: AppSearch = { view: "assistant" };
  assert.equal(routeForAssistantSession(canonical, "assistant"), canonical, "canonical route does not navigate again");
});

test("assistant routes keep the other split conversation and promote a secondary assistant", () => {
  for (const search of [
    { session: "assistant", split: "ordinary" },
    { session: "ordinary", split: "assistant" },
  ]) assert.deepEqual(routeForAssistantSession(search, "assistant"), { view: "assistant", split: "ordinary" });
  const canonical: AppSearch = { view: "assistant", split: "ordinary" };
  assert.equal(routeForAssistantSession(canonical, "assistant"), canonical);
});

test("assistant identity resolution preserves unrelated and explicit page navigation", () => {
  const unresolved = { session: "assistant" };
  assert.equal(routeForAssistantSession(unresolved), unresolved);
  for (const search of [
    { session: "ordinary" }, { draft: "1" },
    { view: "tasks", session: "assistant", task: "task" },
    { view: "studio", session: "assistant", item: "page" },
    { view: "settings", session: "assistant" },
  ] satisfies AppSearch[]) assert.equal(routeForAssistantSession(search, "assistant"), search);
});

test("saved assistant routes restore the dedicated page and its split conversation", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const storage = new Map<string, string>();
  let href = "https://pudding.test/";
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location: { get href() { return href; } },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    history: { state: {}, replaceState: (_state: unknown, _title: string, url: string) => { href = new URL(url, href).href; } },
  } });
  try {
    saveLastAppRoute({ view: "assistant", split: "ordinary" });
    restoreInitialAppRoute();
    assert.equal(new URL(href).searchParams.get("view"), "assistant");
    assert.equal(new URL(href).searchParams.get("split"), "ordinary");
    assert.equal(new URL(href).searchParams.has("session"), false);
    href = "https://pudding.test/?session=ordinary";
    restoreInitialAppRoute();
    assert.equal(new URL(href).searchParams.get("session"), "ordinary", "explicit links override the saved assistant route");
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("scheduled task details return to the source conversation and split layout", () => {
  const details = routeForScheduledTask({ session: "primary", split: "secondary", task: "stale" }, "scheduled-task");
  assert.deepEqual(details, { view: "tasks", task: "scheduled-task", session: "primary", split: "secondary" });
  assert.deepEqual(routeFromScheduledTask(details), { session: "primary", split: "secondary" });
  assert.deepEqual(routeFromScheduledTask(routeForScheduledTask({ session: "primary" }, "scheduled-task")), { session: "primary" });
});

test("scheduled task details opened from the task list return to the task list", () => {
  const details = routeForScheduledTask({ view: "tasks" }, "scheduled-task");
  assert.deepEqual(details, { view: "tasks", task: "scheduled-task" });
  assert.deepEqual(routeFromScheduledTask(details), { view: "tasks" });
});

test("routeForNewChat opens a project draft when projectID is provided", () => {
  assert.deepEqual(
    routeForNewChat(
      { session: "current", split: "secondary", view: "plugins", project: "stale" },
      "project-a",
    ),
    { draft: "1", project: "project-a" },
  );
});

test("routeForNewChat opens a global draft when projectID is omitted", () => {
  assert.deepEqual(
    routeForNewChat(
      { session: "current", split: "secondary", view: "plugins", project: "stale" },
    ),
    { draft: "1" },
  );
});

test("new chat clears a canvas draft target", () => {
  assert.deepEqual(
    routeForNewChat({ draft: "1", widgetDraft: "canvas_123" }),
    { draft: "1" },
  );
});

test("archiving the current project session opens a draft in that project", () => {
  assert.deepEqual(
    routeAfterSessionArchive(
      { session: "current", split: "secondary", view: "plugins", project: "stale" },
      { id: "current", projectID: "project-a" },
    ),
    { draft: "1", project: "project-a" },
  );
});

test("archiving the current projectless session opens a global draft", () => {
  assert.deepEqual(
    routeAfterSessionArchive(
      { session: "current", project: "stale" },
      { id: "current" },
    ),
    { draft: "1" },
  );
});

test("archiving a split or unrelated session does not replace the primary session", () => {
  assert.deepEqual(
    routeAfterSessionArchive(
      { session: "primary", split: "secondary" },
      { id: "secondary", projectID: "project-a" },
    ),
    { session: "primary" },
  );
  assert.deepEqual(
    routeAfterSessionArchive(
      { session: "primary" },
      { id: "other", projectID: "project-a" },
    ),
    { session: "primary" },
  );
});

test("a new chat drops the apps selection and only keeps the project it is created in", () => {
  assert.deepEqual(routeForNewChat({ view: "plugins", plugin: "github", catalogPlugin: "jira" }), { draft: "1" });
  // 项目页的选中项目与新对话所属项目共用 project 参数：普通新对话不能继承项目页的选中项。
  assert.deepEqual(routeForNewChat({ view: "projects", project: "p1" }), { draft: "1" });
  assert.deepEqual(routeForNewChat({ view: "projects", project: "p1" }, "p1"), { draft: "1", project: "p1" });
});

test("settings is a page whose section lives in the route", () => {
  // 通用是默认分区，路由里不写；其余分区写进 section。
  assert.deepEqual(routeForSettings(), { view: "settings" });
  assert.deepEqual(routeForSettings("dialogue"), { view: "settings" });
  assert.deepEqual(routeForSettings("browser"), { view: "settings", section: "browser" });
  assert.equal(isSettingsSectionID("permissions"), true);
  assert.equal(isSettingsSectionID("unknown"), false);
  // 从设置页新建对话不带走设置分区。
  assert.deepEqual(routeForNewChat({ view: "settings", section: "model" }), { draft: "1" });
});

test("a new conversation clears the widget library location", () => {
 assert.deepEqual(routeForNewChat({view:"studio",widgetLibrary:"sources"}),{draft:"1"});
});


test("new chat clears the Studio content library search", () => {
  assert.deepEqual(routeForNewChat({ view: "studio", studioLibrary: "search" }), { draft: "1" });
});

test("returning to Studio remembers the last visited page and falls back cleanly if a closed item is no longer open", () => {
  // 首次尚未访问 Studio 时，沿用持久化标签页中的最近打开项或进入开始创作页。
  assert.deepEqual(resolveStudioNavigationRoute(null, ["widget_1"], "widget_1"), { view: "studio", item: "widget_1" });
  assert.deepEqual(resolveStudioNavigationRoute(null, [], undefined), { view: "studio" });

  // 即使有已打开的小组件，切换到开始创作、内容库或小组件中心后再切回，也应恢复对应页面。
  assert.deepEqual(resolveStudioNavigationRoute({ view: "studio" }, ["widget_1"], "widget_1"), { view: "studio" });
  assert.deepEqual(resolveStudioNavigationRoute({ view: "studio", studioLibrary: "all" }, ["widget_1"], "widget_1"), { view: "studio", studioLibrary: "all" });
  assert.deepEqual(resolveStudioNavigationRoute({ view: "studio", widgetLibrary: "browse" }, ["widget_1"], "widget_1"), { view: "studio", widgetLibrary: "browse" });
  assert.deepEqual(resolveStudioNavigationRoute({ view: "studio", item: "widget_1", revision: "rev_2" }, ["widget_1", "widget_2"], "widget_1"), { view: "studio", item: "widget_1", revision: "rev_2" });

  // 离开期间原内容被删除/关闭时，回退到仍在打开的标签或开始创作页，不带残留 revision。
  assert.deepEqual(resolveStudioNavigationRoute({ view: "studio", item: "widget_1", revision: "rev_2" }, ["widget_2"], "widget_2"), { view: "studio", item: "widget_2" });
  assert.deepEqual(resolveStudioNavigationRoute({ view: "studio", item: "widget_1", revision: "rev_2" }, [], undefined), { view: "studio" });
  assert.deepEqual(routeForStudio({ view: "studio", session: "s1", studioLibrary: "search", revision: "orphan" }), { view: "studio", studioLibrary: "search" });
});

test("activity rail route memory preserves tasks, plugins and projects sub-routes while excluding settings", () => {
  const taskDetail = routeForScheduledTask({ session: "s1", split: "s2" }, "task-alpha");
  const restored = routeForActivityView(taskDetail);
  assert.deepEqual(restored, taskDetail);
  assert.deepEqual(routeFromScheduledTask(restored!), { session: "s1", split: "s2" });
  assert.deepEqual(routeForActivityView({ view: "tasks" }), { view: "tasks" });
  assert.deepEqual(routeForActivityView({ view: "plugins", plugin: "weather", project: "stale" }), { view: "plugins", plugin: "weather" });
  assert.deepEqual(routeForActivityView({ view: "plugins", catalogPlugin: "source:id" }), { view: "plugins", catalogPlugin: "source:id" });
  assert.deepEqual(routeForActivityView({ view: "projects", project: "workspace", task: "stale" }), { view: "projects", project: "workspace" });
  assert.equal(routeForActivityView({ view: "settings", section: "model" }), null);
  assert.equal(routeForActivityView({ session: "s1" }), null);
});

test("chat space route helper preserves plugins, tasks, projects and chat routes across space switches", () => {
  for (const route of [
    {},
    { draft: "1" },
    { session: "s1" },
    { view: "assistant" },
    { view: "plugins", plugin: "weather" },
    { view: "tasks", task: "task-alpha" },
    { view: "projects", project: "workspace" },
  ] satisfies AppSearch[]) {
    assert.equal(isChatSpaceRoute(route), true);
  }
  assert.equal(isChatSpaceRoute({ view: "studio" }), false);
  assert.equal(isChatSpaceRoute({ view: "settings" }), false);

  assert.deepEqual(routeForChatSpace({ view: "plugins", plugin: "weather", project: "stale" }), { view: "plugins", plugin: "weather" });
  assert.deepEqual(routeForChatSpace({ view: "plugins", catalogPlugin: "source:id", item: "stale" }), { view: "plugins", catalogPlugin: "source:id" });
  assert.deepEqual(routeForChatSpace({ view: "tasks", task: "task-alpha", session: "s1", split: "s2", plugin: "stale" }), {
    view: "tasks",
    task: "task-alpha",
    session: "s1",
    split: "s2",
  });
  assert.deepEqual(routeForChatSpace({ view: "projects", project: "workspace", task: "stale" }), { view: "projects", project: "workspace" });
  assert.deepEqual(routeForChatSpace({ view: "assistant", split: "s2", project: "stale" }), { view: "assistant", split: "s2" });
  assert.deepEqual(routeForChatSpace({ session: "s1", split: "s2", plugin: "stale" }), { session: "s1", split: "s2" });
  assert.deepEqual(routeForChatSpace({ session: "s1", split: "s1" }), { session: "s1" });
  assert.deepEqual(routeForChatSpace({ draft: "1", project: "p1", widgetDraft: "w1", task: "stale" }), {
    draft: "1",
    project: "p1",
    widgetDraft: "w1",
  });
  assert.deepEqual(routeForChatSpace({}), {});
  assert.equal(routeForChatSpace({ view: "studio", item: "widget_1" }), null);
  assert.equal(routeForChatSpace({ view: "settings", section: "model" }), null);
});
