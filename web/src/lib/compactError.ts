import { APIError } from "@/api/client";

export type CompactFailure = {
  code?: string;
  status?: number;
  detail?: string;
  message: string;
};

const errorKeys: Record<string, string> = {
  compact_unconfirmed: "composer.compactUnconfirmed",
  compact_empty: "composer.compactEmpty",
  compact_running: "composer.compactRunning",
  compact_history_changed: "composer.compactHistoryChanged",
  compact_not_reduced: "composer.compactNotReduced",
  compact_incomplete: "composer.compactIncomplete",
  compact_summary_empty: "composer.compactSummaryEmpty",
  context_budget_exceeded: "composer.compactContextBudgetExceeded",
  turn_running: "composer.turnRunning",
  no_model: "composer.noModel",
  provider_config: "composer.providerConfig",
};

export function compactErrorMessage(error: CompactFailure, t: (key: string) => string) {
  const key = error.code && Object.hasOwn(errorKeys, error.code) ? errorKeys[error.code] : undefined;
  const detail = error.detail?.trim();
  if (key) {
    const message = t(key);
    return detail && detail !== message ? `${message}\n${detail}` : message;
  }
  // Older in-memory runs retained the raw server error in code, but replaced
  // message with "Compact failed". Recover that cause without another request.
  return detail || error.code?.trim() || error.message.trim() || t("composer.compactFailed");
}

export function compactFailure(error: unknown, t: (key: string) => string): CompactFailure {
  const failure = error instanceof APIError
    ? { code: error.code, status: error.status, detail: error.detail, message: error.message }
    : { message: error instanceof Error ? error.message : typeof error === "string" ? error : "" };
  return { ...failure, message: compactErrorMessage(failure, t) };
}
