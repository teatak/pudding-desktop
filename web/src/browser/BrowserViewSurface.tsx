import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from "react";

import type { ElectronWebviewRuntimeHandle } from "./ElectronWebviewBrowser";
import { electronBrowserBridge, type BrowserViewBounds } from "./electronBridge";

type Props = {
  sessionID: string;
  tabID: string;
  requestID: string;
  covered: boolean;
  onReadyChange?: (ready: boolean) => void;
};

// Native views sit above the shell's DOM. Keep a non-interactive preview
// inside the shell for PiP, clipped transitions and overlapping shell menus.
const floatingContent = [
  "[data-app-floating-content]", "[data-slot$='dialog-overlay']", "[data-radix-popper-content-wrapper]",
  "[data-sidebar-drawer-layer]", "[data-studio-drag-shield]",
].join(",");

function overlapsShell(rect: DOMRect) {
  return Array.from(document.querySelectorAll(floatingContent)).some(element => {
    const other = element.getBoundingClientRect();
    return other.width > 0 && other.height > 0 && other.left < rect.right && other.right > rect.left
      && other.bottom > rect.top && other.top < rect.bottom;
  });
}

function geometry(node: HTMLElement): BrowserViewBounds {
  const { left, top } = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  return { left, top, width: parseFloat(style.width), height: parseFloat(style.height), visible: false };
}

export const BrowserViewSurface = forwardRef<ElectronWebviewRuntimeHandle, Props>(function BrowserViewSurface(
  { sessionID, tabID, requestID, covered, onReadyChange }, ref,
) {
  const surface = useRef<HTMLImageElement>(null);
  const contents = useRef<number | undefined>(undefined);
  const ready = () => Boolean(contents.current && surface.current?.isConnected);
  useImperativeHandle(ref, () => ({
    openDevTools: () => { void electronBrowserBridge()?.inspectView(requestID); },
    readyForCapture: ready,
    prepareForPresentation: async () => {
      const node = surface.current;
      const bridge = electronBrowserBridge();
      if (!node || !bridge) return false;
      if (!contents.current) return true;
      const { width, height } = geometry(node);
      return bridge.preparePresentation({ webContentsID: contents.current, width, height });
    },
  }), [requestID]);

  useLayoutEffect(() => {
    const node = surface.current;
    const host = node?.closest<HTMLElement>("[data-browser-runtime]");
    const bridge = electronBrowserBridge();
    if (!node || !host || !bridge || !requestID) return;
    let disposed = false;
    let previous = "";
    let frame = 0;
    let timer = 0;
    let previewing = false;
    let fetching = false;
    let imageURL = "";
    const preview = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const bytes = await bridge.previewView(requestID);
        if (disposed || !previewing || !bytes) return;
        const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
        node.src = url;
        if (imageURL) URL.revokeObjectURL(imageURL);
        imageURL = url;
      } catch (error) {
        if (!disposed) console.warn("[browser] preview failed", error);
      } finally {
        fetching = false;
        if (!disposed && previewing) timer = window.setTimeout(preview, 250);
      }
    };
    const overlays = new MutationObserver(schedule);
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(layout);
    }
    function layout() {
      frame = 0;
      if (disposed || !contents.current || !node || !host || !bridge) return;
      const bounds = geometry(node);
      if (!bounds.width || !bounds.height) return;
      const anchored = host.dataset.anchored === "true" && node.dataset.covered !== "true"
        && ["visible", "automation"].includes(host.dataset.presentation || "");
      const interactive = anchored && host.dataset.interactive === "true";
      const rect = node.getBoundingClientRect();
      const clip = host.getBoundingClientRect();
      bounds.visible = interactive && rect.width <= clip.width + 1 && rect.height <= clip.height + 1
        && !overlapsShell(rect);
      overlays.disconnect();
      if (interactive) overlays.observe(document.body, { childList: true, subtree: true });
      const signature = JSON.stringify(bounds);
      if (signature !== previous) {
        previous = signature;
        void bridge.layoutView({ requestID, geometry: bounds });
      }
      if (previewing !== (anchored && !bounds.visible)) {
        previewing = !previewing;
        if (previewing) void preview();
        else {
          window.clearTimeout(timer);
          node.removeAttribute("src");
          if (imageURL) URL.revokeObjectURL(imageURL);
          imageURL = "";
        }
      }
    }
    const changes = new MutationObserver(schedule);
    changes.observe(host, { attributes: true });
    changes.observe(node, { attributes: true, attributeFilter: ["data-covered"] });
    const sizes = new ResizeObserver(schedule);
    sizes.observe(node);
    const mount = async () => {
      const id = await bridge.mountView({ sessionID, tabID, requestID, geometry: geometry(node) });
      if (disposed || !id) return;
      contents.current = id;
      node.dataset.browserView = String(id);
      onReadyChange?.(true);
      schedule();
    };
    // Let the parent apply its layout first. A hidden window may not get
    // another animation frame until after the tab registration deadline.
    queueMicrotask(() => {
      if (!disposed) void mount().catch(error => { if (!disposed) console.warn("[browser] view registration failed", error); });
    });
    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      if (imageURL) URL.revokeObjectURL(imageURL);
      changes.disconnect();
      overlays.disconnect();
      sizes.disconnect();
      if (contents.current) void bridge.layoutView({ requestID, geometry: { ...geometry(node), visible: false } });
      contents.current = undefined;
      delete node.dataset.browserView;
      onReadyChange?.(false);
    };
  }, [sessionID, tabID, requestID, onReadyChange]);

  return <img ref={surface} data-browser-view="" data-covered={covered} alt="" className="block h-full w-full" />;
});
