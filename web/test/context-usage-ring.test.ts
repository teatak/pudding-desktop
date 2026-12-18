import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "NodeFilter", "CustomEvent", "Event", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
after(() => dom.window.close());
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { ContextUsageRing } = await server.ssrLoadModule("/src/components/ContextUsageRing.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { getSessionUsage } = await server.ssrLoadModule("/src/api/client.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { modelDisplayNameKey, useModelDisplayNameStore } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
setLocale("en");

async function openUsagePanel(t: TestContext) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await client.fetchQuery({ queryKey: queryKeys.sessionUsage("usage"), queryFn: () => getSessionUsage("token", "usage") });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const unmount = async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  };
  t.after(async () => {
    if (host.isConnected) await unmount();
  });
  await act(async () => root.render(createElement(QueryClientProvider, { client },
    createElement(AppTooltipProvider, null, createElement(ContextUsageRing, { token: "token", sessionID: "usage" })))));
  const trigger = host.querySelector<HTMLButtonElement>(`button[aria-label="${translate("usage.contextWindow")}"]`);
  assert.ok(trigger);
  await act(async () => trigger.click());
  const panel = document.querySelector('[role="dialog"]');
  assert.ok(panel);
  return { panel, unmount };
}

const reported = {
  sessionID: "usage", contextWindow: 1048576, contextEstimatedTokens: 194000, contextRawEstimatedTokens: 194000,
  inputCalibrationFactor: 0, inputCalibrationSamples: 0, messageEstimatedTokens: 0,
  promptOverheadEstimatedTokens: 0, systemPromptEstimatedTokens: 0, toolsSchemaEstimatedTokens: 0, autoCompactThresholdTokens: 0,
  requestCount: 128, lastInputUncachedTokens: 197592, lastInputCachedTokens: 1223611, lastCacheCreationTokens: 0,
  lastPromptTokens: 1421203, lastOutputContentTokens: 7265, lastOutputReasoningTokens: 4480, lastOutputTokens: 11745,
  cumulativeInputUncachedTokens: 31029087, cumulativeInputCachedTokens: 189838240, cumulativeCacheCreationTokens: 0,
  cumulativeOutputContentTokens: 1201211, cumulativeOutputReasoningTokens: 657560,
  cumulativeInputTokens: 220867327, cumulativeOutputTokens: 1858771, cumulativeTotalTokens: 222726098,
};
const estimated = { ...reported, messageEstimatedTokens: 190000, promptOverheadEstimatedTokens: 4000, systemPromptEstimatedTokens: 4000,
  inputCalibrationSamples: 1, inputCalibrationFactor: 1.25, contextRawEstimatedTokens: 155200, autoCompactThresholdTokens: 524288 };
const turn = { inputUncachedTokens: 9000, inputCachedTokens: 25000, cacheCreationTokens: 1000, outputContentTokens: 1500, outputReasoningTokens: 500 };
const plannerTokens = { inputUncachedTokens: 22000, inputCachedTokens: 20000, cacheCreationTokens: 2000, outputContentTokens: 5000, outputReasoningTokens: 3000 };
const executorTokens = { inputUncachedTokens: 29000, inputCachedTokens: 60000, cacheCreationTokens: 1000, outputContentTokens: 8000, outputReasoningTokens: 2000 };
const handoffTotal = { inputUncachedTokens: 51000, inputCachedTokens: 80000, cacheCreationTokens: 3000, outputContentTokens: 13000, outputReasoningTokens: 5000 };
const zero = { inputUncachedTokens: 0, inputCachedTokens: 0, cacheCreationTokens: 0, outputContentTokens: 0, outputReasoningTokens: 0 };

function usageSection(panel: Element, label: string) {
  const section = panel.querySelector(`section[aria-label="${label}"]`);
  assert.ok(section, label);
  return section;
}

function roleUsageLabel(key: "picker.planner" | "picker.executor") {
  return translate("usage.roleLastTurnTotal", { role: translate(key) });
}

function usageButton(container: Element, label: string, total: string) {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"))
    .find(control => displayedText(control) === label + total);
  assert.ok(button, label);
  return button;
}

// JSDOM has no layout; omit the standard visually-hidden reading text when checking the displayed format.
function displayedText(element: Element | null | undefined) {
  if (!element) return undefined;
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll(".sr-only").forEach(node => node.remove());
  return copy.textContent ?? "";
}

