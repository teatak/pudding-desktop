import type { DailyModelUsageStat, DailyUsageStat } from "@/api/client";

export type UsagePeriod = "months" | "days";

export type UsageSummary = {
  activeDays: number;
  cacheCreationTokens: number;
  inputCachedTokens: number;
  inputUncachedTokens: number;
  longestStreak: number;
  outputContentTokens: number;
  outputReasoningTokens: number;
  peakDate: string;
  peakTokens: number;
  requestCount: number;
  totalTokens: number;
};

export type ModelUsageSummary = DailyModelUsageStat & {
  cacheHitShare: number;
  share: number;
};

export type ModelSeriesDescriptor = {
  color: string;
  dataKey: string;
  isOther: boolean;
  label: string;
  model: string | null;
};

export type ModelChartDatum = {
  key: string;
  label: string;
  requestCount: number;
  tooltipLabel: string;
  totalTokens: number;
  [seriesKey: string]: number | string;
};

export const MODEL_SERIES_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#6366f1",
] as const;

export const OTHER_MODEL_COLOR = "#94a3b8";

export const TOP_MODEL_SERIES_LIMIT = 8;

type DisplayNameProfile = {
  models: ReadonlyArray<{ displayName?: string; id: string }>;
};

const LOCAL_AGENT_PREFIX = "local_agent:";

export function buildDisplayNameByModel(
  byKey: Record<string, string>,
  profiles?: ReadonlyArray<DisplayNameProfile>,
): Map<string, string> {
  const result = new Map<string, string>();
  if (profiles) {
    for (const profile of profiles) {
      for (const model of profile.models) {
        const displayName = model.displayName?.trim();
        if (model.id && displayName && !result.has(model.id)) {
          result.set(model.id, displayName);
        }
      }
    }
  }
  for (const [key, displayName] of Object.entries(byKey)) {
    const searchFrom = key.startsWith(LOCAL_AGENT_PREFIX) ? LOCAL_AGENT_PREFIX.length : 0;
    const colonIndex = key.indexOf(":", searchFrom);
    if (colonIndex < 0) {
      continue;
    }
    const model = key.slice(colonIndex + 1);
    if (model && displayName && !result.has(model)) {
      result.set(model, displayName);
    }
  }
  return result;
}

export function hasAnyModelBreakdown(days: DailyUsageStat[]): boolean {
  return days.some((day) => (day.models?.length ?? 0) > 0);
}

export function filterDaysByModel(days: DailyUsageStat[], model: string | null): DailyUsageStat[] {
  if (model === null) {
    return days;
  }
  return days.map((day) => {
    const matched = day.models?.find((item) => item.model === model);
    if (!matched) {
      return {
        date: day.date,
        requestCount: 0,
        inputUncachedTokens: 0,
        inputCachedTokens: 0,
        cacheCreationTokens: 0,
        outputContentTokens: 0,
        outputReasoningTokens: 0,
        totalTokens: 0,
      };
    }
    return {
      date: day.date,
      requestCount: matched.requestCount,
      inputUncachedTokens: matched.inputUncachedTokens,
      inputCachedTokens: matched.inputCachedTokens,
      cacheCreationTokens: matched.cacheCreationTokens,
      outputContentTokens: matched.outputContentTokens,
      outputReasoningTokens: matched.outputReasoningTokens,
      totalTokens: matched.totalTokens,
      models: [matched],
    };
  });
}

export function summarizeDailyUsage(days: DailyUsageStat[]): UsageSummary {
  let currentStreak = 0;
  let longestStreak = 0;
  return days.reduce<UsageSummary>(
    (summary, day) => {
      summary.totalTokens += day.totalTokens;
      summary.requestCount += day.requestCount;
      summary.inputUncachedTokens += day.inputUncachedTokens;
      summary.inputCachedTokens += day.inputCachedTokens;
      summary.cacheCreationTokens += day.cacheCreationTokens;
      summary.outputContentTokens += day.outputContentTokens;
      summary.outputReasoningTokens += day.outputReasoningTokens;
      if (day.totalTokens > 0 || day.requestCount > 0) {
        summary.activeDays += 1;
        currentStreak += 1;
        longestStreak = Math.max(longestStreak, currentStreak);
      } else {
        currentStreak = 0;
      }
      if (day.totalTokens > summary.peakTokens) {
        summary.peakTokens = day.totalTokens;
        summary.peakDate = day.date;
      }
      summary.longestStreak = longestStreak;
      return summary;
    },
    {
      activeDays: 0,
      cacheCreationTokens: 0,
      inputCachedTokens: 0,
      inputUncachedTokens: 0,
      longestStreak: 0,
      outputContentTokens: 0,
      outputReasoningTokens: 0,
      peakDate: "",
      peakTokens: 0,
      requestCount: 0,
      totalTokens: 0,
    },
  );
}

export function parseUsageDate(date: string): Date {
  return new Date(`${date}T00:00:00`);
}

export function usageMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function daysInUsagePeriod(days: DailyUsageStat[], period: UsagePeriod): DailyUsageStat[] {
  if (period === "days") {
    return days.slice(-30);
  }
  const latestDateValue = days[days.length - 1]?.date;
  if (!latestDateValue) {
    return [];
  }
  const latestDate = parseUsageDate(latestDateValue);
  const startMonth = new Date(latestDate.getFullYear(), latestDate.getMonth() - 11, 1);
  const minMonthKey = usageMonthKey(startMonth);
  const maxMonthKey = usageMonthKey(latestDate);
  return days.filter((day) => {
    const monthKey = day.date.slice(0, 7);
    return monthKey >= minMonthKey && monthKey <= maxMonthKey;
  });
}

