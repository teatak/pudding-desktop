import test from "node:test";
import assert from "node:assert/strict";
import { preferredWidgetSessionIDs, widgetCandidateSessions } from "../src/studio/widgetSessions.ts";
import { createTestViteServer } from "./vite-test-server.ts";

test("widget players use current aliases and each Agent's own catalog without launching agents", async t => {
  const server = await createTestViteServer();
  const { listWidgetSessionCandidates } = await server.ssrLoadModule("/src/studio/widgetSessionCandidates.ts");
  const { useModelDisplayNameStore } = await server.ssrLoadModule("/src/state/modelDisplayNameStore.ts");
  const { codexModelCatalog, localAgentModelCatalog } = await server.ssrLoadModule("/src/lib/modelCatalog.ts");
  const { byKey } = useModelDisplayNameStore.getState();
  t.after(() => useModelDisplayNameStore.setState({ byKey }));
  const model = "gemini-4-hydrogen";
  useModelDisplayNameStore.getState().rememberProfiles([
    localAgentModelCatalog({ status: "ready", models: [{ id: model, displayName: "Gemini Hydrogen" }] }),
    localAgentModelCatalog({ status: "ready", models: [{ id: model, displayName: "Hydrogen Preview" }] },
      { id: "local_agent:custom", displayName: "Custom agent" }),
    codexModelCatalog([{ id: "gpt-test", displayName: "GPT Test Preview" }]),
    { id: "api", models: [{ id: model, displayName: "Old alias" }, { id: "claude-opus-5-5", displayName: "Removed alias" }] },
  ]);
  const sessions = [
    ["local_agent:antigravity", model], ["local_agent:custom", model], ["local_agent:codex", "gpt-test"],
    ["api", model], ["api", "claude-opus-5-5"], ["local_agent:other", model],
  ].map(([provider, model], index) => ({
    id: String(index), title: "Player", provider, model, activeMode: "chat", modeLease: "none",
    pinned: false, pinnedOrder: 0, approvalMode: "auto", running: false, backgroundProcessCount: 0,
    createdAt: "", updatedAt: "", lastActivityAt: "",
  }));
  t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path === "/sessions") return Response.json({ sessions });
    if (path === "/assistant") return Response.json({ assistant: null, memories: [] });
    if (path === "/providers") return Response.json({ providers: [{
      id: "api", displayName: "API", protocol: "openai-compatible", baseURL: "", apiKeySet: true,
      models: [{ id: model, displayName: "My model" }, { id: "claude-opus-5-5" }],
    }] });
    throw new Error("Unexpected request " + path);
  });
  const players = await listWidgetSessionCandidates("test");
  assert.deepEqual(players.map(({ model }: { model: { id: string; name: string } }) => [model.id, model.name]), [
    [model, "Gemini Hydrogen"], [model, "Hydrogen Preview"], ["gpt-test", "GPT Test Preview"],
    [model, "My model"], ["claude-opus-5-5", "Claude Opus 5.5"], [model, "Gemini 4 Hydrogen"],
  ]);
});

test("widget candidates include the existing assistant once without changing ordinary recent sessions", () => {
  const ordinary = [{id:"chat",title:"Normal chat"},{id:"archived",title:"Old chat",archivedAt:"2026-11-01"}];
  const assistant = {id:"assistant",title:"Original name",provider:"deepseek",model:"flash"};
  const candidates = widgetCandidateSessions(ordinary, assistant, "小布");
  assert.deepEqual(candidates.map(session => [session.id,session.title]), [[assistant.id,"小布"],["chat","Normal chat"]]);
  assert.equal(ordinary.length,2);
  assert.equal(assistant.title,"Original name");
  assert.equal(widgetCandidateSessions([assistant,...ordinary],assistant,"Renamed assistant").filter(session => session.id===assistant.id).length,1);
  assert.deepEqual(widgetCandidateSessions(ordinary),[ordinary[0]]);
  assert.deepEqual(widgetCandidateSessions(ordinary,{...assistant,archivedAt:"2026-11-01"}),[ordinary[0]]);
  assert.equal(widgetCandidateSessions(ordinary,assistant)[0].title,assistant.title);
});
test("Studio supplies no default binding even if conversation IDs remain in the route", () => {
  assert.deepEqual(
    preferredWidgetSessionIDs("library", {
      session: "a",
      split: "b",
      view: "studio",
    }),
    [],
  );
});
test("conversation defaults include both visible split sessions independent of focused side", () => {
  assert.deepEqual(preferredWidgetSessionIDs("a", { session: "a" }), ["a"]);
  for (const scope of ["a", "b"])
    assert.deepEqual(
      preferredWidgetSessionIDs(scope, { session: "a", split: "b" }),
      ["a", "b"],
    );
  assert.deepEqual(
    preferredWidgetSessionIDs("a", { session: "a", split: "a" }),
    ["a"],
  );
});
test("background pages prefer their own origin, never an unrelated visible conversation", () => {
  assert.deepEqual(
    preferredWidgetSessionIDs("a", { session: "c", split: "d" }),
    ["a"],
  );
  assert.deepEqual(
    preferredWidgetSessionIDs("a", {
      session: "a",
      split: "b",
      view: "studio",
    }),
    ["a"],
  );
});
