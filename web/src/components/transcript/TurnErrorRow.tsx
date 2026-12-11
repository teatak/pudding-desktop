import { CircleAlert } from "@/components/icons";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n";
import { ToolHoverCopyButton } from "./CodeToolDetails";
import { TranscriptDisclosure } from "./TranscriptDisclosure";
import { useLocalDisclosure } from "./useLocalDisclosure";
import { formatDurationBetween } from "./time";
import type { TranscriptTurnVM } from "./types";

export type AntigravityWarning =
  | { kind: "output_retries"; retries: string }
  | { kind: "verification_required" }
  | { kind: "credits_low" };

export function parseAntigravityWarning(text: string): AntigravityWarning | null {
  const trimmed = text.trim();
  const retries = /^⚠\uFE0F?\s*agent executor error:\s*generating and executing:\s*A response attempt was discarded due to an unspecified provider stop reason\s+Output retries exhausted after (\d+) attempts?$/.exec(trimmed)?.[1];
  if (retries) return { kind: "output_retries", retries };
  if (/^⚠\uFE0F?\s*Verification Required(?:$|(?:[:：\-—]|\r?\n)[\s\S]*)$/i.test(trimmed)) {
    return { kind: "verification_required" };
  }
  if (/^⚠\uFE0F?\s*Your AI credits balance is too low to continue\.?(?:$|(?:[:：\-—]|\r?\n)[\s\S]*)$/i.test(trimmed)) {
    return { kind: "credits_low" };
  }
  return null;
}

function ErrorDetail({ text }: { text: string }) {
  const trimmed = text.trim();
  return (
    <div className="group/error-detail relative min-w-0 overflow-hidden rounded-lg border border-border/80 bg-muted/25 p-2 pr-8 dark:border-border dark:bg-muted/70">
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-muted-foreground">{trimmed}</pre>
      <ToolHoverCopyButton className="absolute top-1 right-1 group-hover/error-detail:opacity-100" text={trimmed} />
    </div>
  );
}

export function antigravityWarningTitle(warning: AntigravityWarning, t: (key: string) => string) {
  return warning.kind === "output_retries"
    ? t("transcript.errorAntigravityOutputRetries").replace("{count}", warning.retries)
    : warning.kind === "verification_required"
      ? t("transcript.errorAntigravityVerificationRequired")
      : t("transcript.errorAntigravityCreditsLow");
}

export function antigravityWarningToastMessage(warning: AntigravityWarning, t: (key: string) => string) {
  const title = antigravityWarningTitle(warning, t);
  if (warning.kind === "verification_required") {
    const hint = t("transcript.errorAntigravityVerificationRequiredHint");
    return hint ? `${title}\n${hint}` : title;
  }
  return title;
}

export function AntigravityWarningRow({ warning, text, defaultOpen, onOpenChange }: {
  warning: AntigravityWarning; text: string; defaultOpen: boolean; onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { open, handleToggle, handleSummaryClick, handleSummaryKeyDown } = useLocalDisclosure(defaultOpen, onOpenChange);
  const title = antigravityWarningTitle(warning, t);
  const hint = warning.kind === "verification_required"
    ? t("transcript.errorAntigravityVerificationRequiredHint")
    : undefined;
  return (
    <TranscriptDisclosure
      icon={<CircleAlert />}
      iconClassName="text-destructive/70"
      title={title}
      summary={open ? undefined : hint}
      open={open}
      summaryTabIndex={0}
      onToggle={handleToggle}
      onSummaryClick={handleSummaryClick}
      onSummaryKeyDown={handleSummaryKeyDown}
    >
      {hint ? <p className="mb-2 text-xs text-muted-foreground">{hint}</p> : null}
      <ErrorDetail text={text} />
    </TranscriptDisclosure>
  );
}

export function errorFromTurn(turn: TranscriptTurnVM) {
  const assistant = turn.sequence?.filter((item) => item.kind === "assistant").at(-1)?.assistant || turn.assistant;
  return assistant?.kind === "canonical" ? assistant.error
    : assistant?.kind === "live" && assistant.overlay.status === "failed" ? assistant.overlay.error
    : undefined;
}

export function TurnErrorRow({ turn, action }: { turn: TranscriptTurnVM; action?: ReactNode }) {
  const { locale, t } = useI18n();
  const error = errorFromTurn(turn) || "";
  const duration = turn.header?.startedAt && turn.header.endedAt
    ? formatDurationBetween(turn.header.startedAt, turn.header.endedAt, locale)
    : "";
  const status = error.match(/\bstatus\s+(\d{3})\b/i)?.[1];
  const outputLimited = error.startsWith("output_limit_exceeded:");
  const repeatedFailure = error.startsWith("repeated_tool_failure:");
  const summary = t(outputLimited ? "transcript.errorOutputLimit" : repeatedFailure ? "transcript.errorRepeatedToolFailure" : "transcript.errorRequestFailed");
  return (
    <div className="min-w-0" data-turn-error-row data-transcript-turn-id={turn.turnID}>
      <TranscriptDisclosure
        icon={<CircleAlert />}
        iconClassName="text-destructive/70"
        title={status ? `${summary} (${status})` : summary}
        summary={duration || undefined}
        action={action}
      >
        {outputLimited ? <p className="mb-2 text-xs text-muted-foreground">{t("transcript.errorOutputLimitHint")}</p> : null}
        {repeatedFailure ? <p className="mb-2 text-xs text-muted-foreground">{t("transcript.errorRepeatedToolFailureHint")}</p> : null}
        {error ? <ErrorDetail text={error} /> : null}
      </TranscriptDisclosure>
    </div>
  );
}
