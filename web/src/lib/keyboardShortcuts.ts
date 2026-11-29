// Use the local shell/browser, never the daemon's OS (Remote can cross platforms).
function usesMacShortcuts() {
  const shell = typeof document === "undefined" ? undefined : document.documentElement.dataset.shell;
  if (shell === "electron-mac") return true;
  if (shell === "electron-windows") return false;
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
}

// Keep display and aria-keyshortcuts together. Event handlers use
// isPrimaryModifier below so new shortcuts share the same platform decision.
export function primaryShortcut(key: string) {
  const mac = usesMacShortcuts();
  return {
    label: mac
      ? `⌘${key.length > 1 ? " " : ""}${key}`
      : `Ctrl${key.length > 1 ? " + " : "+"}${key}`,
    aria: `${mac ? "Meta" : "Control"}+${key}`,
  };
}

export function isPrimaryModifier(event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">) {
  return !event.altKey && (usesMacShortcuts() ? event.metaKey : event.ctrlKey);
}
