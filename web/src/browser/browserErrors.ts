import { APIError } from "@/api/client";
import { electronBrowserBridge, type ElectronBrowserRequest } from "@/browser/electronBridge";

export type BrowserOpenAttempt = {
  url: string;
};

export async function browserNavigationErrorHasPage(error: unknown, request: ElectronBrowserRequest): Promise<boolean> {
  const bridge = electronBrowserBridge();
  if (!bridge || !request.tabID) return false;
  try {
    // Read native state, not a React closure that may predate did-fail-load.
    const { tabs } = await bridge.listTabs({ sessionID: request.sessionID });
    const tab = tabs.find(tab => tab.sessionID === request.sessionID && tab.tabID === request.tabID);
    const code = tab?.loadError?.code;
    const message = error instanceof APIError ? `${error.code} ${error.message}`
      : error instanceof Error ? error.message : String(error || "");
    // An old error page must not hide a different failure (e.g. a broken bridge).
    return Boolean(tab && tab.status !== "lost" && !tab.loading && code && message.includes(code));
  } catch {
    return false;
  }
}

export function browserOpenErrorDescription(attempt: BrowserOpenAttempt | null, error: unknown): string {
  const lines: string[] = [];
  if (attempt?.url) {
    lines.push(`URL: ${attempt.url}`);
  }
  const message =
    error instanceof APIError
      ? `${error.status} ${error.code}`
      : error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "";
  if (message) {
    lines.push(`Error: ${message}`);
  }
  return lines.join("\n");
}