function tabStops(container: Element) {
  return Array.from(container.querySelectorAll<HTMLElement>("button, [tabindex]"))
    .filter(element => element.tabIndex >= 0);
}

function usageValue(container: Element, key: string) {
  const term = Array.from(container.querySelectorAll("dt")).find(term => term.textContent === translate(key));
  return displayedText(term?.nextElementSibling);
}

async function checkBreakdown(container: Element, key: string, total: string, details: Record<string, string | undefined>) {
  const button = usageButton(container, translate(key), total);
  assert.equal(button.getAttribute("aria-expanded"), "false");
  for (const name of Object.keys(details)) assert.equal(usageValue(container, name), undefined);

  await act(async () => button.click());
  assert.equal(button.getAttribute("aria-expanded"), "true");
  assert.equal(button.closest('[role="dialog"]')?.querySelectorAll('button[aria-expanded="true"]').length, 1);
  for (const [name, value] of Object.entries(details)) assert.equal(usageValue(container, name), value, name);
  assert.deepEqual(tabStops(container), Array.from(container.querySelectorAll("button")), "expanded numbers add no Tab stops");
  const smallValue = Array.from(container.querySelectorAll<HTMLElement>("dd")).find(element => /^\d{1,3}$/.test(element.textContent ?? ""));
  if (smallValue) {
    await hover(smallValue.firstElementChild as HTMLElement, true);
    assert.equal(document.querySelector('[role="tooltip"]'), null, "unabbreviated numbers need no tooltip");
    await hover(smallValue.firstElementChild as HTMLElement, false);
  }

  await act(async () => button.click());
  assert.equal(button.getAttribute("aria-expanded"), "false");
  for (const name of Object.keys(details)) assert.equal(usageValue(container, name), undefined);
}

async function hover(target: HTMLElement, enter: boolean) {
  await act(async () => {
    const event = new dom.window.MouseEvent(enter ? "pointermove" : "pointerout", { bubbles: true, relatedTarget: document.body });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    target.dispatchEvent(event);
    await new Promise(resolve => setTimeout(resolve, 20));
  });
}

async function checkExactTokens(container: Element, formatted: string, value: number) {
  const target = Array.from(container.querySelectorAll<HTMLElement>('[aria-hidden="true"]'))
    .find(element => element.textContent === formatted);
  assert.ok(target);
  const exact = translate("usage.exactTokens", { count: value.toLocaleString("en") });
  assert.ok(target.parentElement?.textContent?.includes(exact), "exact count stays readable by assistive technology");
  assert.equal(target.parentElement?.tabIndex, -1, "plain numbers are not Tab stops");
  await hover(target, true);
  assert.equal(document.querySelector('[role="tooltip"]')?.textContent, exact);
  await hover(target, false);
  assert.equal(document.querySelector('[role="tooltip"]'), null);
}

const ratioContext = { contextSource: "agent", contextUsedTokens: null, contextWindow: 0, contextEstimatedTokens: 0 };

for (const ratio of [0, 0.122395]) {
  test(`agent occupancy ${ratio} displays without fabricated capacity or token totals`, async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({
      ...reported, ...ratioContext,
      contextUsageRatio: ratio, lastTurnUsage: zero, cumulativeInputUncachedTokens: 0, cumulativeInputCachedTokens: 0,
      cumulativeOutputContentTokens: 0, cumulativeOutputReasoningTokens: 0, cumulativeTotalTokens: 0,
      cumulativeInputTokens: 0, cumulativeOutputTokens: 0,
    }));
    const { panel } = await openUsagePanel(t);
    assert.equal(panel.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"), String(ratio * 100));
    assert.ok(displayedText(panel)?.includes(ratio ? "12.2%" : "0%"));
    assert.ok(!displayedText(panel)?.includes(translate("usage.unavailable")));
    assert.ok(!displayedText(panel)?.includes(" / "));
    assert.equal(panel.querySelector("section[aria-label]"), null);
    assert.ok(!displayedText(panel)?.includes(translate("usage.modelNotReported")));
    assert.ok(!displayedText(panel)?.includes("--"));
    assert.equal(panel.querySelector("button[aria-expanded]"), null);
  });
}

