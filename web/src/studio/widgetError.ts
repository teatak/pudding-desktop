import type { WidgetBuildResult, WidgetRun } from "@/contracts/widget";

// Dismiss individual attempts. Resolving one failure must not resurface
// the others on the next heartbeat, even if a new retry has identical text.
export function widgetActionFailure(run: WidgetRun | null, untitled: string, dismissed?: ReadonlySet<string>) {
  if (!run || run.status === "stopped") return null;
  const failures = [];
  for (const receipt of run.receipts) {
    if (receipt.delivery !== "request-action") continue;
    for (const delivery of receipt.deliveries) {
      if (!delivery.active || delivery.status !== "failed") continue;
      const member = run.participants.find(p => p.id === delivery.participantID);
      if (!member?.sessionID) continue;
      const id = JSON.stringify([run.id, receipt.seq, member.id, delivery.attempt]);
      if (dismissed?.has(id)) continue;
      failures.push({
        id,
        name: member.name.trim() || untitled,
        reason: delivery.error?.trim(),
      });
    }
  }
  if (!failures.length) return null;
  const names = [...new Set(failures.map(f => f.name))].join(", ");
  const details = failures.map(f => [f.name, f.reason].filter(Boolean).join(" · "));
  return {
    ids: failures.map(f => f.id),
    detail: failures.length === 1 ? details[0] : [names, ...details].join("\n"),
  };
}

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
