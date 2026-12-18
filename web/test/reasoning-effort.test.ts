import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResolvedModelSelection } from "../src/lib/modelSelection.ts";
import {
  defaultReasoningEffortForSelection,
  reasoningEffortOptionsForSelection,
  recommendedReasoningEffortForSelection,
  resolveReasoningEffortForSelection,
} from "../src/lib/reasoningEffort.ts";

function selection(
  model: string,
  protocol: ResolvedModelSelection["providerProtocol"] = "anthropic",
  providerOptions?: NonNullable<ResolvedModelSelection["modelConfig"]>["providerOptions"],
): ResolvedModelSelection {
  return { provider: "fixture", model, providerProtocol: protocol, modelConfig: { id: model, providerOptions } };
}

test("ACP models use only negotiated effort options and defaults", () => {
  const value = { provider: "local_agent:antigravity", model: "flash", localAgent: {
    id: "flash", displayName: "Flash", defaultReasoning: "high",
    reasoningOptions: [{ value: "low", name: "Low" }, { value: "high", name: "High" }],
  } };
  assert.deepEqual(reasoningEffortOptionsForSelection(value), ["low", "high"]);
  assert.equal(recommendedReasoningEffortForSelection(value), "high");
  assert.equal(resolveReasoningEffortForSelection(value, "xhigh"), "high");
  assert.equal(resolveReasoningEffortForSelection(value, "low"), "low");
  const presets = { ...value, localAgent: { ...value.localAgent, defaultReasoning: "" } };
  assert.equal(resolveReasoningEffortForSelection(presets), "low");
  assert.equal(resolveReasoningEffortForSelection(presets, "xhigh"), "low");
  assert.equal(resolveReasoningEffortForSelection(presets, "high"), "high");
  const hydrogen = {
    provider: "local_agent:antigravity",
    model: "gemini-4-hydrogen",
    localAgent: {
      id: "gemini-4-hydrogen",
      displayName: "Gemini 4 Hydrogen",
      defaultReasoning: "",
      reasoningOptions: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
        { value: "xhigh", name: "XHigh" },
      ],
    },
  };
  assert.equal(recommendedReasoningEffortForSelection(hydrogen), "high");
  assert.deepEqual(reasoningEffortOptionsForSelection({ ...value, localAgent: { ...value.localAgent, reasoningOptions: [] } }), []);
});

test("agent effort choices follow intensity without changing the announced default or wire values", () => {
  const choices = ["high", "max", "low", "none"];
  const value = { provider: "local_agent:qoder-cn", model: "dfmodel", localAgent: {
    id: "dfmodel", displayName: "DeepSeek-Flash", defaultReasoning: "high",
    reasoningOptions: choices.map(value => ({ value, name: value })),
  } };
  assert.deepEqual(reasoningEffortOptionsForSelection(value), ["none", "low", "high", "max"]);
  assert.equal(resolveReasoningEffortForSelection(value), "high");
  assert.equal(resolveReasoningEffortForSelection(value, "none"), "none");
  value.localAgent.defaultReasoning = "";
  assert.equal(resolveReasoningEffortForSelection(value), "high");
  assert.deepEqual(value.localAgent.reasoningOptions.map(option => option.value), choices);
  value.localAgent.reasoningOptions.push({ value: "custom", name: "Custom" });
  assert.deepEqual(reasoningEffortOptionsForSelection(value), [...choices, "custom"]);
});

test("Haiku and older Claude models do not get a synthesized effort parameter", () => {
  for (const model of ["claude-haiku-4-5", "claude-haiku-4-5-20251001", "claude-sonnet-4-5", "claude-opus-4"]) {
    const value = selection(model);
    assert.deepEqual(reasoningEffortOptionsForSelection(value), [], model);
    assert.equal(recommendedReasoningEffortForSelection(value), "", model);
  }
  assert.deepEqual(reasoningEffortOptionsForSelection(null), []);
  assert.equal(recommendedReasoningEffortForSelection(null), "");
});