for (const lastTurnUsage of [null, turn]) {
  test(`agent occupancy preserves conversation totals ${lastTurnUsage ? "with" : "without"} a turn report`, async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({
      ...reported, ...ratioContext, contextUsageRatio: 0.182, lastTurnUsage,
    }));
    const { panel } = await openUsagePanel(t);
    assert.ok(displayedText(panel)?.includes("18.2%"));
    const headings = Array.from(panel.querySelectorAll("section[aria-label] h3"), displayedText);
    assert.deepEqual(headings, [
      ...(lastTurnUsage ? [translate("usage.lastTurnTotal") + "37K"] : []),
      translate("usage.sessionCumulative") + "223M",
    ]);
  });
}

for (const [scenario, payload, estimate, heading, total, context = "reported"] of [
  ["Antigravity", { ...reported, contextSource: "agent", contextUsedTokens: 194000, lastUsageScope: "turn", lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K"],
  ["Codex", { ...reported, contextSource: "agent", contextUsedTokens: 194000, lastUsageScope: "request", lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K"],
  ["an empty role breakdown", { ...reported, lastTurnUsage: turn, lastTurnRoleUsage: [] }, false, "usage.lastTurnTotal", "37K"],
  ["API measured context", { ...estimated, contextSource: "estimate", contextUsedTokens: 120000, lastUsageScope: "request", lastTurnUsage: turn }, true, "usage.lastTurnTotal", "37K", "api measured"],
  ["API selected after Antigravity", { ...estimated, contextSource: "estimate", contextUsedTokens: null, lastUsageScope: "turn", lastTurnUsage: turn }, true, "usage.lastTurnTotal", "37K", "unmeasured"],
  ["API without a usage report", { ...estimated, contextSource: "estimate", contextUsedTokens: null, lastUsageScope: "request", lastTurnUsage: null }, true, "usage.lastTurnTotal", "--", "unmeasured"],
  ["unreported turn", { ...reported, lastTurnUsage: null }, false, "usage.lastTurnTotal", "--"],
  ["legacy whole-turn report", { ...reported, lastUsageScope: "turn" }, false, "usage.lastTurnTotal", "1.43M"],
  ["legacy per-request measurement", { ...reported, lastUsageScope: "request" }, false, "usage.lastRequest", "1.43M"],
  ["legacy agent report", reported, false, "usage.lastReported", "1.43M"],
  ["legacy API estimate", estimated, true, "usage.lastReported", "1.43M", "unmeasured"],
  ["awaiting agent context", { ...reported, contextSource: "agent", contextUsedTokens: null, contextWindow: 0, contextEstimatedTokens: 0, lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K", "unavailable"],
  ["reported zero context", { ...reported, contextSource: "agent", contextUsedTokens: 0, lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K", "zero"],
  ["context below half a percent", { ...reported, contextSource: "agent", contextUsedTokens: 1000, lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K", "subpercent"],
  ["context between half and one percent", { ...reported, contextSource: "agent", contextUsedTokens: 7500, lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K", "subpercent"],
  ["context without reported capacity", { ...reported, contextSource: "agent", contextWindow: 0, lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K", "unknown capacity"],
] as const) {
  test(`context popover shows the available breakdown and accounting unit for ${scenario}`, async t => {
    t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json(payload)));
    const { panel } = await openUsagePanel(t);
    const progress = panel.querySelector('[role="progressbar"]');
    assert.ok(progress, "keep the track visible even before a context report");
    const contextUnknown = ["unavailable", "unknown capacity", "unmeasured"].includes(context);
    assert.equal(progress.hasAttribute("aria-valuenow"), !contextUnknown);
    if (!contextUnknown) {
      const used = "contextUsedTokens" in payload ? payload.contextUsedTokens : payload.contextEstimatedTokens;
      assert.notEqual(used, null);
      assert.equal(Number(progress.getAttribute("aria-valuenow")), used! / payload.contextWindow * 100);
    }
    assert.equal(displayedText(panel)?.includes(translate("usage.unavailable")), context === "unavailable");
    assert.equal(displayedText(panel)?.includes(translate("usage.contextUsed")), context !== "unavailable");
    if (context === "unavailable" || context === "unknown capacity") {
      assert.ok(!displayedText(panel)?.includes("0%"));
      if (context === "unknown capacity") assert.ok(displayedText(panel)?.includes("194K / --"));
      else assert.ok(!displayedText(panel)?.includes("0 / --"));
    } else if (context === "zero") {
      assert.ok(displayedText(panel)?.includes("0 / 1.05M"));
      assert.ok(displayedText(panel)?.includes("0%"));
    } else if (context === "subpercent") {
      assert.ok(displayedText(panel)?.includes("<1%"));
      assert.ok(!displayedText(panel)?.includes("0%"));
    } else if (context === "unmeasured") {
      assert.ok(displayedText(panel)?.includes("-- / 1.05M"));
      assert.ok(!displayedText(panel)?.includes("19%"));
      assert.doesNotMatch(displayedText(panel) ?? "", /(?:^|\D)0%/);
    } else if (context === "api measured") {
      assert.ok(displayedText(panel)?.includes("120K / 1.05M"));
      assert.ok(displayedText(panel)?.includes("11%"));
      assert.ok(!displayedText(panel)?.includes("19%"));
    } else {
      assert.ok(displayedText(panel)?.includes("194K / 1.05M"));
      assert.ok(displayedText(panel)?.includes("19%"));
    }
    const sections = Array.from(panel.querySelectorAll("section[aria-label]"));
    const cumulative = translate("usage.sessionCumulative");
    assert.deepEqual(sections.map(section => section.getAttribute("aria-label")), heading ? [translate(heading), cumulative] : [cumulative]);
    const unreportedTurn = "lastTurnUsage" in payload && payload.lastTurnUsage === null;
    assert.equal(panel.querySelectorAll("button[aria-expanded]").length, (sections.length - Number(unreportedTurn)) * 2 + Number(estimate));
    assert.equal(panel.querySelector('button[aria-expanded="true"]'), null);
    assert.deepEqual(tabStops(panel), Array.from(panel.querySelectorAll("button")), "Tab only stops on interactive controls");
    assert.equal(usageValue(panel, "usage.autoCompactThreshold"), estimate ? "524K · 50%" : undefined);
    if (estimate) {
      await checkBreakdown(panel, "usage.nextEstimate", "194K", {
        "usage.rawEstimate": "155K", "usage.calibrationFactor": "1.25×", "usage.conversationHistory": "190K",
        "usage.systemPrompt": "4K", "usage.toolsSchema": "0",
      });
    } else {
      assert.ok(!displayedText(panel)?.includes(translate("usage.nextEstimate")));
    }
    const conversation = sections.at(-1);
    assert.ok(conversation);
    assert.equal(displayedText(conversation.querySelector("h3")), cumulative + "223M");
    if (scenario === "Antigravity") {
      await checkExactTokens(conversation, "223M", 222726098);
      const input = Array.from(conversation.querySelectorAll("button"))
        .find(button => displayedText(button) === translate("usage.inputTotal") + "221M");
      assert.ok(input);
      await act(async () => input.focus());
      assert.equal(document.activeElement, input);
      assert.ok(input.textContent?.includes(translate("usage.exactTokens", { count: "220,867,327" })));
      assert.equal(document.querySelector('[role="tooltip"]'), null, "focusing the group does not show a row-wide tooltip");
      await act(async () => input.blur());
      await hover(input, true);
      assert.equal(document.querySelector('[role="tooltip"]'), null, "hovering the group label does not show a tooltip");
      await hover(input, false);
      await checkExactTokens(conversation, "221M", 220867327);
    }
    await checkBreakdown(conversation, "usage.inputTotal", "221M", {
      "usage.cacheMiss": "31M", "usage.cacheHit": "190M", "usage.cacheWrite": undefined,
    });
    await checkBreakdown(conversation, "usage.outputTotal", "1.86M", {
      "usage.outputContent": "1.2M", "usage.outputReasoning": "658K",
    });
    if (heading) {
      const recent = sections[0];
      assert.equal(displayedText(recent.querySelector("h3")), translate(heading) + total);
      if (unreportedTurn) {
        assert.ok(recent.textContent?.includes(translate("usage.notReported")));
        assert.equal(recent.querySelector("button"), null);
        return;
      }
      const hasTurnUsage = "lastTurnUsage" in payload && payload.lastTurnUsage !== null;
      await checkBreakdown(recent, "usage.inputTotal", hasTurnUsage ? "35K" : "1.42M", {
        "usage.cacheMiss": hasTurnUsage ? "9K" : "198K", "usage.cacheHit": hasTurnUsage ? "25K" : "1.22M",
        "usage.cacheWrite": hasTurnUsage ? "1K" : undefined,
      });
      await checkBreakdown(recent, "usage.outputTotal", hasTurnUsage ? "2K" : "11.7K", {
        "usage.outputContent": hasTurnUsage ? "1.5K" : "7.27K", "usage.outputReasoning": hasTurnUsage ? "500" : "4.48K",
      });
    }
  });
}

for (const sharedModel of [false, true]) {
  test(`handoff usage keeps separate expandable roles with ${sharedModel ? "one model" : "different models"}`, async t => {
    const provider = "handoff-profile";
    const plannerModel = "planner-id";
    const executorModel = sharedModel ? plannerModel : "executor-id";
    const plannerName = "Planner display name";
    const executorName = sharedModel ? plannerName : "Executor display name";
    const { byKey } = useModelDisplayNameStore.getState();
    useModelDisplayNameStore.setState({ byKey: {
      ...byKey,
      [modelDisplayNameKey(provider, plannerModel)]: plannerName,
      [modelDisplayNameKey(provider, executorModel)]: executorName,
    } });
    t.after(async () => { await act(async () => useModelDisplayNameStore.setState({ byKey })); });
    const payload = {
      ...estimated, contextSource: "estimate", contextUsedTokens: 120000, lastTurnUsage: handoffTotal,
      lastTurnRoleUsage: [
        { role: "planner", provider, model: plannerModel, tokens: plannerTokens },
        { role: "executor", provider, model: executorModel, tokens: executorTokens },
      ],
    };
    const fetchUsage = t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json(payload)));
    const { panel, unmount } = await openUsagePanel(t);
    const plannerLabel = roleUsageLabel("picker.planner");
    const executorLabel = roleUsageLabel("picker.executor");
    const cumulativeLabel = translate("usage.sessionCumulative");
    assert.deepEqual(
      Array.from(panel.querySelectorAll("section[aria-label]"), section => section.getAttribute("aria-label")),
      [plannerLabel, executorLabel, cumulativeLabel],
    );
    const planner = usageSection(panel, plannerLabel);
    const executor = usageSection(panel, executorLabel);
    assert.equal(displayedText(planner.querySelector("h3")), plannerLabel + " 34%52K");
    assert.equal(displayedText(executor.querySelector("h3")), executorLabel + " 66%100K");
    assert.equal(planner.getAttribute("aria-description"), plannerName);
    assert.equal(executor.getAttribute("aria-description"), executorName);

    const plannerInput = usageButton(planner, translate("usage.inputTotal"), "44K");
    const plannerOutput = usageButton(planner, translate("usage.outputTotal"), "8K");
    const executorInput = usageButton(executor, translate("usage.inputTotal"), "90K");
    const executorOutput = usageButton(executor, translate("usage.outputTotal"), "10K");
    assert.deepEqual(tabStops(planner), [plannerInput, plannerOutput]);
    assert.deepEqual(tabStops(executor), [executorInput, executorOutput]);
    assert.equal(panel.querySelector('button[aria-expanded="true"]'), null);

    await checkBreakdown(planner, "usage.inputTotal", "44K", {
      "usage.cacheMiss": "22K", "usage.cacheWrite": "2K", "usage.cacheHit": "20K",
    });
    await checkBreakdown(planner, "usage.outputTotal", "8K", {
      "usage.outputContent": "5K", "usage.outputReasoning": "3K",
    });
    await checkBreakdown(executor, "usage.inputTotal", "90K", {
      "usage.cacheMiss": "29K", "usage.cacheWrite": "1K", "usage.cacheHit": "60K",
    });
    await checkBreakdown(executor, "usage.outputTotal", "10K", {
      "usage.outputContent": "8K", "usage.outputReasoning": "2K",
    });

    await act(async () => plannerInput.focus());
    assert.equal(document.activeElement, plannerInput);
    await act(async () => plannerInput.click());
    assert.equal(executorInput.getAttribute("aria-expanded"), "false");
    await act(async () => executorInput.click());
    await act(async () => plannerOutput.click());
    assert.equal(plannerInput.getAttribute("aria-expanded"), "true");
    await act(async () => plannerInput.click());
    assert.equal(usageValue(planner, "usage.cacheMiss"), undefined);
    assert.equal(usageValue(planner, "usage.outputContent"), "5K");
    assert.equal(usageValue(executor, "usage.cacheMiss"), "29K");
    assert.equal(executorOutput.getAttribute("aria-expanded"), "false");
    await act(async () => {
      plannerOutput.click();
      executorInput.click();
    });
    assert.equal(panel.querySelector('button[aria-expanded="true"]'), null);

    const progress = panel.querySelector('[role="progressbar"]');
    assert.equal(Number(progress?.getAttribute("aria-valuenow")), 120000 / payload.contextWindow * 100);
    await checkBreakdown(panel, "usage.nextEstimate", "194K", {
      "usage.rawEstimate": "155K", "usage.calibrationFactor": "1.25×", "usage.conversationHistory": "190K",
      "usage.systemPrompt": "4K", "usage.toolsSchema": "0",
    });
    const cumulative = usageSection(panel, cumulativeLabel);
    assert.equal(displayedText(cumulative.querySelector("h3")), cumulativeLabel + "223M");
    await checkBreakdown(cumulative, "usage.inputTotal", "221M", {
      "usage.cacheMiss": "31M", "usage.cacheHit": "190M", "usage.cacheWrite": undefined,
    });

    if (!sharedModel) {
      await unmount();
      const previousCalls = fetchUsage.mock.callCount();
      const { panel: reopened } = await openUsagePanel(t);
      assert.ok(fetchUsage.mock.callCount() > previousCalls);
      assert.equal(displayedText(usageSection(reopened, plannerLabel).querySelector("h3")), plannerLabel + " 34%52K");
      assert.equal(displayedText(usageSection(reopened, executorLabel).querySelector("h3")), executorLabel + " 66%100K");
      assert.equal(reopened.querySelector('button[aria-expanded="true"]'), null);
    }
  });
}

test("handoff shares use the unrounded token counts", async t => {
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({
    ...reported,
    lastTurnUsage: { ...zero, inputUncachedTokens: 201400 },
    lastTurnRoleUsage: [
      { role: "planner", provider: "fixture", model: "planner", tokens: { ...zero, inputUncachedTokens: 101600 } },
      { role: "executor", provider: "fixture", model: "worker", tokens: { ...zero, inputUncachedTokens: 99800 } },
    ],
  })));
  const { panel } = await openUsagePanel(t);
  const plannerLabel = roleUsageLabel("picker.planner");
  const executorLabel = roleUsageLabel("picker.executor");
  // 102K / 201K would round to 51%. The exact counts round to 50%.
  assert.equal(displayedText(usageSection(panel, plannerLabel).querySelector("h3")), plannerLabel + " 50%102K");
  assert.equal(displayedText(usageSection(panel, executorLabel).querySelector("h3")), executorLabel + " 50%99.8K");
});

test("handoff usage distinguishes reported zero, missing and unassigned usage", async t => {
  const other = { ...zero, inputUncachedTokens: 10, outputReasoningTokens: 3 };
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({
    ...reported,
    lastTurnUsage: other,
    lastTurnRoleUsage: [
      { role: "planner", provider: "fixture", model: "planner", tokens: zero },
      { role: "executor", provider: "fixture", model: "worker", tokens: null },
      { role: "other", provider: "", model: "", tokens: other },
    ],
  })));
  const { panel } = await openUsagePanel(t);
  const plannerLabel = roleUsageLabel("picker.planner");
  const executorLabel = roleUsageLabel("picker.executor");
  const planner = usageSection(panel, plannerLabel);
  const executor = usageSection(panel, executorLabel);
  assert.equal(displayedText(planner.querySelector("h3")), plannerLabel + " 0%0");
  assert.equal(displayedText(executor.querySelector("h3")), executorLabel + "--");
  assert.ok(displayedText(executor)?.includes(translate("usage.modelNotReported")));
  assert.equal(executor.querySelector("button"), null);
  assert.equal(tabStops(planner).length, 2);

  const unassigned = usageButton(panel, translate("usage.otherUsage") + " 100%", "13");
  assert.equal(unassigned.closest("section"), null);
  await act(async () => unassigned.click());
  assert.equal(usageValue(panel, "usage.cacheMiss"), "10");
  assert.equal(usageValue(panel, "usage.outputReasoning"), "3");
});

test("handoff usage shows a dash for the share when the turn total is zero", async t => {
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({
    ...reported,
    lastTurnUsage: zero,
    lastTurnRoleUsage: [
      { role: "planner", provider: "fixture", model: "planner", tokens: zero },
      { role: "executor", provider: "fixture", model: "worker", tokens: null },
    ],
  })));
  const { panel } = await openUsagePanel(t);
  const label = roleUsageLabel("picker.planner");
  assert.equal(displayedText(usageSection(panel, label).querySelector("h3")), label + " —0");
});