export function aggregateUsageByModel(days: DailyUsageStat[], period: UsagePeriod): ModelUsageSummary[] {
  const windowDays = daysInUsagePeriod(days, period);
  const byModel = new Map<string, DailyModelUsageStat>();
  let grandTotal = 0;

  for (const day of windowDays) {
    for (const item of day.models ?? []) {
      if (item.totalTokens <= 0 && item.requestCount <= 0) {
        continue;
      }
      const existing = byModel.get(item.model);
      if (existing) {
        existing.requestCount += item.requestCount;
        existing.inputUncachedTokens += item.inputUncachedTokens;
        existing.inputCachedTokens += item.inputCachedTokens;
        existing.cacheCreationTokens += item.cacheCreationTokens;
        existing.outputContentTokens += item.outputContentTokens;
        existing.outputReasoningTokens += item.outputReasoningTokens;
        existing.totalTokens += item.totalTokens;
      } else {
        byModel.set(item.model, { ...item });
      }
      grandTotal += item.totalTokens;
    }
  }

  return Array.from(byModel.values())
    .sort((left, right) => {
      if (left.totalTokens !== right.totalTokens) {
        return right.totalTokens - left.totalTokens;
      }
      if (left.requestCount !== right.requestCount) {
        return right.requestCount - left.requestCount;
      }
      return left.model.localeCompare(right.model);
    })
    .map((item) => {
      const inputTokens = item.inputUncachedTokens + item.inputCachedTokens + item.cacheCreationTokens;
      return {
        ...item,
        cacheHitShare: inputTokens > 0 ? item.inputCachedTokens / inputTokens : 0,
        share: grandTotal > 0 ? item.totalTokens / grandTotal : 0,
      };
    });
}

export function buildModelChartData({
  days,
  locale,
  otherLabel,
  period,
  resolveLabel,
  topLimit = TOP_MODEL_SERIES_LIMIT,
}: {
  days: DailyUsageStat[];
  locale: string;
  otherLabel: string;
  period: UsagePeriod;
  resolveLabel: (model: string) => string;
  topLimit?: number;
}): { data: ModelChartDatum[]; series: ModelSeriesDescriptor[] } {
  const rankedModels = aggregateUsageByModel(days, period);
  const hasOther = rankedModels.length > topLimit;
  const topModels = hasOther ? rankedModels.slice(0, topLimit) : rankedModels;

  const series: ModelSeriesDescriptor[] = topModels.map((item, index) => ({
    color: MODEL_SERIES_COLORS[index % MODEL_SERIES_COLORS.length],
    dataKey: `model_${index}`,
    isOther: false,
    label: resolveLabel(item.model),
    model: item.model,
  }));

  const otherKey = "model_other";
  if (hasOther) {
    series.push({
      color: OTHER_MODEL_COLOR,
      dataKey: otherKey,
      isOther: true,
      label: otherLabel,
      model: null,
    });
  }

  const keyByModel = new Map<string, string>();
  for (const descriptor of series) {
    if (descriptor.model !== null) {
      keyByModel.set(descriptor.model, descriptor.dataKey);
    }
  }

  const createEmptyDatum = (key: string, label: string, tooltipLabel: string): ModelChartDatum => {
    const datum: ModelChartDatum = {
      key,
      label,
      requestCount: 0,
      tooltipLabel,
      totalTokens: 0,
    };
    for (const descriptor of series) {
      datum[descriptor.dataKey] = 0;
    }
    return datum;
  };

  const addDayModels = (datum: ModelChartDatum, day: DailyUsageStat) => {
    for (const item of day.models ?? []) {
      const targetKey = keyByModel.get(item.model) ?? (hasOther ? otherKey : undefined);
      if (!targetKey) {
        continue;
      }
      datum[targetKey] = Number(datum[targetKey] || 0) + item.totalTokens;
    }
    datum.requestCount += day.requestCount;
    datum.totalTokens += day.totalTokens;
  };

  if (period === "days") {
    const labelFormatter = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric" });
    const tooltipFormatter = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
    const data = days.slice(-30).map((day) => {
      const date = parseUsageDate(day.date);
      const datum = createEmptyDatum(day.date, labelFormatter.format(date), tooltipFormatter.format(date));
      addDayModels(datum, day);
      return datum;
    });
    return { data, series };
  }

  const latestDateValue = days[days.length - 1]?.date;
  if (!latestDateValue) {
    return { data: [], series };
  }
  const latestDate = parseUsageDate(latestDateValue);
  const labelFormatter = new Intl.DateTimeFormat(locale, { month: "short" });
  const tooltipFormatter = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  const monthly = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(latestDate.getFullYear(), latestDate.getMonth() - (11 - index), 1);
    return createEmptyDatum(usageMonthKey(date), labelFormatter.format(date), tooltipFormatter.format(date));
  });
  const byMonth = new Map(monthly.map((month) => [month.key, month]));
  for (const day of days) {
    const month = byMonth.get(day.date.slice(0, 7));
    if (!month) {
      continue;
    }
    addDayModels(month, day);
  }
  return { data: monthly, series };
}