test("supported Anthropic models share five choices, including pinned snapshots", () => {
  for (const model of ["claude-opus-4-5", "claude-opus-4-5-20251101"]) {
    assert.deepEqual(reasoningEffortOptionsForSelection(selection(model)), ["low", "medium", "high", "xhigh", "max"]);
  }
  for (const model of ["claude-opus-4-6", "claude-sonnet-4-6", "claude-mythos-preview"]) {
    assert.deepEqual(reasoningEffortOptionsForSelection(selection(model)), ["low", "medium", "high", "xhigh", "max"]);
  }
  for (const model of [
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-opus-5",
    "claude-opus-5.5",
    "claude-opus-5-5",
    "claude-sonnet-5",
    "claude-sonnet-5.5",
    "claude-sonnet-5-5",
    "claude-haiku-5.5",
    "claude-haiku-5-5",
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-fable-5.2",
    "claude-fable-5-2",
    "claude-mythos-5",
    "claude-mythos-5-1",
    "qwen4-max",
  ]) {
    assert.deepEqual(reasoningEffortOptionsForSelection(selection(model)), ["low", "medium", "high", "xhigh", "max"]);
  }
});

test("model family names, compatible transports, and configured effort do not assert support", () => {
  for (const model of ["custom-model", "deepseek-custom", "claude-opus-6", "claude-sonnet-5-custom", "claude-opus-5-20990101"]) {
    const value = { ...selection(model, "anthropic", { anthropic: { output_config: { effort: "high" } } }), providerBrand: "anthropic" };
    const before = structuredClone(value);
    assert.deepEqual(reasoningEffortOptionsForSelection(value), [], model);
    assert.equal(recommendedReasoningEffortForSelection(value), "", model);
    assert.deepEqual(value, before, "leave raw provider options to the provider adapter");
  }
});

test("configured recommendations preserve product choices before wire mapping", () => {
  const configured = selection("claude-opus-4-6", "anthropic", { anthropic: { output_config: { effort: "max" } } });
  assert.equal(defaultReasoningEffortForSelection(configured), "max");
  assert.equal(recommendedReasoningEffortForSelection(configured), "max");
  const mapped = selection("claude-opus-4-5", "anthropic", { anthropic: { output_config: { effort: "max" } } });
  assert.equal(recommendedReasoningEffortForSelection(mapped), "max");
  const haiku = selection("claude-haiku-4-5", "anthropic", { anthropic: { output_config: { effort: "medium" } } });
  assert.equal(recommendedReasoningEffortForSelection(haiku), "");
});

test("OpenAI protocols retain their concrete options and configured recommendations", () => {
  for (const protocol of ["openai-compatible", "openai-responses"] as const) {
    const value = selection("custom-model", protocol, { openai: { reasoning_effort: "xhigh" } });
    assert.deepEqual(reasoningEffortOptionsForSelection(value), ["low", "medium", "high", "xhigh", "max"]);
    assert.equal(recommendedReasoningEffortForSelection(value), "xhigh");
    assert.equal(recommendedReasoningEffortForSelection(selection("deepseek-flash", protocol)), "high");
    assert.equal(recommendedReasoningEffortForSelection({ ...selection("custom-model", protocol), providerBrand: "deepseek" }), "high");
    for (const removedValue of ["none", "auto", "minimal"]) {
      assert.equal(recommendedReasoningEffortForSelection(selection("custom-model", protocol, { openai: { reasoning_effort: removedValue } })), "medium");
    }
  }
});

