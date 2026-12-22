import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

const STORAGE_KEY = "pudding.workspace.ui.v7";
// 并排布局的对话最小宽度；浮动小窗的尺寸由 conversationLayout 管理。
export const minimumChatPaneWidth = 380;
export type WorkspacePresentation = "hidden" | "standard" | "focused";

export type WorkspaceContentTabKey = `browser:${string}` | `studio:${string}` | `child:${string}` | `task:${string}`;
export type WorkspaceTopTabKey = "library" | "project" | WorkspaceContentTabKey;
export type WorkspaceStartTarget = Exclude<WorkspaceTopTabKey, "library">;
export type WorkspaceTabKey = WorkspaceTopTabKey | `file:${string}`;
export type WorkspaceSelection = WorkspaceTopTabKey;
export type WorkspaceProjectUIState = { activeTab: "project" | `file:${string}`; tabOrder: WorkspaceTabKey[] };
export type WorkspaceSessionUIState = {
  activeTab: WorkspaceSelection;
  presentation: WorkspacePresentation;
  tabOrder: WorkspaceTopTabKey[];
  closedStudioTabs: Record<string, string>;
  project: WorkspaceProjectUIState;
};
const DEFAULT_SESSION_STATE: WorkspaceSessionUIState = {
  activeTab: "library", presentation: "hidden", tabOrder: [], closedStudioTabs: {},
  project: { activeTab: "project", tabOrder: [] },
};
const workspaceStore = createStore(() => ({ sessions: readSessionStates(), activeSessionID: "" }));
// Closed URLs can contain private query strings. Never put them in persisted workspace UI.
type ClosedBrowserTab = { url: string; position: number };
const closedBrowserTabs = new Map<string, ClosedBrowserTab[]>();

export function rememberClosedBrowserTab(sessionID: string, tabID: string, url: string) {
  const position = getWorkspaceSessionUI(sessionID).tabOrder.indexOf(browserWorkspaceTabKey(tabID));
  const entries = closedBrowserTabs.get(sessionID) || [];
  entries.push({ url, position });
  if (entries.length > 10) entries.shift();
  closedBrowserTabs.set(sessionID, entries);
}

export function lastClosedBrowserTab(sessionID: string) {
  return closedBrowserTabs.get(sessionID)?.at(-1);
}

export function finishBrowserTabRestore(sessionID: string, entry: ClosedBrowserTab, tabID: string) {
  const entries = closedBrowserTabs.get(sessionID);
  if (entries) closedBrowserTabs.set(sessionID, entries.filter(item => item !== entry));
  if (entry.position < 0) return;
  const key = browserWorkspaceTabKey(tabID);
  const order = getWorkspaceSessionUI(sessionID).tabOrder.filter(item => item !== key);
  order.splice(entry.position, 0, key);
  setWorkspaceTabOrder(sessionID, order);
}
const openListeners = new Set<(sessionID: string) => void>();
// Explicit resource opens can leave a content-only surface for its conversation.
// Background tab updates never request navigation.
export function subscribeWorkspaceOpen(listener: (sessionID: string) => void) {
  openListeners.add(listener);
  return () => { openListeners.delete(listener); };
}
function notifyWorkspaceOpen(sessionID: string) {
  if (sessionID) openListeners.forEach(listener => listener(sessionID));
}

