import type { ResolvedModelSelection } from "@/lib/modelSelection";

export const STANDARD_REASONING_EFFORT_OPTIONS = ["low", "medium", "high", "xhigh", "max"] as const;
export const AGENT_EFFORT_ORDER: readonly string[] = ["none", ...STANDARD_REASONING_EFFORT_OPTIONS];
// UI choices are product preferences. Provider-specific wire mappings live in
// pudding-core/internal/provider/reasoning.go, not in the saved selection.
const OPENAI_RECOMMENDED_EFFORT = new Map<string, string>([
  ["deepseek-flash", "high"],
  ["deepseek-v4-pro", "high"],
  ["qwen4-max", "high"],
  ["kimi-k3.1-pro", "max"],
  ["kimi-k3.1-pro-highspeed", "max"],
  ["kimi-k3", "max"],
  ["glm-5.2", "max"],
  ["glm-5.3", "max"],
  ["glm-5.3-flash", "max"],
  ["glm-5.4", "max"],
]);

// The Anthropic protocol alone does not imply effort support. Keep unsupported
// models hidden; all supported models use the same five product choices.
const ANTHROPIC_EFFORT_MODELS = new Set([
  "claude-opus-4-5",
  "claude-opus-4-5-20251101",
  "claude-opus-4-6",
  "claude-sonnet-4-6",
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
  "claude-fable-5.1",
  "claude-fable-5-1",
  "claude-fable-5.2",
  "claude-fable-5-2",
  "claude-mythos-5",
  "claude-mythos-5-1",
  "claude-mythos-5.2",
  "claude-mythos-5-2",
  "claude-mythos-preview",
  "deepseek-flash",
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "qwen4-max",
]);

const GEMINI_XHIGH_OPTIONS = ["low", "medium", "high", "xhigh"] as const;
const GEMINI_HIGH_OPTIONS = ["low", "medium", "high"] as const;

const GEMINI_XHIGH_MODELS = new Set([
  "gemini-4-neon",
  "gemini-4-hydrogen",
]);

const GEMINI_HIGH_ONLY_MODELS = new Set([
  "gemini-4-carbon",
  "gemini-4-argon",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-pro-preview",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite-preview",
  "gemini-3.1-flash-lite",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
]);

function normalizeGeminiModelID(model: string) {
  return model.trim().toLowerCase().replace(/^models\//, "").replace(/^google\//, "");
}

function geminiReasoningOptions(model: string): string[] | null {
  const normalized = normalizeGeminiModelID(model);
  if (GEMINI_XHIGH_MODELS.has(normalized)) {
    return [...GEMINI_XHIGH_OPTIONS];
  }
  if (GEMINI_HIGH_ONLY_MODELS.has(normalized)) {
    return [...GEMINI_HIGH_OPTIONS];
  }
  return null;
}

export function reasoningEffortOptionsForSelection(selection: ResolvedModelSelection | null): string[] {
  if (!selection) {
    return [];
  }
  if (selection.localAgent) {
    const options = selection.localAgent.reasoningOptions.map(option => option.value);
    // Agents can list the default first. Preserve unfamiliar scales in their original order.
    if (options.every(value => AGENT_EFFORT_ORDER.includes(value))) {
      options.sort((a, b) => AGENT_EFFORT_ORDER.indexOf(a) - AGENT_EFFORT_ORDER.indexOf(b));
    }
    return options;
  }
  if (selection.providerProtocol === "anthropic") {
    return ANTHROPIC_EFFORT_MODELS.has(selection.model) ? [...STANDARD_REASONING_EFFORT_OPTIONS] : [];
  }
  if (supportsStandardReasoning(selection) || supportsGoogleThinking(selection)) {
    const geminiOptions = geminiReasoningOptions(selection.model);
    if (geminiOptions) {
      return geminiOptions;
    }
    return [...STANDARD_REASONING_EFFORT_OPTIONS];
  }
  return [];
}

export function recommendedReasoningEffortForSelection(selection: ResolvedModelSelection | null): string {
  const options = reasoningEffortOptionsForSelection(selection);
  if (!selection || options.length === 0) {
    return "";
  }
  const configured = defaultReasoningEffortForSelection(selection);
  if (configured && options.includes(configured)) {
    return configured;
  }
  if (GEMINI_XHIGH_MODELS.has(normalizeGeminiModelID(selection.model)) && options.includes("high")) {
    return "high";
  }
  const recommended = supportsStandardReasoning(selection) ? OPENAI_RECOMMENDED_EFFORT.get(selection.model) : undefined;
  if (recommended) {
    return recommended;
  }
  const isDeepSeek =
    selection.providerBrand === "deepseek" ||
    selection.model.toLowerCase().includes("deepseek");
  if (isDeepSeek && options.includes("high")) {
    return "high";
  }
  // Reordering the menu must not change the agent's original fallback.
  return options.includes("medium") ? "medium" : selection.localAgent?.reasoningOptions[0]?.value ?? options[0];
}

export function resolveReasoningEffortForSelection(
  selection: ResolvedModelSelection | null,
  preferredValue = "",
): string {
  // Until the agent advertises this model's choices, keep its own saved preference.
  if (selection?.localAgent?.reasoningUnknown) return preferredValue;
  const options = reasoningEffortOptionsForSelection(selection);
  return options.includes(preferredValue)
    ? preferredValue
    : recommendedReasoningEffortForSelection(selection);
}

export function defaultReasoningEffortForSelection(selection: ResolvedModelSelection | null) {
  if (!selection) {
    return undefined;
  }
  if (selection.localAgent) return selection.localAgent.defaultReasoning;
  if (selection.providerProtocol === "anthropic") {
    return anthropicEffort(selection.modelConfig?.providerOptions?.anthropic);
  }
  if (supportsStandardReasoning(selection)) {
    const value = selection.modelConfig?.providerOptions?.openai?.reasoning_effort;
    return typeof value === "string" ? value : undefined;
  }
  if (supportsGoogleThinking(selection)) {
    const thinking = selection.modelConfig?.providerOptions?.google?.thinking;
    if (!thinking || typeof thinking !== "object" || Array.isArray(thinking)) {
      return undefined;
    }
    const value = (thinking as Record<string, unknown>).level;
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

function supportsStandardReasoning(selection: ResolvedModelSelection) {
  return selection.providerProtocol === "openai-compatible"
    || selection.providerProtocol === "openai-responses";
}

function anthropicEffort(options: Record<string, unknown> | undefined) {
  const outputConfig = options?.output_config;
  if (!outputConfig || typeof outputConfig !== "object" || Array.isArray(outputConfig)) {
    return undefined;
  }
  const effort = (outputConfig as Record<string, unknown>).effort;
  return typeof effort === "string" ? effort : undefined;
}

function supportsGoogleThinking(selection: ResolvedModelSelection) {
  return selection.providerProtocol === "google" || selection.modelConfig?.providerOptions?.google?.thinking !== undefined;
}
