// Mounted-runtime observations are ephemeral diagnostics, never business state.
export type RuntimeInspection = {
  text: string;
  controls: { role: string; name: string }[];
  errors: string[];
  layout: { viewportWidth: number; viewportHeight: number; documentWidth: number; horizontalOverflow: boolean };
  requests: { operationID?: string; method: string; status: string }[];
  screenshot?: string;
  screenshotError?: string;
};
export type WidgetRuntimeState = {
  itemID: string;
  revisionHash: string;
  sessionID: string;
  targetID?: string;
  runID?: string;
  status: "initializing" | "ready" | "failed";
  visible: boolean;
  interactive: boolean;
  message?: string;
};
type RuntimeLifecycle = {
  state: () => { targetID: string; runID?: string; interactive: boolean; error?: string };
  reload: () => void;
};
type WidgetInspector = {
  identity: string;
  inspect: () => Promise<RuntimeInspection>;
  visible: () => boolean;
  ready: () => boolean;
  sessionID: string;
  lifecycle?: RuntimeLifecycle;
};
const inspectors = new Set<WidgetInspector>();
const listeners = new Set<() => void>();
export function retryWidgetQueries(itemID: string, revisionHash: string, sessionID: string) {
  window.dispatchEvent(new CustomEvent("pudding:widget:retry-queries", { detail: { itemID, revisionHash, sessionID } }));
}
export function notifyWidgetInspectorReady() {
  for (const listener of listeners) listener();
}
export function registerWidgetInspector(
  identity: string,
  inspect: () => Promise<RuntimeInspection>,
  visible: () => boolean,
  ready: () => boolean = () => true,
  sessionID = "library",
  lifecycle?: RuntimeLifecycle,
) {
  const entry = { identity, inspect, visible, ready, sessionID, lifecycle };
  inspectors.add(entry);
  notifyWidgetInspectorReady();
  return () => { inspectors.delete(entry); notifyWidgetInspectorReady(); };
}

export function listWidgetRuntimes(): WidgetRuntimeState[] {
  return [...inspectors].flatMap(entry => {
    if (!entry.lifecycle) return [];
    const [itemID, revisionHash] = entry.identity.split(":");
    const { error, ...state } = entry.lifecycle.state();
    return [{ itemID, revisionHash, sessionID: entry.sessionID, ...state,
      visible: entry.visible(), status: error ? "failed" as const : entry.ready() ? "ready" as const : "initializing" as const,
      ...(error ? { message: error } : {}),
    }];
  });
}

export function reloadWidgetRuntime(itemID: string, revisionHash: string, sessionID: string): boolean {
  const entry = [...inspectors].find(entry => entry.identity.startsWith(`${itemID}:${revisionHash}:`) && entry.sessionID === sessionID);
  if (!entry?.lifecycle) return false;
  entry.lifecycle.reload();
  return true;
}

// Registration and connection can lag React's page selection. Wait for that
// exact page, and report an unfinished mount instead of claiming it is ready.
export function waitForWidgetRuntime(itemID: string, revisionHash: string, sessionID: string, waitMS = 10000, interactive = false): Promise<WidgetRuntimeState> {
  const snapshot = (): WidgetRuntimeState => listWidgetRuntimes().find(entry =>
    entry.itemID === itemID && entry.revisionHash === revisionHash && entry.sessionID === sessionID,
  ) ?? { itemID, revisionHash, sessionID, status: "initializing", visible: false, interactive: false };
  return new Promise(resolve => {
    const finish = (state: WidgetRuntimeState) => { clearTimeout(timer); listeners.delete(check); resolve(state); };
    const check = () => { const state = snapshot(); if (state.status === "failed" || (state.status === "ready" && (!interactive || state.interactive))) finish(state); };
    const timer = setTimeout(() => finish(snapshot()), waitMS);
    listeners.add(check);
    check();
  });
}
export async function inspectWidget(id: string, hash: string, waitMS = 0, sessionID?: string) {
  const matches = (entry: WidgetInspector) =>
    entry.identity.startsWith(`${id}:${hash}:`) && entry.visible() && (!sessionID || entry.sessionID === sessionID);
  // A revoked interaction target may still answer read-only diagnostics. Fail
  // early only when initialization or the renderer connection itself failed.
  const failure = () => [...inspectors].filter(entry => matches(entry) && !entry.ready()).map(entry => entry.lifecycle?.state().error).find(Boolean);
  const find = () => [...inspectors].find((entry) =>
    matches(entry) && entry.ready(),
  );
  const initialError = failure();
  if (initialError) throw new Error(initialError);
  let entry = find();
  if (!entry && waitMS > 0) {
    entry = await new Promise<ReturnType<typeof find>>((resolve, reject) => {
      const check = () => {
        const error = failure();
        if (error) { clearTimeout(timer); listeners.delete(check); reject(new Error(error)); return; }
        const found = find();
        if (!found) return;
        clearTimeout(timer);
        listeners.delete(check);
        resolve(found);
      };
      const timer = setTimeout(() => { listeners.delete(check); resolve(undefined); }, waitMS);
      listeners.add(check);
      check();
    });
  }
  if (!entry)
    throw new Error(
      "Open the exact widget revision before inspecting its runtime",
    );
  return entry.inspect();
}
