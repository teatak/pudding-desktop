import type { WebviewTag } from "electron";

const zoomFactors = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

export function widgetPage(identity: string, sessionID: string, readyOnly = true): WebviewTag | undefined {
  return [...document.querySelectorAll<HTMLElement>("webview[data-widget-guest]")]
    .find((node) => node.dataset.widgetGuest === identity && node.dataset.sessionId === sessionID
      && (!readyOnly || node.dataset.widgetReady === "true")) as WebviewTag | undefined;
}

export function zoomWidgetPage(page: WebviewTag, action: "in" | "out" | "reset"): number {
  const target = nextZoomFactor(page.getZoomFactor(), action);
  page.setZoomFactor(target);
  return Math.round(target * 100);
}

export function nextZoomFactor(current: number, action: "in" | "out" | "reset"): number {
  return action === "in"
    ? zoomFactors.find((factor) => factor > current + 0.001) ?? zoomFactors.at(-1)!
    : action === "out"
      ? [...zoomFactors].reverse().find((factor) => factor < current - 0.001) ?? zoomFactors[0]
      : 1;
}
