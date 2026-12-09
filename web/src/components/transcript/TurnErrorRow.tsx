import { CircleAlert } from "@/components/icons";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n";
import { ToolHoverCopyButton } from "./CodeToolDetails";
import { TranscriptDisclosure } from "./TranscriptDisclosure";
import { useLocalDisclosure } from "./useLocalDisclosure";
import { formatDurationBetween } from "./time";
import type { TranscriptTurnVM } from "./types";

export function antigravityOutputRetries(text: string) {
  return /^⚠\uFE0F?\s*agent executor error:\s*generating and executing:\s*A response attempt was discarded due to an unspecified provider stop reason\s+Output retries exhausted after (\d+) attempts?$/.exec(text.trim())?.[1];
}

export function antigravityVerificationRequired(text: string) {
  return /^⚠\uFE0F?\s*Verification Required(?:$|(?:[:：\-—]|\r?\n)[\s\S]*)$/i.test(text.trim());
}

function ErrorDetail({ text }: { text: string }) {
  return (
    <div className="group/error-detail relative min-w-0 overflow-hidden rounded-md border border-border/50 bg-muted/20 p-2 pr-8">
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-muted-foreground">{text}</pre>
      <ToolHoverCopyButton className="absolute top-1 right-1 group-hover/error-detail:opacity-100" text={text} />
    </div>
  );
}

export function AntigravityOutputError({ text, retries, defaultOpen, onOpenChange }: {
  text: string; retries: string; defaultOpen: boolean; onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { open, handleToggle, handleSummaryClick, handleSummaryKeyDown } = useLocalDisclosure(defaultOpen, onOpenChange);
  return (
    <TranscriptDisclosure
      icon={<CircleAlert />}
      iconClassName="text-destructive/70"
      title={t("transcript.errorAntigravityOutputRetries").replace("{count}", retries)}
      open={open}
      summaryTabIndex={0}
      onToggle={handleToggle}
      onSummaryClick={handleSummaryClick}
      onSummaryKeyDown={handleSummaryKeyDown}
    >
      <ErrorDetail text={text} />
    </TranscriptDisclosure>
  );
}

export function AntigravityVerificationError({ text, defaultOpen, onOpenChange }: {
  text: string; defaultOpen: boolean; onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { open, handleToggle, handleSummaryClick, handleSummaryKeyDown } = useLocalDisclosure(defaultOpen, onOpenChange);
  const hint = t("transcript.errorAntigravityVerificationRequiredHint");
  return (
    <TranscriptDisclosure
      icon={<CircleAlert />}
      iconClassName="text-destructive/70"
      title={t("transcript.errorAntigravityVerificationRequired")}
      summary={open ? undefined : hint}
      open={open}
      summaryTabIndex={0}
      onToggle={handleToggle}
      onSummaryClick={handleSummaryClick}
      onSummaryKeyDown={handleSummaryKeyDown}
    >
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>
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
