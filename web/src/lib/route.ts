import { z } from "zod";

// 路由 search 参数形状,与 main.tsx 的 validateSearch 保持同步。
// TanStack Router 的函数式 search 更新器把 prev 推导成含父路由 `{}` 的
// 联合类型,各更新器先用此类型收窄再操作。
export type AppSearch = {
  session?: string;
  draft?: string;
  widgetDraft?: string;
  // 新对话所属的项目；项目页（view=projects）里是选中的项目。
  project?: string;
  split?: string;
  view?: "plugins" | "projects" | "tasks" | "studio" | "settings" | "assistant";
  // 设置页（view=settings）的分区；没有时是通用设置。
  section?: SettingsSectionID;
  item?: string;
  revision?: string;
  widgetLibrary?: string;
  studioLibrary?: "all" | "search";
  task?: string;
  // 插件页的选中项：plugin 为内置/已安装插件，catalogPlugin 为可安装目录里的插件；都没有时显示可安装目录。
  plugin?: string;
  catalogPlugin?: string;
};

export const settingsSectionIDs = [
  "dialogue",
  "model",
  "agents",
  "voice",
  "skills",
  "tools",
  "permissions",
  "remote",
  "browser",
  "usage",
  "archives",
  "advanced",
  "about",
] as const;

const optionalSearchString = z.string().optional().catch(undefined);

export const appSearchSchema = z.object({
  session: optionalSearchString, draft: optionalSearchString, widgetDraft: optionalSearchString,
  project: optionalSearchString, split: optionalSearchString,
  view: z.enum(["plugins", "projects", "tasks", "studio", "settings", "assistant"]).optional().catch(undefined),
  section: z.enum(settingsSectionIDs).optional().catch(undefined),
  task: optionalSearchString, item: optionalSearchString, revision: optionalSearchString,
  widgetLibrary: optionalSearchString,
  studioLibrary: z.enum(["all", "search"]).optional().catch(undefined),
  plugin: optionalSearchString, catalogPlugin: optionalSearchString,
});

export type SettingsSectionID = (typeof settingsSectionIDs)[number];

export function isSettingsSectionID(value: unknown): value is SettingsSectionID {
  return settingsSectionIDs.includes(value as SettingsSectionID);
}

// 打开设置页的某个分区；不传分区时是通用设置。
export function routeForSettings(section?: SettingsSectionID): AppSearch {
  return section && section !== "dialogue" ? { view: "settings", section } : { view: "settings" };
}

// Every conversation entry point may know only its session ID. Resolve the
// fixed assistant centrally, without taking over pages that carry a source
// session (for example scheduled-task details).
export function routeForAssistantSession(search: AppSearch, assistantSessionID?: string): AppSearch {
  if (!assistantSessionID || (search.view && search.view !== "assistant")) return search;
  const primary = search.view === "assistant" || search.session === assistantSessionID;
  if (!primary && search.split !== assistantSessionID) return search;
  const split = primary ? search.split : search.session;
  const next: AppSearch = { view: "assistant", ...(split && split !== assistantSessionID ? { split } : {}) };
  return Object.keys(search).every(key => search[key as keyof AppSearch] === next[key as keyof AppSearch])
    && search.view === next.view && search.split === next.split ? search : next;
}

export function routeForScheduledTask(search: AppSearch, taskID: string): AppSearch {
  return {
    view: "tasks",
    task: taskID,
    ...(search.session ? { session: search.session, ...(search.split ? { split: search.split } : {}) } : {}),
  };
}

export function routeFromScheduledTask(search: AppSearch): AppSearch {
  return search.session
    ? { session: search.session, ...(search.split ? { split: search.split } : {}) }
    : { view: "tasks" };
}

export type RememberedActivityView = "studio" | "tasks" | "plugins" | "projects";

// 保留 Studio 路由允许的字段，避免切回时带上其他页面的参数。
export function routeForStudio(route: Record<string, unknown>): AppSearch {
  const item = routeValue(route.item);
  const revision = item ? routeValue(route.revision) : undefined;
  const widgetLibrary = routeValue(route.widgetLibrary);
  const studioLibrary = route.studioLibrary === "all" || route.studioLibrary === "search" ? route.studioLibrary : undefined;
  return {
    view: "studio",
    ...(item ? { item } : {}),
    ...(revision ? { revision } : {}),
    ...(widgetLibrary ? { widgetLibrary } : {}),
    ...(studioLibrary ? { studioLibrary } : {}),
  };
}

// 保留左侧图标栏各模块（Studio、定时任务、插件、项目）切页记忆所需的路由字段；设置页不记忆。
export function routeForActivityView(route: Record<string, unknown>): AppSearch | null {
  if (route.view === "studio") {
    return routeForStudio(route);
  }
  if (route.view === "tasks") {
    const task = routeValue(route.task);
    return task
      ? routeForScheduledTask({ session: routeValue(route.session), split: routeValue(route.split) }, task)
      : { view: "tasks" };
  }
  if (route.view === "plugins") {
    const plugin = routeValue(route.plugin);
    const catalogPlugin = routeValue(route.catalogPlugin);
    return {
      view: "plugins",
      ...(plugin ? { plugin } : {}),
      ...(catalogPlugin ? { catalogPlugin } : {}),
    };
  }
  if (route.view === "projects") {
    const project = routeValue(route.project);
    return { view: "projects", ...(project ? { project } : {}) };
  }
  return null;
}

