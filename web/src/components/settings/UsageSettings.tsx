import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RefreshCw, X } from "@/components/icons";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Rectangle,
  XAxis,
  YAxis,
  type BarShapeProps,
  type TooltipContentProps,
  type TooltipValueType,
} from "recharts";

import { getDailyUsage, type DailyUsageStat } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { BrandIcon } from "@/components/BrandIcons";
import { Spinner } from "@/components/Spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { useI18n } from "@/i18n";
import { formatModelLabel } from "@/lib/model";
import {
  MODEL_SERIES_COLORS,
  OTHER_MODEL_COLOR,
  TOP_MODEL_SERIES_LIMIT,
  aggregateUsageByModel,
  buildDisplayNameByModel,
  buildModelChartData,
  filterDaysByModel,
  hasAnyModelBreakdown,
  parseUsageDate,
  summarizeDailyUsage,
  usageMonthKey,
  type ModelChartDatum,
  type ModelUsageSummary,
  type UsagePeriod,
  type UsageSummary,
} from "@/lib/usageStats";
import { cn } from "@/lib/utils";
import { providerBrandForModel } from "@/provider/presets";
import { useModelDisplayNameStore } from "@/state/modelDisplayNameStore";

import { SETTINGS_CONTENT_CLASS, SettingsSection } from "./shared";

const USAGE_QUERY_DAYS = 370;
const USAGE_SUMMARY_DAYS = 365;
const MODEL_BREAKDOWN_COLLAPSED_LIMIT = 8;

type ChartGroupMode = "type" | "model";

