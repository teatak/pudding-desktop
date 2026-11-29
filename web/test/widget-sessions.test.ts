import test from "node:test";
import assert from "node:assert/strict";
import { preferredWidgetSessionIDs, widgetCandidateSessions } from "../src/studio/widgetSessions.ts";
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
