import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderPreset, ProviderPresetProtocol } from "../src/provider/presets.ts";

import { PROVIDER_PRESETS, mergeProviderModelCandidate, providerPresetVariantForSelection, providerBrandForModel } from "../src/provider/presets.ts";
const presets = PROVIDER_PRESETS as ProviderPreset[];

test("MiMo presets include V2.6 Flash/Pro/Ultraspeed across endpoints with official names and limits", () => {
  const preset = presets.find((item) => item.id === "mimo")!;
  assert.equal(preset.name, "MiMo");
  assert.equal(preset.variants.length, 4);
  for (const variant of preset.variants) {
    assert.equal(JSON.stringify(variant).includes("Mimo"), false);
    if (variant.profileName) assert.match(variant.profileName, /^MiMo /);
    assert.deepEqual(variant.models.map((model) => model.id), ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.6-pro-ultraspeed"]);
    for (const [id, displayName] of [["mimo-v2.6-flash", "MiMo V2.6 Flash"], ["mimo-v2.6-pro", "MiMo V2.6 Pro"], ["mimo-v2.6-pro-ultraspeed", "MiMo V2.6 Pro Ultraspeed"]]) {
      const model = mergeProviderModelCandidate({ id }, variant, variant.protocol);
      assert.equal(model.displayName, displayName);
      assert.equal(model.contextWindow, 1_000_000);
      assert.equal(model.limits.maxOutputTokens, 131_072);
      assert.deepEqual(model.capabilities, { image: true, audio: true, tools: true });
    }
  }
  assert.equal(mergeProviderModelCandidate({ id: "xiaomi/mimo-v2.6-flash" }, undefined, "openai-compatible").displayName, "MiMo V2.6 Flash");
  assert.equal(mergeProviderModelCandidate({ id: "mimo-v2.6-flash", displayName: "Custom Name" }, undefined, "openai-compatible").displayName, "Custom Name");
});

test("DeepSeek Responses selection and model import retain vision and normalized limits", () => {
  const preset = presets.find((item) => item.id === "deepseek")!;
  assert.equal(preset.name, "DeepSeek");
  const variant = providerPresetVariantForSelection(preset, undefined, "openai-responses");
  assert.equal(variant?.protocol, "openai-responses");
  assert.equal(variant?.baseURL, "https://api.deepseek.com");
  const flash = mergeProviderModelCandidate({ id: " deepseek-flash " }, variant, "openai-responses");
  assert.equal(flash.displayName, "DeepSeek Flash");
  assert.equal(flash.capabilities.image, true);
  assert.equal(flash.limits.maxOutputTokens, 384_000);
  assert.equal(flash.contextWindow, 1_000_000);
  assert.equal(flash.providerOptions, undefined);
  for (const other of preset.variants) {
    assert.deepEqual(other.models, variant.models, "protocols share the same model metadata");
  }
  assert.equal(variant.models.find((item: { id: string }) => item.id === "deepseek-v4-pro")?.capabilities?.image, undefined);
});

test("Astra tools and GPT-6.3 Astra audio require Responses", () => {
  const preset = presets.find((item) => item.id === "openai")!;
  const responses = preset.variants.find((item) => item.protocol === "openai-responses")!;
  for (const id of ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6-astra"]) {
    const model = responses.models.find((item) => item.id === id)!;
    assert.equal(model.capabilities?.tools, true);
    assert.equal(model.capabilities?.audio === true, id === "gpt-6.3-astra");
    assert.equal(mergeProviderModelCandidate({ id }, responses, responses.protocol).capabilities?.audio === true, id === "gpt-6.3-astra");
    assert.notEqual(mergeProviderModelCandidate({ id }, undefined, "openai-compatible").capabilities?.audio, true);
    assert.equal(preset.variants.find((item) => item.protocol === "openai-compatible")?.models.some((item) => item.id === id), false);
    assert.equal(mergeProviderModelCandidate({ id }, undefined, "openai-compatible").capabilities.tools, false, "discovery must also respect Astra's protocol restriction");
  }
  const id = "gpt-6.3-astra";
  assert.notEqual(mergeProviderModelCandidate({ id }, undefined, responses.protocol).capabilities?.audio, true);
  assert.equal(mergeProviderModelCandidate({ id, capabilities: { audio: false } }, responses, responses.protocol).capabilities?.audio, false);
  assert.equal(mergeProviderModelCandidate({ id, capabilities: { audio: true } }, undefined, responses.protocol).capabilities?.audio, true);
});

test("presets and discovered candidates leave temperature to the provider", () => {
  for (const preset of presets) {
    for (const variant of preset.variants) {
      for (const model of variant.models) {
        for (const options of Object.values(model.providerOptions || {})) {
          assert.equal(Object.hasOwn(options!, "temperature"), false, `${preset.id}/${model.id}`);
          assert.equal(Object.hasOwn(options!, "max_tokens"), false, "output limits have one normalized source");
        }
      }
    }
  }
  for (const protocol of ["openai-compatible", "openai-responses", "anthropic", "google"] as ProviderPresetProtocol[]) {
    for (const id of ["custom-model", "claude-opus-5", "gemini-3.8-flash"]) {
      const imported = mergeProviderModelCandidate({ id }, undefined, protocol);
      assert.equal(JSON.stringify(imported).includes('"temperature"'), false, `${protocol}/${id}`);
      if (protocol === "google") {
        assert.deepEqual(imported.providerOptions, { google: { thinking: { include_thoughts: true } } });
      } else {
        assert.equal(imported.providerOptions, undefined, "do not import options from another protocol");
      }
    }
  }
});

test("multimodal and context metadata do not overstate text-only or smaller models", () => {
  const models = presets.flatMap((preset) => preset.variants.flatMap((variant) => variant.models));
  const get = (id: string) => models.find((model) => model.id === id)!;
  assert.equal(get("glm-5.4").capabilities?.image, true);
  assert.equal(get("glm-5.3-flash").capabilities?.image, true);
  assert.equal(get("glm-5.3").capabilities?.image, false);
  assert.equal(get("glm-5.2").capabilities?.image, false);
  assert.equal(get("kimi-k3.1-pro").contextWindow, 1_000_000);
  assert.equal(get("kimi-k3.1-pro-highspeed").contextWindow, 1_000_000);
  assert.equal(get("qwen4-max").contextWindow, 1_000_000);
  assert.equal(get("qwen4-max").limits?.maxOutputTokens, 262_144);
  assert.equal(get("qwen4-35b-a3b").displayName, "Qwen4 35B A3B");
  assert.equal(get("qwen4-35b-a3b").limits?.maxOutputTokens, 262_144);
  assert.equal(get("claude-fable-5-2").displayName, "Claude Fable 5.2");
  assert.equal(get("claude-opus-5-5").displayName, "Claude Opus 5.5");
  assert.equal(get("claude-sonnet-5-5").displayName, "Claude Sonnet 5.5");
  assert.equal(get("claude-haiku-5-5").displayName, "Claude Haiku 5.5");
  assert.equal(get("claude-haiku-5-5").contextWindow, 1_000_000);
  assert.equal(get("claude-haiku-5-5").limits?.maxOutputTokens, 128_000);
  assert.equal(get("gpt-5.5").capabilities?.audio, undefined);
  assert.equal(get("gpt-5.4").capabilities?.audio, undefined);
  assert.equal(get("openai/gpt-6.3-astra").capabilities?.audio, true);
  assert.equal(get("z-ai/glm-5.4").capabilities?.image, true);
  assert.equal(get("gemini-4-carbon").contextWindow, 1_048_576);
  assert.equal(get("gemini-4-carbon").limits?.maxOutputTokens, 65_536);
  assert.equal(get("gemini-3.8-flash").contextWindow, 1_048_576);
  assert.equal(get("gemini-3.8-flash").limits?.maxOutputTokens, 65_536);
  for (const retired of ["gemini-4-argon", "google/gemini-4-argon", "gemini-3.1-pro", "mimo-v2.5", "mimo-v2.5-pro", "kimi-k2.7-code", "openrouter/owl-alpha"]) {
    assert.equal(models.some((model) => model.id === retired), false, retired);
  }
});


test("endpoint metadata overrides presets per field, preserving explicit false and protocol options", () => {
  const variant = presets.find((preset) => preset.id === "deepseek")!.variants[0];
  const original = structuredClone(variant.models);
  const imported = mergeProviderModelCandidate({
    id: " deepseek-flash ", displayName: "Gateway Flash", contextWindow: 32768,
    capabilities: { image: false, audio: true, tools: false }, limits: { maxOutputTokens: 4096 },
  }, variant, variant.protocol);
  assert.equal(imported.id, "deepseek-flash");
  assert.equal(imported.displayName, "Gateway Flash");
  assert.equal(imported.contextWindow, 32768);
  assert.deepEqual(imported.capabilities, { image: false, audio: true, tools: false });
  assert.equal(imported.limits.maxOutputTokens, 4096);
  assert.deepEqual(variant.models, original, "import must not mutate the shared preset");
  const partial = mergeProviderModelCandidate({ id: "deepseek-flash", capabilities: { image: false } }, undefined, "google");
  assert.equal(partial.contextWindow, 1_000_000);
  assert.equal(partial.limits.maxOutputTokens, 384_000);
  assert.equal(partial.capabilities.image, false);
  assert.equal(partial.capabilities.tools, true);
  assert.deepEqual(partial.providerOptions, { google: { thinking: { include_thoughts: true } } });
});

test("unknown model IDs retain endpoint metadata without family guesses", () => {
  const imported = mergeProviderModelCandidate({ id: "qwen3.6", contextWindow: 65536, limits: { maxOutputTokens: 8192 }, capabilities: { tools: false } }, undefined, "openai-compatible");
  assert.equal(imported.contextWindow, 65536);
  assert.equal(imported.limits.maxOutputTokens, 8192);
  assert.equal(imported.capabilities.tools, false);
  const unknown = mergeProviderModelCandidate({ id: "qwen3.6" }, undefined, "openai-compatible");
  assert.equal(unknown.contextWindow, undefined);
  assert.equal(unknown.limits, undefined);
  assert.equal(unknown.capabilities.image, undefined);
});

test("中转预设中的模型优先显示模型厂商图标", () => {
  assert.equal(providerBrandForModel("deepseek-v4-pro"), "deepseek");
  assert.equal(providerBrandForModel("claude-sonnet-5"), "anthropic");
  assert.equal(providerBrandForModel("openrouter/free"), "openrouter");
  assert.equal(providerBrandForModel("deepseek/deepseek-v4.1-flash"), "deepseek");
  assert.equal(providerBrandForModel("openai/gpt-5.6-sol"), "openai");
  assert.equal(providerBrandForModel("anthropic/claude-sonnet-5"), "anthropic");
  assert.equal(providerBrandForModel("google/gemini-3.8-flash"), "gemini");
  assert.equal(providerBrandForModel("qwen/qwen3.8-flash"), "qwen");
  assert.equal(providerBrandForModel("minimax/minimax-m4"), "minimax");
  assert.equal(providerBrandForModel("moonshotai/kimi-k3"), "moonshot");
  assert.equal(providerBrandForModel(" OpenRouter/DeepSeek/DeepSeek-V4.1-Flash:free "), "deepseek");
});

test("别名、自建 id 与中转前缀按厂商关键字命中", () => {
  assert.equal(providerBrandForModel("deepseek-flash"), "deepseek");
  assert.equal(providerBrandForModel("deepseek-chat"), "deepseek");
  assert.equal(providerBrandForModel("deepseek-reasoner"), "deepseek");
  assert.equal(providerBrandForModel("qwen3-max"), "qwen");
  assert.equal(providerBrandForModel("glm-4.5-air"), "zhipu");
  assert.equal(providerBrandForModel("z-ai/glm-4.5-air:free"), "zhipu");
  assert.equal(providerBrandForModel("z-ai/glm-5"), "zhipu");
  assert.equal(providerBrandForModel("anthropic/claude-sonnet-4-6"), "anthropic");
  assert.equal(providerBrandForModel("openai/gpt-5.4"), "openai");
  assert.equal(providerBrandForModel("o3-mini"), "openai");
  assert.equal(providerBrandForModel("gemma-3-27b"), "gemini");
  assert.equal(providerBrandForModel("moonshot-v1-128k"), "moonshot");
  assert.equal(providerBrandForModel("mimo-v2.5-terra"), "mimo");
  assert.equal(providerBrandForModel("grok-4"), "grok");
});

test("判定不出厂商时交回调用方回退 profile 品牌", () => {
  assert.equal(providerBrandForModel("some-proxy/mystery-model"), undefined);
  assert.equal(providerBrandForModel("nvidia/nemotron-4-340b"), undefined);
  assert.equal(providerBrandForModel(""), undefined);
  assert.equal(providerBrandForModel(undefined), undefined);
});