export function UsageSettings({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [period, setPeriod] = useState<UsagePeriod>("days");
  const [chartGroup, setChartGroup] = useState<ChartGroupMode>("type");
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const byKey = useModelDisplayNameStore((state) => state.byKey);
  const { profiles } = useModelCatalog(token, true);
  const displayNameByModel = useMemo(() => buildDisplayNameByModel(byKey, profiles), [byKey, profiles]);

  const usageQuery = useQuery({
    queryKey: queryKeys.usageDaily(USAGE_QUERY_DAYS),
    queryFn: () => getDailyUsage(token, USAGE_QUERY_DAYS),
    enabled: Boolean(token),
    refetchOnMount: "always",
  });
  const days = usageQuery.data?.days || [];
  const hasModels = useMemo(() => hasAnyModelBreakdown(days), [days]);

  const resolveModelLabel = useMemo(
    () => (model: string) => {
      if (!model) {
        return t("settings.usage.unknownModel");
      }
      return formatModelLabel(model, displayNameByModel.get(model));
    },
    [displayNameByModel, t],
  );

  const filteredDays = useMemo(() => filterDaysByModel(days, selectedModel), [days, selectedModel]);
  const totalSummary = useMemo(() => summarizeDailyUsage(days.slice(-USAGE_SUMMARY_DAYS)), [days]);
  const overviewSummary = useMemo(
    () => (selectedModel === null ? totalSummary : summarizeDailyUsage(filteredDays.slice(-USAGE_SUMMARY_DAYS))),
    [filteredDays, selectedModel, totalSummary],
  );
  const dailyTypeChartData = useMemo(() => dailyUsageChartData(filteredDays, locale), [filteredDays, locale]);
  const monthlyTypeChartData = useMemo(() => monthlyUsageChartData(filteredDays, locale), [filteredDays, locale]);
  const modelChart = useMemo(
    () =>
      buildModelChartData({
        days,
        locale,
        otherLabel: t("settings.usage.otherModels"),
        period,
        resolveLabel: resolveModelLabel,
      }),
    [days, locale, period, resolveModelLabel, t],
  );
  const modelBreakdown = useMemo(() => aggregateUsageByModel(days, period), [days, period]);
  const hasUsage = totalSummary.requestCount > 0 || totalSummary.totalTokens > 0;
  const effectiveChartGroup: ChartGroupMode = selectedModel === null && hasModels ? chartGroup : "type";

  return (
    <div className={cn(SETTINGS_CONTENT_CLASS, "gap-6")}>
      <section className="grid min-w-0 gap-5">
        {usageQuery.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{t("settings.usage.loadFailed")}</span>
              <Button
                disabled={usageQuery.isFetching}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => void usageQuery.refetch()}
              >
                {usageQuery.isFetching ? <Spinner /> : <RefreshCw />}
                {t("common.refresh")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {usageQuery.isLoading && !usageQuery.data ? <UsageSkeleton /> : null}
        {usageQuery.data && hasUsage ? (
          <>
            <UsageOverview
              locale={locale}
              resolveModelLabel={resolveModelLabel}
              selectedModel={selectedModel}
              summary={overviewSummary}
              t={t}
              onClearModel={() => setSelectedModel(null)}
            />
            <UsageBarChartCard
              chartGroup={effectiveChartGroup}
              dailyData={dailyTypeChartData}
              hasModels={hasModels}
              locale={locale}
              modelChart={modelChart}
              monthlyData={monthlyTypeChartData}
              period={period}
              selectedModel={selectedModel}
              t={t}
              onChartGroupChange={setChartGroup}
              onPeriodChange={setPeriod}
            />
            {hasModels ? (
              <UsageModelBreakdownCard
                locale={locale}
                models={modelBreakdown}
                resolveModelLabel={resolveModelLabel}
                selectedModel={selectedModel}
                t={t}
                onSelectModel={(model) => setSelectedModel((current) => (current === model ? null : model))}
              />
            ) : null}
          </>
        ) : null}
        {usageQuery.data && !hasUsage ? (
          <div className="rounded-xl border border-dashed px-4 py-12 text-center text-sm text-muted-foreground">
            {t("settings.usage.noData")}
          </div>
        ) : null}
      </section>
    </div>
  );
}

type Translate = (key: string, params?: Record<string, string | number>) => string;
type UsageMetricData = { detail?: string; label: string; value: string };

function UsageModelIcon({ displayName, model }: { displayName?: string; model: string }) {
  const brand = providerBrandForModel(model) || providerBrandForModel(displayName);
  if (!brand) {
    return (
      <span className="grid size-4 shrink-0 place-items-center rounded-[5px] bg-muted text-[10px] font-medium text-muted-foreground">
        {(model.trim()[0] || "?").toUpperCase()}
      </span>
    );
  }
  return <BrandIcon className="size-4 shrink-0" name={brand} variant="mark" />;
}

function UsageOverview({
  locale,
  onClearModel,
  resolveModelLabel,
  selectedModel,
  summary,
  t,
}: {
  locale: string;
  onClearModel: () => void;
  resolveModelLabel: (model: string) => string;
  selectedModel: string | null;
  summary: UsageSummary;
  t: Translate;
}) {
  const inputTokens = summary.inputUncachedTokens + summary.inputCachedTokens + summary.cacheCreationTokens;
  const outputTokens = summary.outputContentTokens + summary.outputReasoningTokens;
  const primaryMetrics: UsageMetricData[] = [
    { label: t("settings.usage.totalTokens"), value: formatUsageTokens(summary.totalTokens, locale) },
    { label: t("settings.usage.requests"), value: formatNumber(summary.requestCount, locale) },
    { label: t("settings.usage.activeDays"), value: formatNumber(summary.activeDays, locale) },
    {
      detail: summary.peakDate ? formatUsageDateLabel(summary.peakDate, locale) : undefined,
      label: t("settings.usage.peakDay"),
      value: formatUsageTokens(summary.peakTokens, locale),
    },
  ];
  const insightMetrics: UsageMetricData[] = [
    {
      label: t("settings.usage.averagePerRequest"),
      value: formatUsageTokens(Math.round(ratio(summary.totalTokens, summary.requestCount)), locale),
    },
    {
      label: t("settings.usage.cachedInputShare"),
      value: formatPercentage(ratio(summary.inputCachedTokens, inputTokens), locale),
    },
    {
      label: t("settings.usage.reasoningOutputShare"),
      value: formatPercentage(ratio(summary.outputReasoningTokens, outputTokens), locale),
    },
    {
      label: t("settings.usage.longestStreak"),
      value: formatDays(summary.longestStreak, locale, t),
    },
  ];
  const metrics = [...primaryMetrics, ...insightMetrics];

  return (
    <SettingsSection
      action={
        selectedModel !== null ? (
          <Button
            className="h-7 gap-1.5 rounded-full px-2.5 text-xs font-normal"
            size="sm"
            type="button"
            variant="secondary"
            onClick={onClearModel}
          >
            <UsageModelIcon displayName={resolveModelLabel(selectedModel)} model={selectedModel} />
            <span className="max-w-44 truncate">{resolveModelLabel(selectedModel)}</span>
            <X aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="sr-only">{t("settings.usage.clearModelFilter")}</span>
          </Button>
        ) : undefined
      }
      title={t("settings.usage.overview")}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {metrics.map((metric, index) => (
          <Card key={metric.label} className="min-w-0 gap-0 py-3" size="sm">
            <CardContent>
              <div
                className={cn(
                  "truncate font-semibold tabular-nums tracking-tight text-foreground",
                  index < primaryMetrics.length ? "text-2xl" : "text-lg",
                )}
              >
                {metric.value}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">{metric.label}</div>
              {metric.detail ? <div className="mt-1 truncate text-[11px] text-muted-foreground/75">{metric.detail}</div> : null}
            </CardContent>
          </Card>
        ))}
      </div>
    </SettingsSection>
  );
}

type UsageChartDatum = {
  cacheHitTokens: number;
  cacheMissTokens: number;
  contentOutputTokens: number;
  key: string;
  label: string;
  reasoningOutputTokens: number;
  requestCount: number;
  tooltipLabel: string;
  totalTokens: number;
};

type UsageSeriesDescriptor = {
  color: string;
  key: string;
  label: string;
};

function usageChartSeries(t: Translate): UsageSeriesDescriptor[] {
  return [
    { color: "var(--chart-1)", key: "cacheHitTokens", label: t("settings.usage.cacheHit") },
    { color: "var(--chart-2)", key: "cacheMissTokens", label: t("settings.usage.cacheMiss") },
    { color: "var(--chart-4)", key: "contentOutputTokens", label: t("settings.usage.outputContent") },
    { color: "var(--chart-5)", key: "reasoningOutputTokens", label: t("settings.usage.outputReasoning") },
  ];
}

function UsageBarChartCard({
  chartGroup,
  dailyData,
  hasModels,
  locale,
  modelChart,
  monthlyData,
  onChartGroupChange,
  onPeriodChange,
  period,
  selectedModel,
  t,
}: {
  chartGroup: ChartGroupMode;
  dailyData: UsageChartDatum[];
  hasModels: boolean;
  locale: string;
  modelChart: ReturnType<typeof buildModelChartData>;
  monthlyData: UsageChartDatum[];
  onChartGroupChange: (mode: ChartGroupMode) => void;
  onPeriodChange: (period: UsagePeriod) => void;
  period: UsagePeriod;
  selectedModel: string | null;
  t: Translate;
}) {
  const isModelGroup = chartGroup === "model";
  const data: Array<UsageChartDatum | ModelChartDatum> = isModelGroup
    ? modelChart.data
    : period === "months"
      ? monthlyData
      : dailyData;
  const description = t(
    isModelGroup
      ? period === "months"
        ? "settings.usage.trendByModel12MonthsDesc"
        : "settings.usage.trendByModel30DaysDesc"
      : period === "months"
        ? "settings.usage.trend12MonthsDesc"
        : "settings.usage.trend30DaysDesc",
  );
  const xAxisInterval = period === "months" ? 0 : 4;
  const series: UsageSeriesDescriptor[] = isModelGroup
    ? modelChart.series.map((item) => ({
        color: item.color,
        key: item.dataKey,
        label: item.label,
      }))
    : usageChartSeries(t);
  const stackedSeries = [...series].reverse();
  const isTopBarSegment = (seriesKey: string, payload?: Record<string, number | string>) => {
    if (!payload) {
      return false;
    }
    const topKey = series.find((candidate) => Number(payload[candidate.key] || 0) > 0)?.key;
    return topKey === seriesKey;
  };
  const chartConfig = Object.fromEntries(
    series.map((item) => [item.key, { color: item.color, label: item.label }]),
  ) as ChartConfig;
  const hasPeriodUsage = data.some((item) => item.totalTokens > 0 || item.requestCount > 0);

  return (
    <Card className="min-w-0" size="sm">
      <CardHeader>
        <CardTitle>{t("settings.usage.tokenTrend")}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction className="flex flex-wrap items-center justify-end gap-2">
          {selectedModel === null && hasModels ? (
            <Tabs value={chartGroup} onValueChange={(value) => onChartGroupChange(value === "model" ? "model" : "type")}>
              <TabsList aria-label={t("settings.usage.groupBy")}>
                <TabsTrigger className="px-2.5" value="type">{t("settings.usage.groupByType")}</TabsTrigger>
                <TabsTrigger className="px-2.5" value="model">{t("settings.usage.groupByModel")}</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
          <Tabs value={period} onValueChange={(value) => onPeriodChange(value === "days" ? "days" : "months")}>
            <TabsList aria-label={t("settings.usage.period")}>
              <TabsTrigger className="px-3" value="months">{t("settings.usage.period12Months")}</TabsTrigger>
              <TabsTrigger className="px-3" value="days">{t("settings.usage.period30Days")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        {series.length > 0 ? (
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
            {series.map((item) => (
              <span key={item.key} className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-[2px]" style={{ backgroundColor: item.color }} />
                <span className="max-w-44 truncate">{item.label}</span>
              </span>
            ))}
          </div>
        ) : null}
        {hasPeriodUsage ? (
          <ChartContainer
            aria-label={`${t("settings.usage.tokenTrend")} · ${description}`}
            className="h-60 w-full aspect-auto [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none"
            config={chartConfig}
            initialDimension={{ height: 240, width: 760 }}
            role="img"
            onFocusCapture={(event) => {
              const target = event.target;
              const blur = "blur" in target ? target.blur : undefined;
              if (target !== event.currentTarget && typeof blur === "function") {
                blur.call(target);
              }
            }}
            onMouseDownCapture={(event) => event.preventDefault()}
          >
            <BarChart accessibilityLayer={false} barCategoryGap="20%" data={data} margin={{ bottom: 0, left: 0, right: 4, top: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis
                axisLine={false}
                dataKey="label"
                fontSize={10}
                interval={xAxisInterval}
                minTickGap={12}
                tickLine={false}
                tickMargin={10}
              />
              <YAxis
                axisLine={false}
                fontSize={10}
                tickFormatter={(value: number) => formatUsageTokens(value, locale)}
                tickLine={false}
                width={48}
              />
              <ChartTooltip
                content={<UsageChartTooltip hideZero={isModelGroup} locale={locale} series={series} t={t} />}
                cursor={false}
                isAnimationActive={false}
              />
              {stackedSeries.map((item) => (
                <Bar
                  key={item.key}
                  activeBar={false}
                  dataKey={item.key}
                  fill={`var(--color-${item.key})`}
                  focusable="false"
                  isAnimationActive={false}
                  maxBarSize={48}
                  name={item.label}
                  shape={(props: BarShapeProps) => {
                    if (!props.width || !props.height || props.height <= 0) {
                      return null;
                    }
                    const payload = props.payload as Record<string, number | string> | undefined;
                    const radius: [number, number, number, number] | number = isTopBarSegment(item.key, payload)
                      ? [4, 4, 0, 0]
                      : 0;
                    return (
                      <Rectangle
                        fill={props.fill}
                        height={props.height}
                        radius={radius}
                        width={props.width}
                        x={props.x}
                        y={props.y}
                      />
                    );
                  }}
                  stackId="tokens"
                />
              ))}
            </BarChart>
          </ChartContainer>
        ) : (
          <div className="grid h-60 place-items-center text-sm text-muted-foreground">{t("settings.usage.noPeriodData")}</div>
        )}
      </CardContent>
    </Card>
  );
}

type UsageChartTooltipProps = Partial<TooltipContentProps<TooltipValueType, string>> & {
  hideZero?: boolean;
  locale: string;
  series: UsageSeriesDescriptor[];
  t: Translate;
};

function UsageChartTooltip({ active, hideZero, locale, payload, series, t }: UsageChartTooltipProps) {
  if (!active || !payload?.length) {
    return null;
  }
  const datum = payload[0]?.payload as Record<string, number | string> | undefined;
  if (!datum) {
    return null;
  }
  const visibleSeries = hideZero
    ? series.filter((item) => Number(datum[item.key] || 0) > 0)
    : series;
  const rows = visibleSeries.length > 0 ? visibleSeries : series;

  return (
    <div className="grid min-w-56 gap-2 rounded-xl border border-border/60 bg-popover p-3 text-xs text-popover-foreground shadow-xl">
      <div className="text-sm font-semibold">{String(datum.tooltipLabel || "")}</div>
      <div className="h-px bg-border/70" />
      <div className="grid gap-2">
        {rows.map((item) => (
          <div key={item.key} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: item.color }} />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.label}</span>
            <span className="shrink-0 font-mono font-medium tabular-nums">
              {formatUsageTokens(Number(datum[item.key] || 0), locale)}
            </span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-2">
        <span className="text-muted-foreground">{t("settings.usage.totalTokens")}</span>
        <span className="font-mono font-semibold tabular-nums">{formatUsageTokens(Number(datum.totalTokens || 0), locale)}</span>
      </div>
    </div>
  );
}

function UsageModelBreakdownCard({
  locale,
  models,
  onSelectModel,
  resolveModelLabel,
  selectedModel,
  t,
}: {
  locale: string;
  models: ModelUsageSummary[];
  onSelectModel: (model: string) => void;
  resolveModelLabel: (model: string) => string;
  selectedModel: string | null;
  t: Translate;
}) {
  const [expanded, setExpanded] = useState(false);
  const canExpand = models.length > MODEL_BREAKDOWN_COLLAPSED_LIMIT;
  const visibleModels = expanded || !canExpand ? models : models.slice(0, MODEL_BREAKDOWN_COLLAPSED_LIMIT);

  return (
    <Card className="min-w-0" size="sm">
      <CardHeader>
        <CardTitle>{t("settings.usage.modelBreakdown")}</CardTitle>
        <CardDescription>{t("settings.usage.modelBreakdownDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-1.5">
        {models.length > 0 ? (
          <>
            {visibleModels.map((item, index) => {
              const selected = selectedModel === item.model;
              const dimmed = selectedModel !== null && !selected;
              const barColor =
                index < TOP_MODEL_SERIES_LIMIT
                  ? MODEL_SERIES_COLORS[index % MODEL_SERIES_COLORS.length]
                  : OTHER_MODEL_COLOR;
              const widthPercent = item.share > 0 ? Math.max(2, Math.min(100, item.share * 100)) : 0;

              return (
                <button
                  key={item.model || "__unspecified__"}
                  aria-pressed={selected}
                  className={cn(
                    "grid w-full gap-1.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/60",
                    selected && "bg-accent/70 ring-1 ring-inset ring-border",
                    dimmed && "opacity-55 hover:opacity-100",
                  )}
                  type="button"
                  onClick={() => onSelectModel(item.model)}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <UsageModelIcon displayName={resolveModelLabel(item.model)} model={item.model} />
                      <span className="truncate text-sm font-medium text-foreground">
                        {resolveModelLabel(item.model)}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-baseline gap-2 tabular-nums">
                      <span className="text-sm font-semibold text-foreground">
                        {formatUsageTokens(item.totalTokens, locale)}
                      </span>
                      <span className="w-11 text-right text-xs text-muted-foreground">
                        {formatPercentage(item.share, locale)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full transition-[width]"
                        style={{ backgroundColor: barColor, width: `${widthPercent}%` }}
                      />
                    </div>
                    <div className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                      {t("settings.usage.requests")} {formatNumber(item.requestCount, locale)} · {t("settings.usage.cacheHit")} {formatPercentage(item.cacheHitShare, locale)}
                    </div>
                  </div>
                </button>
              );
            })}
            {canExpand ? (
              <div className="pt-1">
                <Button
                  className="h-7 px-2 text-xs text-muted-foreground"
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={() => setExpanded((current) => !current)}
                >
                  {expanded
                    ? t("settings.usage.collapseModels")
                    : t("settings.usage.showAllModels", { count: models.length })}
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <div className="grid h-24 place-items-center text-sm text-muted-foreground">{t("settings.usage.noPeriodData")}</div>
        )}
      </CardContent>
    </Card>
  );
}

function UsageSkeleton() {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-4">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
      <Skeleton className="h-44" />
    </div>
  );
}

function dailyUsageChartData(days: DailyUsageStat[], locale: string): UsageChartDatum[] {
  const labelFormatter = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric" });
  const tooltipFormatter = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
  return days.slice(-30).map((day) => {
    const date = parseUsageDate(day.date);
    return usageChartDatum(day, day.date, labelFormatter.format(date), tooltipFormatter.format(date));
  });
}

function monthlyUsageChartData(days: DailyUsageStat[], locale: string): UsageChartDatum[] {
  const latestDateValue = days[days.length - 1]?.date;
  if (!latestDateValue) {
    return [];
  }
  const latestDate = parseUsageDate(latestDateValue);
  const labelFormatter = new Intl.DateTimeFormat(locale, { month: "short" });
  const tooltipFormatter = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  const monthly = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(latestDate.getFullYear(), latestDate.getMonth() - (11 - index), 1);
    return {
      cacheHitTokens: 0,
      cacheMissTokens: 0,
      contentOutputTokens: 0,
      key: usageMonthKey(date),
      label: labelFormatter.format(date),
      reasoningOutputTokens: 0,
      requestCount: 0,
      tooltipLabel: tooltipFormatter.format(date),
      totalTokens: 0,
    } satisfies UsageChartDatum;
  });
  const byMonth = new Map(monthly.map((month) => [month.key, month]));
  for (const day of days) {
    const month = byMonth.get(day.date.slice(0, 7));
    if (!month) {
      continue;
    }
    month.cacheHitTokens += day.inputCachedTokens;
    month.cacheMissTokens += day.inputUncachedTokens + day.cacheCreationTokens;
    month.contentOutputTokens += day.outputContentTokens;
    month.reasoningOutputTokens += day.outputReasoningTokens;
    month.requestCount += day.requestCount;
    month.totalTokens += day.totalTokens;
  }
  return monthly;
}

function usageChartDatum(day: DailyUsageStat, key: string, label: string, tooltipLabel: string): UsageChartDatum {
  return {
    cacheHitTokens: day.inputCachedTokens,
    cacheMissTokens: day.inputUncachedTokens + day.cacheCreationTokens,
    contentOutputTokens: day.outputContentTokens,
    key,
    label,
    reasoningOutputTokens: day.outputReasoningTokens,
    requestCount: day.requestCount,
    tooltipLabel,
    totalTokens: day.totalTokens,
  };
}

function formatUsageDateLabel(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(parseUsageDate(date));
}

function ratio(value: number, total: number) {
  return total > 0 ? value / total : 0;
}

function formatNumber(value: number, locale: string, maximumFractionDigits = 0) {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits,
    useGrouping: !locale.startsWith("zh"),
  }).format(value);
}

function formatPercentage(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1, style: "percent" }).format(value);
}

function formatDays(value: number, locale: string, t: Translate) {
  const number = formatNumber(value, locale);
  if (locale === "en") {
    return `${number} ${value === 1 ? t("settings.usage.day") : t("settings.usage.days")}`;
  }
  return `${number} ${t("settings.usage.days")}`;
}

function formatUsageTokens(value: number, locale: string) {
  const abs = Math.abs(value);
  const units = usageTokenUnits(locale);
  let unitIndex = units.findIndex((unit) => abs >= unit.divisor);
  if (unitIndex < 0) {
    return formatNumber(value, locale);
  }
  while (unitIndex >= 0) {
    const unit = units[unitIndex];
    const scaled = value / unit.divisor;
    const scaledAbs = Math.abs(scaled);
    const maximumFractionDigits = scaledAbs >= 100 ? 0 : scaledAbs >= 10 ? 1 : 2;
    const rounded = Number(scaled.toFixed(maximumFractionDigits));
    const promotionThreshold = unitIndex > 0
      ? units[unitIndex - 1].divisor / unit.divisor
      : Number.POSITIVE_INFINITY;
    if (Math.abs(rounded) >= promotionThreshold) {
      unitIndex -= 1;
      continue;
    }
    return `${formatNumber(scaled, locale, maximumFractionDigits)}${unit.suffix}`;
  }
  return formatNumber(value, locale);
}

function usageTokenUnits(locale: string) {
  if (locale.startsWith("zh")) {
    const traditional = locale === "zh-TW";
    return [
      { divisor: 100_000_000, suffix: traditional ? "億" : "亿" },
      { divisor: 10_000, suffix: traditional ? "萬" : "万" },
    ];
  }
  return [
    { divisor: 1_000_000_000, suffix: "B" },
    { divisor: 1_000_000, suffix: "M" },
    { divisor: 1_000, suffix: "K" },
  ];
}
