import assert from "node:assert/strict";
import test from "node:test";

import type { DailyUsageStat } from "../src/api/client.ts";
import { buildDisplayNameByModel } from "../src/state/modelDisplayNameStore.ts";
import {
  aggregateUsageByModel,
  buildModelChartData,
  filterDaysByModel,
  summarizeDailyUsage,
} from "../src/lib/usageStats.ts";

function makeDay(date: string, models: Array<{ model: string; total: number; cached?: number; uncached?: number; requests?: number }>): DailyUsageStat {
  const entries = models.map((item) => {
    const cached = item.cached ?? 0;
    const uncached = item.uncached ?? item.total - cached;
    return {
      model: item.model,
      requestCount: item.requests ?? 1,
      inputUncachedTokens: uncached,
      inputCachedTokens: cached,
      cacheCreationTokens: 0,
      outputContentTokens: 0,
      outputReasoningTokens: 0,
      totalTokens: item.total,
    };
  });
  return {
    date,
    requestCount: entries.reduce((sum, item) => sum + item.requestCount, 0),
    inputUncachedTokens: entries.reduce((sum, item) => sum + item.inputUncachedTokens, 0),
    inputCachedTokens: entries.reduce((sum, item) => sum + item.inputCachedTokens, 0),
    cacheCreationTokens: 0,
    outputContentTokens: 0,
    outputReasoningTokens: 0,
    totalTokens: entries.reduce((sum, item) => sum + item.totalTokens, 0),
    models: entries.length > 0 ? entries : undefined,
  };
}

test("filterDaysByModel filters metrics including unspecified empty model", () => {
  const days = [
    makeDay("2026-12-01", [
      { model: "gpt-5", total: 100, cached: 80, requests: 2 },
      { model: "", total: 50, cached: 10, requests: 1 },
    ]),
    makeDay("2026-12-02", [{ model: "claude-sonnet-4", total: 200, requests: 3 }]),
  ];

  const gptDays = filterDaysByModel(days, "gpt-5");
  const gptSummary = summarizeDailyUsage(gptDays);
  assert.equal(gptSummary.totalTokens, 100);
  assert.equal(gptSummary.requestCount, 2);
  assert.equal(gptSummary.activeDays, 1);
  assert.equal(gptSummary.peakDate, "2026-12-01");

  const emptyModelSummary = summarizeDailyUsage(filterDaysByModel(days, ""));
  assert.equal(emptyModelSummary.totalTokens, 50);
  assert.equal(emptyModelSummary.requestCount, 1);
});

test("aggregateUsageByModel ranks models and computes share and cacheHitShare", () => {
  const days = [
    makeDay("2026-12-01", [
      { model: "m-a", total: 100, cached: 90, uncached: 10, requests: 2 },
      { model: "m-b", total: 300, cached: 150, uncached: 150, requests: 4 },
    ]),
    makeDay("2026-12-02", [{ model: "m-a", total: 100, cached: 90, uncached: 10, requests: 1 }]),
  ];

  const ranked = aggregateUsageByModel(days, "days");
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].model, "m-b");
  assert.equal(ranked[0].totalTokens, 300);
  assert.equal(ranked[0].share, 0.6);
  assert.equal(ranked[0].cacheHitShare, 0.5);
  assert.equal(ranked[1].model, "m-a");
  assert.equal(ranked[1].totalTokens, 200);
  assert.equal(ranked[1].share, 0.4);
  assert.equal(ranked[1].cacheHitShare, 0.9);
});

test("buildModelChartData groups top 8 models and folds remaining into other", () => {
  const days = [
    makeDay("2026-12-01", [
      { model: "m1", total: 1000 },
      { model: "m2", total: 900 },
      { model: "m3", total: 800 },
      { model: "m4", total: 700 },
      { model: "m5", total: 600 },
      { model: "m6", total: 500 },
      { model: "m7", total: 400 },
      { model: "m8", total: 300 },
      { model: "m9", total: 200 },
      { model: "m10", total: 100 },
    ]),
  ];

  const chart = buildModelChartData({
    days,
    locale: "en",
    otherLabel: "Other models",
    period: "days",
    resolveLabel: (model) => model,
  });

  assert.equal(chart.series.length, 9);
  assert.deepEqual(
    chart.series.map((item) => item.label),
    ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "Other models"],
  );
  assert.equal(new Set(chart.series.slice(0, 8).map((item) => item.color)).size, 8);
  assert.equal(chart.data.length, 1);
  assert.equal(chart.data[0].model_0, 1000);
  assert.equal(chart.data[0].model_7, 300);
  assert.equal(chart.data[0].model_other, 300);
  assert.equal(chart.data[0].totalTokens, 5500);
});

test("buildDisplayNameByModel extracts model id from provider:model and local_agent:provider:model keys", () => {
  const map = buildDisplayNameByModel({
    "local_agent:antigravity:gemini-pro-orchestrator-neon": "Orchestrator (Neon)",
    "ollama:qwen3:8b": "Qwen3 8B",
    "mimo:mimo-v2.5": "MiMo V2.5",
  });
  assert.equal(map.get("gemini-pro-orchestrator-neon"), "Orchestrator (Neon)");
  assert.equal(map.get("qwen3:8b"), "Qwen3 8B");
  assert.equal(map.get("mimo-v2.5"), "MiMo V2.5");
});

test("provider-less records only use a name if providers agree on it", () => {
  const names = buildDisplayNameByModel({
    "local_agent:qoder:auto": "Qoder Auto",
    "local_agent:custom:auto": "Custom Auto",
    "local_agent:third:auto": "Qoder Auto",
    "local_agent:antigravity:gemini-4-neon": "Gemini Neon",
    "local_agent:custom:gemini-4-neon": "Gemini Neon",
  });
  assert.equal(names.has("auto"), false);
  assert.equal(names.get("gemini-4-neon"), "Gemini Neon");
});
