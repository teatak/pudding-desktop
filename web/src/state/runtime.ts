import { isElectronShell } from "@/state/shell";

const RUNTIME_ID_HEADER = "X-Pudding-Runtime-ID";

// The native MCP binding targets this desktop profile across renderer reloads.
const runtimeID = typeof window !== "undefined" && window.puddingElectronDesktop?.widgetMCP
  ? desktopRuntimeID(window.localStorage)
  : createRuntimeID();

function desktopRuntimeID(storage: Storage) {
  const key = "pudding.desktop.runtimeID";
  const existing = storage.getItem(key);
  if (existing) return existing;
  const id = createRuntimeID();
  storage.setItem(key, id);
  return id;
}

export function getRuntimeID() {
  return runtimeID;
}

export function getRuntimeType() {
  return isElectronShell() ? "desktop" : "web";
}

export function runtimeRequestHeaders() {
  return { [RUNTIME_ID_HEADER]: getRuntimeID() };
}

function createRuntimeID() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `runtime_${crypto.randomUUID()}`;
  }
  return `runtime_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}
