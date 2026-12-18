import { hasAPIAuthentication } from "@/state/apiTransport";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { getSessionUsage, type SessionUsage } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AppPopoverContent as PopoverContent } from "@/components/AppPopover";
import { AppTooltip } from "@/components/AppTooltip";
import { ChevronDown, ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { formatModelLabel } from "@/lib/model";
import { cn } from "@/lib/utils";
import { resolveModelDisplayName, useModelDisplayNameStore } from "@/state/modelDisplayNameStore";

type ContextUsageRingProps = {
  token: string;
  sessionID: string;
};

const lastUsageLabels = { request: "usage.lastRequest", turn: "usage.lastTurnTotal" } as const;
const roleUsageLabels = { planner: "picker.planner", executor: "picker.executor" } as const;

type UsageTokens = NonNullable<SessionUsage["lastTurnUsage"]>;
type RoleUsage = NonNullable<SessionUsage["lastTurnRoleUsage"]>[number];

export function ContextUsageRing({ token, sessionID }: ContextUsageRingProps) {
  const { t } = useI18n();
  const usageQuery = useQuery({
    queryKey: queryKeys.sessionUsage(sessionID),
    queryFn: () => getSessionUsage(token, sessionID),
    enabled: Boolean(hasAPIAuthentication(token) && sessionID),
    staleTime: 5_000,
  });
  const usage = usageQuery.data;
  // Older daemons only return the component estimates and agent occupancy.
  const hasEstimate = Boolean(usage && (usage.contextSource
    ? usage.contextSource === "estimate"
    : usage.messageEstimatedTokens + usage.promptOverheadEstimatedTokens > 0));
  const contextTokens = usage?.contextUsedTokens !== undefined ? usage.contextUsedTokens
    : usage && !hasEstimate && (usage.contextWindow > 0 || usage.contextEstimatedTokens > 0) ? usage.contextEstimatedTokens : null;
  const contextPercent = usage && contextTokens !== null && usage.contextWindow > 0
    ? Math.min(100, (contextTokens / usage.contextWindow) * 100)
    : usage?.contextUsageRatio != null ? usage.contextUsageRatio * 100 : null;
  const tone = (contextPercent ?? 0) >= 95 ? "danger" : (contextPercent ?? 0) >= 80 ? "warning" : "ok";

  return (
    <Popover onOpenChange={(open) => { if (open) void usageQuery.refetch(); }}>
      <PopoverTrigger asChild>
        <Button
          aria-label={t("usage.contextWindow")}
          className="pudding-composer-context-usage relative rounded-full text-muted-foreground"
          size="icon"
          type="button"
          variant="ghost"
        >
          <Ring percent={contextPercent ?? 0} tone={tone} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-(--radix-popover-content-available-height) w-68 max-w-(--radix-popover-content-available-width) gap-0 overflow-y-auto overscroll-contain p-0 text-xs"
        side="top"
        sideOffset={10}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {usage ? (
          <UsagePanel
            contextPercent={contextPercent}
            contextTokens={contextTokens}
            hasEstimate={hasEstimate}
            tone={tone}
            usage={usage}
          />
        ) : (
          <EmptyPanel loading={usageQuery.isLoading} />
        )}
      </PopoverContent>
    </Popover>
  );
}

function UsagePanel({
  contextPercent,
  contextTokens,
  hasEstimate,
  tone,
  usage,
}: {
  contextPercent: number | null;
  contextTokens: number | null;
  hasEstimate: boolean;
  tone: "ok" | "warning" | "danger";
  usage: SessionUsage;
}) {
  const { locale, t } = useI18n();
  const last = usage.lastTurnUsage === undefined ? {
    inputUncachedTokens: usage.lastInputUncachedTokens,
    inputCachedTokens: usage.lastInputCachedTokens,
    cacheCreationTokens: usage.lastCacheCreationTokens,
    outputContentTokens: usage.lastOutputContentTokens,
    outputReasoningTokens: usage.lastOutputReasoningTokens,
  } : usage.lastTurnUsage;
  const lastTotal = last ? inputTokens(last) + outputTokens(last) : null;
  // Some agents report occupancy alone and return placeholder zero totals.
  const ratioOnly = usage.contextUsageRatio != null && contextTokens === null && usage.contextWindow === 0;
  const lastLabel = usage.lastTurnUsage !== undefined ? "usage.lastTurnTotal"
    : usage.lastUsageScope ? lastUsageLabels[usage.lastUsageScope] : "usage.lastReported";
  const compactPercent =
    usage.contextWindow > 0 && usage.autoCompactThresholdTokens > 0
      ? Math.min(100, (usage.autoCompactThresholdTokens / usage.contextWindow) * 100)
      : 0;
  const compactValue = `${formatTokens(usage.autoCompactThresholdTokens, locale)} · ${formatNumber(compactPercent, locale, 1)}%`;
  return (
    <div>
      <div className="space-y-2 px-3 py-2.5">
        <SectionHeader>{t("usage.contextWindow")}</SectionHeader>
        {ratioOnly && contextPercent !== null ? (
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium text-muted-foreground">{t("usage.contextUsed")}</span>
            <span className="text-base font-semibold tabular-nums">
              {contextPercent > 0 && contextPercent < 0.1 ? "<0.1" : formatNumber(contextPercent, locale, 1)}%
            </span>
          </div>
        ) : contextTokens !== null || usage.contextWindow > 0 ? (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">{t("usage.contextUsed")}</span>
              <span className="truncate text-base font-semibold text-foreground">
                {contextTokens !== null ? <TokenValue value={contextTokens} /> : "--"} / {usage.contextWindow > 0 ? <TokenValue value={usage.contextWindow} /> : "--"}
              </span>
            </div>
            {contextPercent !== null && <div className="text-right text-xs font-medium tabular-nums text-muted-foreground">{contextPercent > 0 && contextPercent < 1 ? "<1" : formatNumber(contextPercent, locale)}%</div>}
          </div>
        ) : (
          <p className="text-muted-foreground">{t("usage.unavailable")}</p>
        )}
        <div
          aria-label={t("usage.contextUsed")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={contextPercent ?? undefined}
          className="relative h-1.5 overflow-hidden rounded-full bg-foreground/10"
          role="progressbar"
        >
          {contextPercent !== null && (
            <div
              className={cn("absolute inset-y-0 left-0 rounded-full", progressClass(tone))}
              style={{ width: `${contextPercent}%` }}
            />
          )}
          {compactPercent > 0 ? (
            <div
              aria-label={`${t("usage.autoCompactThreshold")} ${compactValue}`}
              className="absolute inset-y-[-2px] w-px bg-foreground/45"
              style={{ left: `${compactPercent}%` }}
            />
          ) : null}
        </div>
        <div className="space-y-0.5 empty:hidden">
          {hasEstimate ? (
            <CollapsibleUsageGroup label={t("usage.nextEstimate")} value={usage.contextEstimatedTokens}>
              {usage.inputCalibrationSamples > 0 ? (
                <>
                  <UsageRow label={t("usage.rawEstimate")} value={usage.contextRawEstimatedTokens} muted indent />
                  <UsageRow
                    formattedValue={`${usage.inputCalibrationFactor.toFixed(2)}×`}
                    label={t("usage.calibrationFactor")}
                    value={usage.inputCalibrationFactor}
                    muted
                    indent
                  />
                </>
              ) : null}
              <UsageRow label={t("usage.conversationHistory")} value={usage.messageEstimatedTokens} muted indent />
              <UsageRow label={t("usage.systemPrompt")} value={usage.systemPromptEstimatedTokens} muted indent />
              <UsageRow label={t("usage.toolsSchema")} value={usage.toolsSchemaEstimatedTokens} muted indent />
            </CollapsibleUsageGroup>
          ) : null}
          {usage.autoCompactThresholdTokens > 0 ? (
            <dl>
              <UsageRow
                formattedValue={<><TokenValue value={usage.autoCompactThresholdTokens} /> · {formatNumber(compactPercent, locale, 1)}%</>}
                label={t("usage.autoCompactThreshold")}
                value={usage.autoCompactThresholdTokens}
              />
            </dl>
          ) : null}
        </div>
      </div>
      {usage.lastTurnRoleUsage?.length ? (
        usage.lastTurnRoleUsage.map(role => <RoleUsageSection key={role.role} turnTotal={lastTotal} usage={role} />)
      ) : (
        <UsageSection label={t(lastLabel)} tokens={ratioOnly && !lastTotal ? null : last}
          notReportedLabel={ratioOnly ? t("usage.modelNotReported") : undefined} />
      )}
      <UsageSection label={t("usage.sessionCumulative")} notReportedLabel={t("usage.modelNotReported")}
        tokens={ratioOnly && !usage.cumulativeTotalTokens ? null : {
        inputUncachedTokens: usage.cumulativeInputUncachedTokens,
        inputCachedTokens: usage.cumulativeInputCachedTokens,
        cacheCreationTokens: usage.cumulativeCacheCreationTokens,
        outputContentTokens: usage.cumulativeOutputContentTokens,
        outputReasoningTokens: usage.cumulativeOutputReasoningTokens,
      }} />
    </div>
  );
}

function UsageSection({ label, modelName, notReportedLabel, tokens, turnTotal }: {
  label: string;
  modelName?: string;
  notReportedLabel?: string;
  tokens: UsageTokens | null;
  turnTotal?: number | null;
}) {
  const { locale, t } = useI18n();
  const input = tokens ? inputTokens(tokens) : 0;
  const output = tokens ? outputTokens(tokens) : 0;
  const total = tokens ? input + output : null;
  const share = total !== null && turnTotal !== undefined ? formatUsageShare(total, turnTotal, locale) : undefined;
  return (
    <section aria-description={modelName} aria-label={label} className="border-t px-3 py-2.5">
      <SectionHeader className="mb-1.5" share={share} value={total}>
        {modelName ? <AppTooltip content={modelName} side="top"><span>{label}</span></AppTooltip> : label}
      </SectionHeader>
      {tokens ? (
        <div className="space-y-0.5">
          <CollapsibleUsageGroup label={t("usage.inputTotal")} value={input} subtle>
            <InputUsageDetails tokens={tokens} />
          </CollapsibleUsageGroup>
          <CollapsibleUsageGroup label={t("usage.outputTotal")} value={output} subtle>
            <OutputUsageDetails tokens={tokens} />
          </CollapsibleUsageGroup>
        </div>
      ) : (
        <p className="text-muted-foreground">{notReportedLabel ?? t("usage.notReported")}</p>
      )}
    </section>
  );
}

function RoleUsageSection({ turnTotal, usage }: { turnTotal: number | null; usage: RoleUsage }) {
  const { locale, t } = useI18n();
  const { role, model, tokens } = usage;
  const displayName = useModelDisplayNameStore(state => resolveModelDisplayName(state.byKey, usage.provider, model));
  if (role === "other") {
    if (!tokens) return null;
    const input = inputTokens(tokens);
    const output = outputTokens(tokens);
    const total = input + output;
    const share = formatUsageShare(total, turnTotal, locale);
    return (
      <div className="px-3 pb-2.5">
        <CollapsibleUsageGroup label={`${t("usage.otherUsage")} ${share}`} value={total} subtle>
          <UsageRow label={t("usage.inputTotal")} value={input} indent />
          <InputUsageDetails tokens={tokens} />
          <UsageRow label={t("usage.outputTotal")} value={output} indent />
          <OutputUsageDetails tokens={tokens} />
        </CollapsibleUsageGroup>
      </div>
    );
  }
  return (
    <UsageSection
      label={t("usage.roleLastTurnTotal", { role: t(roleUsageLabels[role]) })}
      modelName={model ? formatModelLabel(model, displayName) : undefined}
      notReportedLabel={t("usage.modelNotReported")}
      tokens={tokens}
      turnTotal={turnTotal}
    />
  );
}

function InputUsageDetails({ tokens }: { tokens: UsageTokens }) {
  const { t } = useI18n();
  return (
    <>
      <UsageRow label={t("usage.cacheMiss")} value={tokens.inputUncachedTokens} muted indent />
      {tokens.cacheCreationTokens > 0 && <UsageRow label={t("usage.cacheWrite")} value={tokens.cacheCreationTokens} muted indent />}
      <UsageRow label={t("usage.cacheHit")} value={tokens.inputCachedTokens} muted indent />
    </>
  );
}

function OutputUsageDetails({ tokens }: { tokens: UsageTokens }) {
  const { t } = useI18n();
  return (
    <>
      <UsageRow label={t("usage.outputContent")} value={tokens.outputContentTokens} muted indent />
      <UsageRow label={t("usage.outputReasoning")} value={tokens.outputReasoningTokens} muted indent />
    </>
  );
}

function inputTokens(tokens: UsageTokens) {
  return tokens.inputUncachedTokens + tokens.inputCachedTokens + tokens.cacheCreationTokens;
}

function outputTokens(tokens: UsageTokens) {
  return tokens.outputContentTokens + tokens.outputReasoningTokens;
}

function formatUsageShare(value: number, total: number | null, locale: string) {
  if (!total) return "—";
  const share = value / total;
  const percent = new Intl.NumberFormat(locale, { style: "percent" });
  if (share > 0 && share < 0.01) return `<${percent.format(0.01)}`;
  if (share > 0.99 && share < 1) return `>${percent.format(0.99)}`;
  return percent.format(share);
}

function EmptyPanel({ loading }: { loading: boolean }) {
  const { t } = useI18n();
  return <div className="p-3 text-xs text-muted-foreground">{loading ? t("common.loading") : t("usage.unavailable")}</div>;
}

function SectionHeader({ children, className, share, value }: {
  children: ReactNode;
  className?: string;
  share?: string;
  value?: number | null;
}) {
  return (
    <h3 className={cn("grid min-h-6 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-sm font-semibold text-foreground", className)}>
      <span>
        {children}
        {share !== undefined && (
          <>
            {" "}
            <span className="ml-1 whitespace-nowrap text-xs font-medium tabular-nums text-muted-foreground">{share}</span>
          </>
        )}
      </span>
      {value !== undefined && <span className="text-right tabular-nums">{value === null ? "--" : <TokenValue value={value} />}</span>}
    </h3>
  );
}

function CollapsibleUsageGroup({ children, label, subtle = false, value }: {
  children: ReactNode;
  label: string;
  subtle?: boolean;
  value: number;
}) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className="space-y-0.5">
      <button
        aria-expanded={open}
        className={cn(
          "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-sm text-left leading-[18px] hover:text-foreground",
          subtle && "text-foreground/70",
        )}
        type="button"
        onClick={() => setOpen(current => !current)}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <span className="truncate">{label}</span>
          <Chevron aria-hidden="true" className="ml-1 size-3 shrink-0 text-muted-foreground" />
        </span>
        <span className={cn("text-right font-medium tabular-nums", subtle ? "text-foreground/70" : "text-foreground/90")}>
          <TokenValue value={value} />
        </span>
      </button>
      {open && <dl className="space-y-0.5">{children}</dl>}
    </div>
  );
}

