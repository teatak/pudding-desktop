import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { cleanModelDisplayName, formatModelLabel } = await server.ssrLoadModule("/src/lib/model.ts");

test("cleanModelDisplayName 剥离斜杠渠道前缀", () => {
  assert.equal(cleanModelDisplayName("OpenRouter / Free"), "Free");
  assert.equal(cleanModelDisplayName("Z Ai / GLM 5.3 Flash"), "GLM 5.3 Flash");
  assert.equal(cleanModelDisplayName("DeepSeek / DeepSeek V4.1 Flash"), "DeepSeek V4.1 Flash");
});

test("cleanModelDisplayName 剥离冒号厂商前缀与冗余后缀", () => {
  assert.equal(cleanModelDisplayName("Qwen: Qwen3.8 27B (free)"), "Qwen3.8 27B");
  assert.equal(cleanModelDisplayName("GLM 5.2 (Free)"), "GLM 5.2");
  assert.equal(cleanModelDisplayName("Z.ai: GLM 5.3 Flash"), "GLM 5.3 Flash");
  assert.equal(cleanModelDisplayName("Z.ai: GLM 5.3 Flash (batch)"), "GLM 5.3 Flash");
  assert.equal(cleanModelDisplayName("Meta: Llama 3.3 70B Instruct (free)"), "Llama 3.3 70B Instruct");
  assert.equal(cleanModelDisplayName("inclusionAI: Ling 3.0 Flash VL (free)"), "Ling 3.0 Flash VL");
});

test("cleanModelDisplayName 保留合法模型名与自定义中文命名", () => {
  assert.equal(cleanModelDisplayName("Free"), "Free");
  assert.equal(cleanModelDisplayName("DeepSeek Flash"), "DeepSeek Flash");
  assert.equal(cleanModelDisplayName("我的助手: 测试模型"), "我的助手: 测试模型");
});

test("formatModelLabel 未提供 displayName 时使用 tail id 格式化", () => {
  assert.equal(formatModelLabel("qwen/qwen3.8-27b:free", "Qwen: Qwen3.8 27B (free)"), "Qwen3.8 27B");
  assert.equal(formatModelLabel("z-ai/glm-5.3-flash", "Z Ai / GLM 5.3 Flash"), "GLM 5.3 Flash");
  assert.equal(formatModelLabel("gemini-4-neon", "Work: Gemini Neon"), "Work: Gemini Neon");
  assert.equal(formatModelLabel("qwen/qwen3.8-27b:free", "工作 / 快速"), "工作 / 快速");
  assert.equal(formatModelLabel("deepseek-v4-pro"), "DeepSeek V4 Pro");
  assert.equal(formatModelLabel("xiaomi/mimo-v2.6-flash"), "MiMo V2.6 Flash");
  assert.equal(formatModelLabel("mimo-v2.6-pro", ""), "MiMo V2.6 Pro");
  assert.equal(formatModelLabel("deepseek-flash", "  "), "DeepSeek Flash");
  assert.equal(formatModelLabel("deepseek-flash", "Deepseek custom"), "Deepseek custom");
  assert.equal(formatModelLabel("mimo-v2.6-pro", "Mimo custom"), "Mimo custom");
});

test("导入时补全的默认名称和直接按 ID 显示的名称一致", async () => {
  const { mergeProviderModelCandidate } = await server.ssrLoadModule("/src/provider/presets.ts");
  for (const id of ["qwen/qwen-turbo:free", "qwen/qwen-turbo:batch"]) {
    const imported = mergeProviderModelCandidate({ id }, undefined, "openai-compatible");
    assert.equal(formatModelLabel(id), "Qwen Turbo");
    assert.equal(formatModelLabel(imported.id, imported.displayName), formatModelLabel(id));
  }
});

test("Claude ID 的版本号保留小数点，日期、其他模型和已有名称不改写", () => {
  assert.equal(formatModelLabel("claude-opus-5-5"), "Claude Opus 5.5");
  assert.equal(formatModelLabel("anthropic/claude-sonnet-5-5-high"), "Claude Sonnet 5.5 High");
  assert.equal(formatModelLabel("claude-3-5-haiku-20241022"), "Claude 3.5 Haiku 20241022");
  assert.equal(formatModelLabel("claude-opus-4-20250514"), "Claude Opus 4 20250514");
  assert.equal(formatModelLabel("gpt-5.4-2026-03-05"), "GPT 5.4 2026 03 05");
  assert.equal(formatModelLabel("claude-opus-5-5", "私有模型 5 5"), "私有模型 5 5");
  assert.equal(formatModelLabel("minimax-m4"), "MiniMax M4");
});