// 属于顶部「对话」总 Tab 的一级空间页面（会话、新对话、小布以及归并到对话侧栏的插件、定时任务、项目）。
export function isChatSpaceRoute(route: Pick<AppSearch, "view">): boolean {
  return route.view !== "studio" && route.view !== "settings";
}

// 规范化「对话」总 Tab 切离时需记忆的一级空间路由，保留插件、定时任务与项目等子视图状态。
export function routeForChatSpace(route: Record<string, unknown>): AppSearch | null {
  if (route.view === "studio" || route.view === "settings") {
    return null;
  }
  if (route.view === "tasks" || route.view === "plugins" || route.view === "projects") {
    return routeForActivityView(route);
  }
  if (route.view === "assistant") {
    const split = routeValue(route.split);
    return { view: "assistant", ...(split ? { split } : {}) };
  }
  if (!route.view) {
    const session = routeValue(route.session);
    if (session) {
      const split = routeValue(route.split);
      return split && split !== session ? { session, split } : { session };
    }
    if (route.draft === "1") {
      const project = routeValue(route.project);
      const widgetDraft = routeValue(route.widgetDraft);
      return { draft: "1", ...(project ? { project } : {}), ...(widgetDraft ? { widgetDraft } : {}) };
    }
    return {};
  }
  return null;
}

// 切回 Studio 时优先恢复上次停留的 Studio 页面；仅当尚未访问过 Studio 或所选内容已被关闭/删除时，回退到最近打开的标签。
export function resolveStudioNavigationRoute(
  lastRoute: AppSearch | null | undefined,
  tabs: readonly string[],
  lastSelectedID?: string,
): AppSearch {
  const normalized = lastRoute ? routeForStudio(lastRoute) : null;
  if (normalized && (!normalized.item || tabs.includes(normalized.item))) {
    return normalized;
  }
  return lastSelectedID ? { view: "studio", item: lastSelectedID } : { view: "studio" };
}

export function routeForNewChat(
  search: AppSearch,
  projectID?: string,
): AppSearch {
  const next: AppSearch = { ...search, draft: "1" };
  delete next.session;
  delete next.split;
  delete next.view;
  delete next.task;
  delete next.item;
  delete next.widgetDraft;
  delete next.revision;
  delete next.widgetLibrary;
  delete next.studioLibrary;
  delete next.plugin;
  delete next.catalogPlugin;
  delete next.section;
  if (projectID) {
    next.project = projectID;
  } else {
    delete next.project;
  }
  return next;
}

export function routeAfterSessionArchive(
  search: AppSearch,
  archived: { id: string; projectID?: string },
): AppSearch {
  const next = { ...search };
  if (next.split === archived.id) {
    delete next.split;
  }
  if (next.session !== archived.id) {
    return next;
  }
  return routeForNewChat(next, archived.projectID);
}

const lastRouteStorageKey = "pudding.lastRoute.v1";
const appRouteKeys = ["session", "draft", "widgetDraft", "project", "split", "view", "section", "task", "item", "revision", "plugin", "catalogPlugin", "widgetLibrary", "studioLibrary"] as const;

export function restoreInitialAppRoute() {
  const current = normalizeAppRoute(Object.fromEntries(new URL(window.location.href).searchParams));
  if (current) {
    return;
  }
  const saved = readLastAppRoute();
  if (!saved) {
    return;
  }
  const url = new URL(window.location.href);
  appRouteKeys.forEach((key) => url.searchParams.delete(key));
  Object.entries(saved).forEach(([key, value]) => {
    if (value) {
      url.searchParams.set(key, value);
    }
  });
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

export function saveLastAppRoute(search: AppSearch) {
  const normalized = normalizeAppRoute(search);
  if (!normalized) {
    return;
  }
  try {
    const next = JSON.stringify(normalized);
    if (window.localStorage.getItem(lastRouteStorageKey) !== next) {
      window.localStorage.setItem(lastRouteStorageKey, next);
    }
  } catch {
    // localStorage 不可用时继续使用当前路由,不影响应用启动。
  }
}

function readLastAppRoute() {
  try {
    return normalizeAppRoute(JSON.parse(window.localStorage.getItem(lastRouteStorageKey) || "null"));
  } catch {
    return null;
  }
}

function normalizeAppRoute(value: unknown): AppSearch | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const route = value as Record<string, unknown>;
  if (route.view === "assistant") {
    const split = routeValue(route.split);
    return { view: "assistant", ...(split ? { split } : {}) };
  }
  if (route.view === "studio") {
    return routeForStudio(route);
  }
  if (route.view === "tasks" || route.view === "plugins" || route.view === "projects") {
    return routeForActivityView(route);
  }
  if (route.view === "settings") {
    return routeForSettings(isSettingsSectionID(route.section) ? route.section : undefined);
  }
  const session = routeValue(route.session);
  if (session) {
    const split = routeValue(route.split);
    return split && split !== session ? { session, split } : { session };
  }
  if (route.draft === "1") {
    const project = routeValue(route.project);
    const widgetDraft = routeValue(route.widgetDraft);
    return { draft: "1", ...(project ? { project } : {}), ...(widgetDraft ? { widgetDraft } : {}) };
  }
  return null;
}

function routeValue(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized && normalized.length <= 512 ? normalized : undefined;
}