test("Google offers five levels for unknown models and concrete levels for known Gemini models", () => {
  const value = selection("gemini-custom", "google", { google: { thinking: { level: "low", include_thoughts: true } } });
  assert.deepEqual(reasoningEffortOptionsForSelection(value), ["low", "medium", "high", "xhigh", "max"]);
  assert.equal(defaultReasoningEffortForSelection(value), "low");
  assert.equal(recommendedReasoningEffortForSelection(value), "low");
  assert.equal(recommendedReasoningEffortForSelection(selection("gemini-custom", "google")), "medium");

  for (const protocol of ["google", "openai-compatible", "openai-responses"] as const) {
    for (const model of ["gemini-4-neon", "gemini-4-hydrogen", "google/gemini-4-neon", "google/gemini-4-hydrogen"]) {
      const sel = selection(model, protocol);
      assert.deepEqual(reasoningEffortOptionsForSelection(sel), ["low", "medium", "high", "xhigh"], `${protocol}:${model}`);
      assert.equal(recommendedReasoningEffortForSelection(sel), "high", `${protocol}:${model}`);
      assert.equal(resolveReasoningEffortForSelection(sel, "xhigh"), "xhigh", `${protocol}:${model}`);
      assert.equal(resolveReasoningEffortForSelection(sel, "max"), "high", `${protocol}:${model}`);
    }
    for (const model of ["gemini-4-carbon", "gemini-4-argon", "google/gemini-4-carbon", "google/gemini-4-argon", "gemini-3.8-flash"]) {
      const sel = selection(model, protocol);
      assert.deepEqual(reasoningEffortOptionsForSelection(sel), ["low", "medium", "high"], `${protocol}:${model}`);
      assert.equal(recommendedReasoningEffortForSelection(sel), "medium", `${protocol}:${model}`);
      assert.equal(resolveReasoningEffortForSelection(sel, "high"), "high", `${protocol}:${model}`);
      assert.equal(resolveReasoningEffortForSelection(sel, "xhigh"), "medium", `${protocol}:${model}`);
      assert.equal(resolveReasoningEffortForSelection(sel, "max"), "medium", `${protocol}:${model}`);
    }
  }
});

for (const protocol of ["openai-compatible", "openai-responses"] as const) {
  test(`MiMo ${protocol} preserves xhigh and max choices behind BuzzHive`, () => {
    for (const model of ["mimo-v2.5", "mimo-v2.5-pro", "mimo-v2.6-flash", "mimo-v2.6-pro"]) {
      const value = { ...selection(model, protocol), providerBrand: "buzzhive" };
      assert.deepEqual(reasoningEffortOptionsForSelection(value), ["low", "medium", "high", "xhigh", "max"]);
      for (const effort of ["low", "medium", "high", "xhigh", "max"]) {
        assert.equal(resolveReasoningEffortForSelection(value, effort), effort);
        const configured = selection(model, protocol, { openai: { reasoning_effort: effort } });
        assert.equal(recommendedReasoningEffortForSelection(configured), effort);
      }
      assert.equal(resolveReasoningEffortForSelection(value), "medium");
    }
  });

  test(`${protocol} uses five product choices and retains model defaults`, () => {
    const cases: [string, string[], string][] = [
      ["deepseek-flash", ["low", "medium", "high", "xhigh", "max"], "high"],
      ["deepseek-v4-pro", ["low", "medium", "high", "xhigh", "max"], "high"],
      ["qwen4-max", ["low", "medium", "high", "xhigh", "max"], "high"],
      ["kimi-k3.1-pro", ["low", "medium", "high", "xhigh", "max"], "max"],
      ["kimi-k3.1-pro-highspeed", ["low", "medium", "high", "xhigh", "max"], "max"],
      ["kimi-k3", ["low", "medium", "high", "xhigh", "max"], "max"],
      ["glm-5.2", ["low", "medium", "high", "xhigh", "max"], "max"],
      ["glm-5.3", ["low", "medium", "high", "xhigh", "max"], "max"],
      ["glm-5.3-flash", ["low", "medium", "high", "xhigh", "max"], "max"],
      ["glm-5.4", ["low", "medium", "high", "xhigh", "max"], "max"],
      ["gpt-6.3-astra", ["low", "medium", "high", "xhigh", "max"], "medium"],
      ["gpt-5.5", ["low", "medium", "high", "xhigh", "max"], "medium"],
      ["gpt-5.5-2026-04-23", ["low", "medium", "high", "xhigh", "max"], "medium"],
      ["gpt-5.4", ["low", "medium", "high", "xhigh", "max"], "medium"],
      ["gpt-5.4-mini", ["low", "medium", "high", "xhigh", "max"], "medium"],
      ["gpt-5.4-nano", ["low", "medium", "high", "xhigh", "max"], "medium"],
    ];
    for (const [model, options, recommended] of cases) {
      const value = { ...selection(model, protocol), providerBrand: "buzzhive" };
      assert.deepEqual(reasoningEffortOptionsForSelection(value), options, model);
      assert.equal(recommendedReasoningEffortForSelection(value), recommended, model);
      for (const effort of ["low", "medium", "high", "xhigh", "max"]) {
        assert.equal(resolveReasoningEffortForSelection(value, effort), effort, model);
        const configured = selection(model, protocol, { openai: { reasoning_effort: effort } });
        assert.equal(recommendedReasoningEffortForSelection(configured), effort, model);
      }
    }
    assert.equal(resolveReasoningEffortForSelection(selection("gpt-6-astra", protocol), "max"), "max");
    assert.deepEqual(reasoningEffortOptionsForSelection(selection("gpt-5.6-terra", protocol)), ["low", "medium", "high", "xhigh", "max"]);
  });
}