export function getWorkspaceSessionUI(sessionID: string): WorkspaceSessionUIState {
  return workspaceStore.getState().sessions[sessionID] || DEFAULT_SESSION_STATE;
}
export function discardWorkspaceSession(sessionID: string) {
  closedBrowserTabs.delete(sessionID);
  workspaceStore.setState(state => {
    const sessions = { ...state.sessions };
    delete sessions[sessionID];
    return { sessions, activeSessionID: state.activeSessionID === sessionID ? "" : state.activeSessionID };
  });
  persistSessionStates();
}
export function replaceWorkspaceSessionUI(sessionID: string, next: WorkspaceSessionUIState) {
  // A new tab is created only when its page is actually shown. Hidden workspaces
  // can have no tabs at all, including after closing the last one.
  if (next.presentation !== "hidden" && next.activeTab === "library" && !next.tabOrder.includes("library")) {
    next = { ...next, tabOrder: [...next.tabOrder, "library"] };
  }
  const current = getWorkspaceSessionUI(sessionID);
  if (!sessionID || sameSessionState(current, next)) return;
  workspaceStore.setState((state) => {
    return { sessions: { ...state.sessions, [sessionID]: next } };
  });
  persistSessionStates();
}
export function updateWorkspaceSessionUI(sessionID: string, update: (current: WorkspaceSessionUIState) => WorkspaceSessionUIState) {
  if (sessionID) replaceWorkspaceSessionUI(sessionID, update(getWorkspaceSessionUI(sessionID)));
}
export function setWorkspacePresentation(sessionID: string, presentation: WorkspacePresentation) {
  if (!sessionID) return;
  if (presentation === "hidden" && getWorkspaceSessionUI(sessionID).presentation === "focused") return;
  if (presentation !== "hidden") workspaceStore.setState({ activeSessionID: sessionID });
  updateWorkspaceSessionUI(sessionID, (current) => ({ ...current, presentation }));
}
export function setWorkspaceOpen(sessionID: string, open: boolean) {
  const current = getWorkspaceSessionUI(sessionID).presentation;
  setWorkspacePresentation(sessionID, open ? (current === "hidden" ? "standard" : current) : "hidden");
  if (open) notifyWorkspaceOpen(sessionID);
}
export function openWorkspaceView(sessionID: string, activeTab: "project" | "library") {
  if (!sessionID) return;
  workspaceStore.setState({ activeSessionID: sessionID });
  updateWorkspaceSessionUI(sessionID, (current) => ({
    ...current, activeTab,
    tabOrder: current.tabOrder.includes(activeTab) ? current.tabOrder : [...current.tabOrder, activeTab],
    presentation: current.presentation === "hidden" ? "standard" : current.presentation,
  }));
  notifyWorkspaceOpen(sessionID);
}
export function setWorkspaceActiveTab(sessionID: string, tab: WorkspaceTabKey) {
  if (!sessionID) return;
  workspaceStore.setState({ activeSessionID: sessionID });
  updateWorkspaceSessionUI(sessionID, (current) => {
    if (isProjectTab(tab)) return { ...current, activeTab: "project", tabOrder: current.tabOrder.includes("project") ? current.tabOrder : [...current.tabOrder, "project"], project: { ...current.project, activeTab: tab } };
    const closedStudioTabs = { ...current.closedStudioTabs };
    delete closedStudioTabs[tab];
    return { ...current, activeTab: tab, closedStudioTabs, tabOrder: current.tabOrder.includes(tab) ? current.tabOrder : [...current.tabOrder, tab] };
  });
}
export function openWorkspaceTab(sessionID: string, activeTab: WorkspaceTabKey) {
  setWorkspaceActiveTab(sessionID, activeTab);
  setWorkspaceOpen(sessionID, true);
}
export function replaceWorkspaceStartTab(
  sessionID: string,
  source: "library" | `browser:${string}`,
  target: WorkspaceStartTarget,
  alreadyOpen?: boolean,
) {
  updateWorkspaceSessionUI(sessionID, (current) => {
    if (!current.tabOrder.includes(source)) return current;
    // Only a new destination consumes the start tab. The host can announce
    // a newly created tab before the open request finishes.
    const reuse = alreadyOpen ?? (!target.startsWith("browser:") && current.tabOrder.includes(target));
    const tabOrder = reuse && current.tabOrder.includes(target)
      ? current.tabOrder
      : current.tabOrder.filter(key => key !== target).map(key => key === source ? target : key);
    const closedStudioTabs = { ...current.closedStudioTabs };
    delete closedStudioTabs[target];
    return {
      ...current, tabOrder, closedStudioTabs,
      activeTab: current.activeTab === source ? target : current.activeTab,
    };
  });
}
export function setWorkspaceTabOrder(sessionID: string, tabOrder: WorkspaceTabKey[]) {
  updateWorkspaceSessionUI(sessionID, (current) => ({ ...current, tabOrder: uniqueTabKeys(tabOrder.filter(isTopTab)) }));
}
function nextSelection(current: WorkspaceSessionUIState, available: readonly WorkspaceTopTabKey[]): WorkspaceSelection {
  if (available.includes(current.activeTab)) return current.activeTab;
  const index = current.tabOrder.indexOf(current.activeTab);
  if (index < 0 && current.activeTab === "library") return "library";
  return current.tabOrder.slice(index + 1).find((key) => available.includes(key))
    || current.tabOrder.slice(0, index).reverse().find((key) => available.includes(key))
    || available[0]
    || "library";
}
function nextProjectTab(current: WorkspaceProjectUIState, available: readonly WorkspaceTabKey[]): "project" | `file:${string}` {
  if (current.activeTab === "project" || available.includes(current.activeTab)) return current.activeTab;
  const index = current.tabOrder.indexOf(current.activeTab);
  const neighbour = index >= 0
    ? current.tabOrder.slice(index + 1).find((key) => available.includes(key))
      || current.tabOrder.slice(0, index).reverse().find((key) => available.includes(key))
    : undefined;
  const next = neighbour || available[0];
  return next && next.startsWith("file:") ? next as `file:${string}` : "project";
}
export function reconcileWorkspaceTabs(sessionID: string, kind: "project" | "browser" | "task", availableTabs: WorkspaceTabKey[]) {
  updateWorkspaceSessionUI(sessionID, (current) => {
    if (kind === "project") {
      const tabOrder = mergeWorkspaceTabOrder(current.project.tabOrder, availableTabs.filter((key) => key.startsWith("file:")));
      return { ...current, project: { tabOrder, activeTab: nextProjectTab(current.project, tabOrder) } };
    }
    if (kind === "task") {
      // Task definitions only validate open detail references; creating a task does not open its tab.
      const available = new Set(availableTabs);
      const tabOrder = current.tabOrder.filter((key) => !key.startsWith("task:") || available.has(key));
      return { ...current, tabOrder, activeTab: nextSelection(current, tabOrder) };
    }
    const available = [...current.tabOrder.filter((key) => !key.startsWith("browser:")), ...availableTabs.filter((key): key is WorkspaceContentTabKey => key.startsWith("browser:"))];
    const tabOrder = mergeWorkspaceTabOrder(current.tabOrder, available);
    return { ...current, tabOrder, activeTab: nextSelection(current, tabOrder) };
  });
}
// Canonical visible=false items seed closed state once; reopening/closing belongs to local UI.
export function resolveStudioTabs(current: WorkspaceSessionUIState, items: readonly { id: string; visible: boolean; updatedAt: string }[]): WorkspaceSessionUIState {
  const keys = items.map((item) => studioWorkspaceTabKey(item.id));
  const closedStudioTabs = Object.fromEntries(Object.entries(current.closedStudioTabs).filter(([key]) => keys.includes(key as WorkspaceContentTabKey)));
  for (const item of items) {
    const key = studioWorkspaceTabKey(item.id);
    if (!item.visible && !current.tabOrder.includes(key) && current.activeTab !== key && !closedStudioTabs[key]) closedStudioTabs[key] = item.updatedAt;
  }
  const available = [...current.tabOrder.filter((key) => !key.startsWith("studio:")), ...keys.filter((key) => !closedStudioTabs[key])];
  const tabOrder = mergeWorkspaceTabOrder(current.tabOrder, available);
  return { ...current, closedStudioTabs, tabOrder, activeTab: nextSelection(current, tabOrder) };
}
export function closeWorkspaceTab(sessionID: string, closingTab: WorkspaceTabKey) {
  closeWorkspaceTabs(sessionID, [closingTab]);
}
export function closeWorkspaceTabs(sessionID: string, closingTabs: WorkspaceTabKey[]) {
  updateWorkspaceSessionUI(sessionID, (current) => {
    const closing = new Set(closingTabs);
    const tabOrder = current.tabOrder.filter((key) => !closing.has(key));
    const projectTabOrder = current.project.tabOrder.filter((key) => !closing.has(key));
    const closedAt = new Date().toISOString();
    const lastTabClosed = current.tabOrder.length > 0 && tabOrder.length === 0;
    return { ...current, tabOrder, activeTab: nextSelection(current, tabOrder),
      presentation: lastTabClosed ? "hidden" : current.presentation,
      project: { activeTab: closing.has(current.project.activeTab) ? nextProjectTab(current.project, projectTabOrder) : current.project.activeTab, tabOrder: projectTabOrder },
      closedStudioTabs: { ...current.closedStudioTabs, ...Object.fromEntries(current.tabOrder.filter((key) => closing.has(key) && key.startsWith("studio:")).map((key) => [key, closedAt])) },
    };
  });
}
export function useWorkspaceSessionUI(sessionID: string) {
  return useStore(workspaceStore, (state) => state.sessions[sessionID] || DEFAULT_SESSION_STATE);
}
export function useWorkspacePresentation(sessionID: string | undefined) {
  return useStore(workspaceStore, (state) => (sessionID && state.sessions[sessionID]?.presentation) || "hidden");
}
export function useWorkspaceOpen(sessionID: string | undefined) { return useWorkspacePresentation(sessionID) !== "hidden"; }
export function useWorkspaceActiveTab(sessionID: string) {
  return useStore(workspaceStore, (state) => (state.sessions[sessionID] || DEFAULT_SESSION_STATE).activeTab);
}
export function useWorkspaceTabOrder(sessionID: string) {
  return useStore(workspaceStore, (state) => (state.sessions[sessionID] || DEFAULT_SESSION_STATE).tabOrder);
}
export function useActiveWorkspaceSessionID(primarySessionID: string | undefined, secondarySessionID?: string) {
  return useStore(workspaceStore, (state) => {
    const { activeSessionID, sessions } = state;
    if (activeSessionID && (activeSessionID === primarySessionID || activeSessionID === secondarySessionID)) return activeSessionID;
    if (primarySessionID && sessions[primarySessionID] && sessions[primarySessionID].presentation !== "hidden") return primarySessionID;
    if (secondarySessionID && sessions[secondarySessionID] && sessions[secondarySessionID].presentation !== "hidden") return secondarySessionID;
    return primarySessionID || secondarySessionID || "";
  });
}
export function mergeWorkspaceTabOrder<T extends WorkspaceTabKey>(saved: readonly WorkspaceTabKey[] | undefined, availableIDs: readonly T[]): T[] {
  const available = new Set<WorkspaceTabKey>(availableIDs);
  return uniqueTabKeys([...(saved || []).filter((id): id is T => available.has(id)), ...availableIDs]);
}
export function browserWorkspaceTabKey(tabID: string): `browser:${string}` { return `browser:${tabID}`; }
export function childWorkspaceTabKey(sessionID: string): WorkspaceContentTabKey { return `child:${sessionID}`; }
export function scheduledTaskWorkspaceTabKey(taskID: string): WorkspaceContentTabKey { return `task:${taskID}`; }
export function studioWorkspaceTabKey(mountID: string): WorkspaceContentTabKey { return `studio:${mountID}`; }
export function fileWorkspaceTabKey(previewID: string): `file:${string}` { return `file:${previewID}`; }
export function workspaceTabResourceID(tab: string | null, kind: "browser" | "studio" | "file" | "child" | "task") {
  const prefix = `${kind}:`;
  return tab?.startsWith(prefix) ? tab.slice(prefix.length) : undefined;
}
function sameSessionState(left: WorkspaceSessionUIState, right: WorkspaceSessionUIState) {
  return left.presentation === right.presentation && left.activeTab === right.activeTab && sameOrder(left.tabOrder, right.tabOrder)
    && left.project.activeTab === right.project.activeTab && sameOrder(left.project.tabOrder, right.project.tabOrder)
    && Object.keys(left.closedStudioTabs).length === Object.keys(right.closedStudioTabs).length
    && Object.entries(left.closedStudioTabs).every(([key, date]) => right.closedStudioTabs[key] === date);
}
function sameOrder(left: readonly string[], right: readonly string[]) { return left.length === right.length && left.every((value, index) => value === right[index]); }
function uniqueTabKeys<T extends WorkspaceTabKey>(values: readonly T[]): T[] { return [...new Set(values)]; }
function isTopTab(value: unknown): value is WorkspaceTopTabKey { return value === "library" || value === "project" || isContentTab(value); }
function isContentTab(value: unknown): value is WorkspaceContentTabKey { return typeof value === "string" && /^(browser|studio|child|task):.+/.test(value); }
function isProjectTab(value: unknown): value is "project" | `file:${string}` { return value === "project" || (typeof value === "string" && /^file:.+/.test(value)); }
function isWorkspaceTabKey(value: unknown): value is WorkspaceTabKey { return isTopTab(value) || isProjectTab(value); }
function parseRecord(key: string): Record<string, unknown> {
  try { const parsed: unknown = JSON.parse(localStorage.getItem(key) || "{}"); return asRecord(parsed); } catch { return {}; }
}
function asRecord(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function tabKeys(value: unknown): WorkspaceTabKey[] { return Array.isArray(value) ? uniqueTabKeys(value.filter(isWorkspaceTabKey)) : []; }
// Reads a persisted session, dropping anything that is not a known tab or date.
export function parseWorkspaceSession(record: Record<string, unknown>): WorkspaceSessionUIState {
  const project = asRecord(record.project);
  const closedStudioTabs = Object.fromEntries(Object.entries(asRecord(record.closedStudioTabs)).filter(([key, date]) => key.startsWith("studio:") && typeof date === "string" && Number.isFinite(Date.parse(date)))) as Record<string, string>;
  const activeTab = record.activeTab === "library" || isContentTab(record.activeTab) ? record.activeTab : isProjectTab(record.activeTab) ? "project" : "library";
  const tabOrder = tabKeys(record.tabOrder).filter(isTopTab).filter((key) => !closedStudioTabs[key]);
  const presentation = record.presentation === "focused" || record.presentation === "standard" ? record.presentation : "hidden";
  if ((activeTab !== "library" || presentation !== "hidden") && !tabOrder.includes(activeTab)) { delete closedStudioTabs[activeTab]; tabOrder.push(activeTab); }
  return { activeTab, tabOrder, closedStudioTabs, presentation,
    project: { activeTab: isProjectTab(project.activeTab) ? project.activeTab : "project", tabOrder: tabKeys(project.tabOrder).filter((key) => key.startsWith("file:")) },
  };
}
function readSessionStates(): Record<string, WorkspaceSessionUIState> {
  if (typeof localStorage === "undefined") return {};
  return Object.fromEntries(Object.entries(parseRecord(STORAGE_KEY)).flatMap(([id, value]) => value && typeof value === "object" ? [[id, parseWorkspaceSession(asRecord(value))]] : []));
}

function persistSessionStates() { localStorage.setItem(STORAGE_KEY, JSON.stringify(workspaceStore.getState().sessions)); }
