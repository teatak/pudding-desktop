import assert from "node:assert/strict";
import { after, test } from "node:test";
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
const { getSessionUsage } = await server.ssrLoadModule("/src/api/client.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");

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
const estimated = { ...reported, messageEstimatedTokens: 190000, promptOverheadEstimatedTokens: 4000, systemPromptEstimatedTokens: 4000 };
const turn = { inputUncachedTokens: 9000, inputCachedTokens: 25000, cacheCreationTokens: 1000, outputContentTokens: 1500, outputReasoningTokens: 500 };

for (const [scenario, payload, estimate, heading, total] of [
  ["Antigravity", { ...reported, contextSource: "agent", lastUsageScope: "turn", lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K"],
  ["Codex", { ...reported, contextSource: "agent", lastUsageScope: "request", lastTurnUsage: turn }, false, "usage.lastTurnTotal", "37K"],
  ["API selected after Antigravity", { ...estimated, contextSource: "estimate", lastUsageScope: "turn", lastTurnUsage: turn }, true, "usage.lastTurnTotal", "37K"],
  ["unreported turn", { ...reported, lastTurnUsage: null }, false, null, null],
  ["legacy per-request measurement", { ...reported, lastUsageScope: "request" }, false, "usage.lastRequest", "1.43M"],
  ["legacy agent report", reported, false, "usage.lastReported", "1.43M"],
  ["legacy API estimate", estimated, true, "usage.lastReported", "1.43M"],
] as const) {
  test(`context popover shows the available breakdown and accounting unit for ${scenario}`, async t => {
    t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json(payload)));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await client.fetchQuery({ queryKey: queryKeys.sessionUsage("usage"), queryFn: () => getSessionUsage("token", "usage") });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(ContextUsageRing, { token: "token", sessionID: "usage" }))));
    const trigger = host.querySelector<HTMLButtonElement>(`button[aria-label="${translate("usage.contextWindow")}"]`);
    assert.ok(trigger);
    await act(async () => trigger.click());
    const panel = document.querySelector('[role="dialog"]');
    assert.ok(panel);
    assert.ok(panel.textContent?.includes(translate(estimate ? "usage.currentInput" : "usage.contextUsed")));
    const details = Array.from(panel.querySelectorAll("button")).find(button => button.textContent === translate("usage.details"));
    assert.ok(details);
    assert.equal(details.getAttribute("aria-expanded"), "false");
    assert.ok(!panel.textContent?.includes(translate("usage.sessionCumulative")));
    await act(async () => details.click());
    assert.ok(panel.textContent?.includes(translate("usage.sessionCumulative") + "223M"));
    if (heading) {
      assert.ok(panel.textContent?.includes(translate(heading) + total));
    } else {
      for (const label of ["usage.lastTurnTotal", "usage.lastRequest", "usage.lastReported"]) {
        assert.ok(!panel.textContent?.includes(translate(label)));
      }
    }
    if (total === "37K") {
      const input = Array.from(panel.querySelectorAll("button")).find(button => button.textContent === translate("usage.inputTotal") + "35K");
      assert.ok(input);
      await act(async () => input.click());
      assert.ok(panel.textContent?.includes(translate("usage.cacheWrite") + "1K"));
    }
    const disclosure = Array.from(panel.querySelectorAll("button")).find(button => button.textContent?.includes(translate("usage.nextEstimate")));
    assert.equal(Boolean(disclosure), estimate);
    if (disclosure) {
      await act(async () => disclosure.click());
      assert.equal(disclosure.getAttribute("aria-expanded"), "true");
      assert.ok(panel.textContent?.includes(translate("usage.toolsSchema") + "0"));
    }
  });
}