test("DeepSeek retains all five choices and saved aliases across supported protocols", () => {
  for (const protocol of ["openai-compatible", "openai-responses", "anthropic"] as const) {
    for (const model of ["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro"]) {
      const value = { ...selection(model, protocol), providerBrand: "buzzhive" };
      assert.deepEqual(reasoningEffortOptionsForSelection(value), ["low", "medium", "high", "xhigh", "max"]);
      assert.equal(recommendedReasoningEffortForSelection(value), "high");
      for (const effort of ["medium", "xhigh"]) {
        assert.equal(resolveReasoningEffortForSelection(value, effort), effort, "the upstream maps aliases; the user's choice stays intact");
        const options = protocol === "anthropic"
          ? { anthropic: { output_config: { effort } } }
          : { openai: { reasoning_effort: effort } };
        assert.equal(recommendedReasoningEffortForSelection(selection(model, protocol, options)), effort);
      }
    }
  }
});

test("UI and submissions preserve five-level selections and clear unsupported models", () => {
  const configured = selection("claude-opus-4-6", "anthropic", { anthropic: { output_config: { effort: "max" } } });
  assert.equal(resolveReasoningEffortForSelection(configured, "low"), "low");
  assert.equal(resolveReasoningEffortForSelection(configured, "xhigh"), "xhigh");
  assert.equal(resolveReasoningEffortForSelection(configured), "max");
  assert.equal(resolveReasoningEffortForSelection(selection("gemini-custom", "google"), "max"), "max");
  for (const value of [selection("claude-haiku-4-5"), selection("custom-model"), null]) {
    assert.equal(resolveReasoningEffortForSelection(value, "medium"), "", "an old override cannot establish effort support");
  }
  for (const removedValue of ["none", "auto", ""]) {
    assert.equal(resolveReasoningEffortForSelection(selection("claude-opus-5"), removedValue), "medium");
  }
});

test("no concrete effort list exposes the removed none or automatic choices", () => {
  for (const value of [selection("claude-opus-5"), selection("claude-sonnet-4-6"), selection("claude-opus-4-5"), selection("custom-model", "openai-compatible"), selection("custom-model", "google")]) {
    const options = reasoningEffortOptionsForSelection(value);
    assert.equal(options.some((option) => ["", "none", "auto"].includes(option)), false);
    options.length = 0;
    assert.ok(reasoningEffortOptionsForSelection(value).length > 0, "callers cannot mutate the shared capability list");
  }
});
