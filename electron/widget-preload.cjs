const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("puddingClipboard", {
  writeText: text => ipcRenderer.invoke("pudding:widget:clipboard-write", text),
});
contextBridge.exposeInMainWorld("puddingNotifications", {
  show: input => ipcRenderer.invoke("pudding:widget:notifications:show", input),
  getPermission: () => ipcRenderer.invoke("pudding:widget:notifications:permission"),
  requestPermission: () => ipcRenderer.invoke("pudding:widget:notifications:request-permission"),
});

// Install before document.write runs author code. Cancelling at window capture
// prevents execCommand/copy handlers from bypassing the native permission gate.
const copySelectedText = event => {
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.isTrusted) return;
  const input = document.activeElement;
  const isInput = input && (input.tagName === "TEXTAREA" || input.tagName === "INPUT") && input.selectionStart !== null;
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const original = isInput ? { value: input.value, start: input.selectionStart, end: input.selectionEnd } : null;
  const text = isInput
    ? input.value.slice(input.selectionStart, input.selectionEnd)
    : selection?.toString() || "";
  ipcRenderer.invoke("pudding:widget:clipboard-write", text).then(() => {
    if (event.type !== "cut") return;
    if (original && input.isConnected && input.value === original.value && input.selectionStart === original.start && input.selectionEnd === original.end) {
      input.setRangeText("", original.start, original.end, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (!original && input?.isContentEditable && range?.toString() === text && selection?.toString() === text) {
      range.deleteContents();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }).catch(error => {
    if (!String(error.message).includes("permission_denied: clipboard.write"))
      ipcRenderer.sendToHost("pudding:widget:clipboard-error", "failed");
  });
};

// The generated page runs directly in this sandboxed guest. Only its dedicated
// port crosses the isolated preload boundary; it never receives Electron APIs.
let initialized = false;
let port;
let visible = false;
ipcRenderer.on("pudding:widget:initialize", (_event, html) => {
  if (initialized || typeof html !== "string") return;
  initialized = true;
  document.open();
  // The host owns this document's lifecycle. Author document.open/write would
  // erase isolated-world listeners as well as the runtime connection. Lock the
  // author-world entry points before its bundle runs; preload keeps its own DOM
  // prototypes. CSP already forbids child frames and new windows are denied.
  contextBridge.executeInMainWorld({ func: () => {
    for (const name of ["open", "write", "writeln"]) {
      Object.defineProperty(Document.prototype, name, {
        value: () => { throw new DOMException("Widget document replacement is not supported", "NotSupportedError"); },
        writable: false, configurable: false,
      });
    }
  } });
  window.addEventListener("copy", copySelectedText, true);
  window.addEventListener("cut", copySelectedText, true);
  document.write(html);
  document.close();
  const clearSelection = () => ipcRenderer.sendToHost("pudding:widget:selection", null);
  const reportSelection = () => {
    const selection = window.getSelection();
    if (!visible || !selection?.rangeCount || selection.isCollapsed) return clearSelection();
    const text = selection.toString();
    if (!text.trim() || text.length > 50000) return clearSelection();
    const rects = [...selection.getRangeAt(0).getClientRects()];
    const rect = rects.filter((rect) => rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight).at(-1);
    if (!rect) return clearSelection();
    ipcRenderer.sendToHost("pudding:widget:selection", {
      text, x: Math.max(0, rect.left), y: Math.min(innerHeight, rect.bottom),
      viewportWidth: innerWidth, viewportHeight: innerHeight,
    });
  };
  // Only a real user selection exposes the host action. Widget scripts cannot
  // open a composer or choose its resource/session identity through the SDK.
  document.addEventListener("pointerup", (event) => {
    if (event.isTrusted && event.button === 0) setTimeout(reportSelection, 0);
  }, true);
  document.addEventListener("keyup", (event) => {
    if (event.isTrusted && (event.shiftKey || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a"))) reportSelection();
  }, true);
  document.addEventListener("pointerdown", (event) => {
    clearSelection();
    if (visible && event.isTrusted) ipcRenderer.sendToHost("pudding:widget:interaction");
  }, true);
  document.addEventListener("scroll", clearSelection, true);
  document.addEventListener("selectionchange", () => {
    if (window.getSelection()?.isCollapsed) clearSelection();
  });
  document.addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    if (visible) ipcRenderer.sendToHost("pudding:widget:interaction");
    if (event.key === "Escape") {
      clearSelection();
      ipcRenderer.sendToHost("pudding:widget:shortcut", "Escape");
      return;
    }
    if ((!event.metaKey && !event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== "f" && key !== "p") return;
    event.preventDefault();
    ipcRenderer.sendToHost("pudding:widget:shortcut", key);
  }, true);
  const handleAnchorClick = (event) => {
    if (!event.isTrusted) return;
    let anchor = null;
    if (typeof event.composedPath === "function") {
      for (const node of event.composedPath()) {
        if (node instanceof HTMLAnchorElement || (node && node.nodeType === 1 && node.tagName && node.tagName.toLowerCase() === "a")) {
          anchor = node;
          break;
        }
      }
    }
    if (!anchor && event.target) {
      const el = event.target.nodeType === 1 ? event.target : event.target.parentElement;
      if (el && typeof el.closest === "function") {
        anchor = el.closest("a");
      }
    }
    if (!anchor) return;
    const rawHref = anchor.getAttribute("href") || "";
    if (rawHref.startsWith("#") || rawHref.startsWith("javascript:")) return;
    const href = anchor.href || rawHref;
    if (/^(https?:|mailto:)/i.test(href)) {
      event.preventDefault();
      event.stopPropagation();
      ipcRenderer.sendToHost("pudding:widget:open-url", href);
    }
  };
  document.addEventListener("click", handleAnchorClick, true);
  document.addEventListener("auxclick", handleAnchorClick, true);
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = (message) => ipcRenderer.sendToHost("pudding:widget:message", message.data);
  port.start();
  window.postMessage({ type: "pudding-widget-connect", visible }, "*", [channel.port2]);
  ipcRenderer.sendToHost("pudding:widget:ready");
});
ipcRenderer.on("pudding:widget:message", (_event, message) => {
  if (message?.type === "visibility") visible = Boolean(message.visible);
  port?.postMessage(message);
});
