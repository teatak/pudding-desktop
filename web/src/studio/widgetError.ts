import type { WidgetBuildResult } from "@/contracts/widget";

export function isClipboardWriteRefusal(detail: string) {
  const firstLine = detail.trim().split(/[\r\n]/, 1)[0];
  return /(?:^|:\s*)permission_denied: clipboard\.write$/.test(firstLine) ||
    /^NotAllowedError: Failed to execute '(?:write|writeText)' on 'Clipboard': Write permission denied\.$/.test(firstLine);
}

export function widgetErrorSummary(detail: string) {
  let text = detail.trim();
  // Validation failures can be serialized as JSON; a bracket is not a useful summary.
  if (text.startsWith("[") || text.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(text);
      const first = Array.isArray(parsed) ? parsed[0] : parsed;
      if (first && typeof first === "object" && typeof first.message === "string") text = first.message;
    } catch { /* Plain text errors keep their original first line. */ }
  }
  const firstLine = text.split(/[\r\n]/, 1)[0]?.trim() ?? "";
  return firstLine.length > 160 ? firstLine.slice(0, 159) + "…" : firstLine;
}

export function widgetBuildErrorDetails(result: Pick<WidgetBuildResult, "diagnostics">) {
  return result.diagnostics.map(d => `${d.file || ""}${d.line ? `:${d.line}` : ""} ${d.message}`.trim()).join("\n");
}

export function isWidgetSDKError(error: unknown) {
  return !!error && typeof error === "object" &&
    (("code" in error && error.code === "widget_sdk_incompatible") ||
      ("message" in error && typeof error.message === "string" && error.message.includes("widget_sdk_incompatible")));
}