function UsageRow({
  formattedValue,
  icon,
  indent = false,
  label,
  labelMuted = false,
  muted = false,
  subtle = false,
  value,
}: {
  formattedValue?: ReactNode;
  icon?: ReactNode;
  indent?: boolean;
  label: string;
  labelMuted?: boolean;
  muted?: boolean;
  subtle?: boolean;
  value: number;
}) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 leading-[18px]", subtle && "text-foreground/70", muted && "text-muted-foreground")}>
      <dt className={cn("flex min-w-0 items-center gap-1.5 truncate", indent && "pl-3", labelMuted && "text-muted-foreground")}>
        {icon}
        <span className="truncate">{label}</span>
      </dt>
      <dd className={cn("text-right font-medium tabular-nums", muted ? "text-muted-foreground" : subtle ? "text-foreground/70" : "text-foreground/90")}>
        {formattedValue ?? <TokenValue value={value} />}
      </dd>
    </div>
  );
}

function TokenValue({ value }: { value: number }) {
  const { locale, t } = useI18n();
  if (Math.abs(value) < 1_000) return <span>{formatTokens(value, locale)}</span>;
  const exact = t("usage.exactTokens", { count: value.toLocaleString(locale) });
  return (
    <AppTooltip content={exact} side="top">
      <span>
        <span aria-hidden="true">{formatTokens(value, locale)}</span>
        <span className="sr-only">{exact}</span>
      </span>
    </AppTooltip>
  );
}

