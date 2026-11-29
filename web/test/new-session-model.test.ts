import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { resolveNewSessionModel } = await server.ssrLoadModule("/src/lib/newSessionModel.ts");
const profiles = [{ id: "provider", protocol: "openai-compatible", models: [
  { id: "retired", configuration: { id: "retired", unavailable: true } },
  { id: "default", configuration: { id: "default", providerOptions: { openai: { reasoning_effort: "high" } } } },
  { id: "recent", configuration: { id: "recent" } },
] }];
const recent = { provider: "provider", model: "recent", reasoningEffort: "max", lastActivityAt: "2026-10-20T10:00:00Z" };

test("a valid remembered choice uses that model's latest effort preference", () => {
  assert.deepEqual(resolveNewSessionModel(profiles, recent, [recent], { "provider:recent": "xhigh" }), {
    provider: "provider", model: "recent", reasoningEffort: "xhigh",
  });
});

test("removed or unavailable choices fall back to the most recently active available session", () => {
  const history = [
    { ...recent, model: "default", lastActivityAt: "2026-10-18T10:00:00Z" },
    { ...recent, model: "retired", lastActivityAt: "2026-10-21T10:00:00Z" },
    { ...recent, model: "default", archivedAt: "2026-10-21T10:00:00Z", lastActivityAt: "2026-10-22T10:00:00Z" },
    recent,
  ];
  for (const model of ["missing", "retired"]) assert.deepEqual(
    resolveNewSessionModel(profiles, { provider: "provider", model }, history, {}), recentSelection(),
  );
  assert.equal(history[0].model, "default", "resolution does not reorder the sessions cache");
});

test("without history the first available catalog entry supplies the fallback and configured effort", () => {
  assert.deepEqual(resolveNewSessionModel(profiles, {}, [], {}), { provider: "provider", model: "default", reasoningEffort: "high" });
  assert.equal(resolveNewSessionModel([{ ...profiles[0], models: [profiles[0].models[0]] }], recent, [recent], {}), undefined);
  assert.equal(resolveNewSessionModel([], recent, [recent], {}), undefined);
});

test("unsupported or obsolete effort values are normalized for the chosen model", () => {
  assert.equal(resolveNewSessionModel(profiles, recent, [recent], { "provider:recent": "obsolete" }).reasoningEffort, "medium");
  const nonReasoning = [{ id: "provider", protocol: "anthropic", models: [{ id: "plain-model" }] }];
  assert.deepEqual(resolveNewSessionModel(nonReasoning, { provider: "provider", model: "plain-model" }, [], { "provider:plain-model": "max" }), {
    provider: "provider", model: "plain-model", reasoningEffort: "",
  });
});

function recentSelection() { return { provider: "provider", model: "recent", reasoningEffort: "max" }; }