function Ring({ percent, tone }: { percent: number; tone: "ok" | "warning" | "danger" }) {
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.min(100, percent) / 100) * circumference;
  return (
    <svg aria-hidden="true" className="size-4 -rotate-90" viewBox="0 0 24 24">
      <circle className="stroke-muted-foreground/30" cx="12" cy="12" fill="none" r={radius} strokeWidth="2.4" />
      <circle
        className={cn("transition-[stroke-dashoffset]", strokeClass(tone))}
        cx="12"
        cy="12"
        fill="none"
        r={radius}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
        strokeWidth="2.4"
      />
    </svg>
  );
}

function strokeClass(tone: "ok" | "warning" | "danger") {
  if (tone === "danger") {
    return "stroke-destructive";
  }
  if (tone === "warning") {
    return "stroke-amber-500";
  }
  return "stroke-muted-foreground";
}

function progressClass(tone: "ok" | "warning" | "danger") {
  if (tone === "danger") {
    return "bg-destructive";
  }
  if (tone === "warning") {
    return "bg-amber-500";
  }
  return "bg-emerald-500";
}

function formatNumber(value: number, locale: string, maximumFractionDigits = 0) {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits,
    useGrouping: !locale.startsWith("zh"),
  }).format(value);
}

function formatTokens(value: number, locale: string) {
  const abs = Math.abs(value);
  const units = [
    { divisor: 1_000_000_000, suffix: "B" },
    { divisor: 1_000_000, suffix: "M" },
    { divisor: 1_000, suffix: "K" },
  ];
  for (const unit of units) {
    if (abs >= unit.divisor) {
      const scaled = value / unit.divisor;
      const scaledAbs = Math.abs(scaled);
      const maximumFractionDigits = scaledAbs >= 100 ? 0 : scaledAbs >= 10 ? 1 : 2;
      return `${formatNumber(scaled, locale, maximumFractionDigits)}${unit.suffix}`;
    }
  }
  return formatNumber(value, locale);
}
