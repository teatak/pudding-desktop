import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { createWidgetSourceTools } = await server.ssrLoadModule("/src/mcp/widgetSourceTools.ts");
const { widgetTemplateFiles } = await server.ssrLoadModule("/src/studio/templates.ts");
const date = "2026-10-22T00:00:00Z", hash = "a".repeat(64);
const widget = (id: string) => ({ id, kind: "widget", name: "Original", revision: 1, headRevision: "", activeRevision: "", bindings: {}, bindingVersion: 1, deleted: false, createdAt: date, updatedAt: date });
const original = { ...widget("original"), headRevision: hash, activeRevision: hash, origin: { registryURL: "https://hub.test/widgets/registry.json", packageID: "test/hub/widgets/todo", version: "1.0.0", packageHash: hash, sourceHash: hash, copy: false } };
const call = (args: Record<string, unknown>, session = "session-a") => {
  // Recreate the runtime and QueryClient on every invocation: recovery must
  // depend on the request and persisted Core receipt, not a retained closure.
  const tools = createWidgetSourceTools("token", new QueryClient());
  return tools.find((t: any) => t.name === "widget_draft_open").handler({ ...args, _pudding_session_id: session })
    .then((r: any) => JSON.parse(r.content[0].text));
};

test("new widget retries reuse a scoped identity and one complete starter, without cleanup or file replay", async t => {
  const requests: any[] = [];
  let lose = true;
  const current = { ...widget("created"), name: "Renamed after creation", revision: 4 };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = JSON.parse(init.body); requests.push({ url: String(url), method: init.method, body });
    if (url === "/studio/items") {
      if (lose) { lose = false; throw new TypeError("committed create response lost"); }
      return Response.json(current);
    }
    assert.equal(url, "/studio/items/created/draft");
    assert.equal(init.method, "POST", "no DELETE or repeated template PUT after an uncertain creation");
    return Response.json({ widget: current, draftHash: "later-edit", baseRevisionHash: "", files: ["src/App.tsx", "src/UserEdit.tsx"] });
  });
  const args = { name: "Report", template: "report", clientRequestID: "report-creation-1" };
  await assert.rejects(call(args), /response lost/);
  const result = await call(args);
  assert.deepEqual(requests[1], requests[0]);
  assert.match(requests[0].body.clientRequestID, /^[a-f0-9]{64}$/);
  assert.deepEqual(requests[0].body.initialFiles, widgetTemplateFiles("report"));
  assert.equal(result.widget.name, current.name);
  assert.equal(result.draft.draftHash, "later-edit");
  assert.equal(requests.length, 3);
});

test("loss after creation or of the final tool result does not rotate the logical identity", async t => {
  const creations: any[] = [];
  let failDraft = true;
  const current = widget("created");
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.method, "POST");
    if (url === "/studio/items") {
      creations.push(JSON.parse(init.body));
      return Response.json(current);
    }
    assert.equal(url, "/studio/items/created/draft");
    if (failDraft) { failDraft = false; throw new TypeError("draft response lost"); }
    return Response.json({ widget: current, draftHash: "empty", baseRevisionHash: "", files: [] });
  });
  const args = { name: "Blank", clientRequestID: "blank-creation-1" };
  await assert.rejects(call(args), /draft response lost/);
  await call(args); // The MCP response may also be lost after the handler returns.
  await call(args);
  assert.equal(creations.length, 3);
  assert.deepEqual(creations[0], creations[1]);
  assert.deepEqual(creations[0], creations[2]);
  assert.deepEqual(creations[0].initialFiles, {});
});

test("first edit retry sends the same copy identity and returns the current independent draft", async t => {
  const forks: any[] = [];
  let lose = true;
  const copy = { ...original, id: "copy", name: "Later copy name", origin: { ...original.origin, copy: true }, revision: 3 };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === "/studio/items/original") return Response.json(original);
    if (url === "/studio/items/copy") return Response.json(copy);
    assert.equal(init.method, "POST");
    if (url === "/studio/items/original/draft") {
      forks.push(JSON.parse(init.body));
      if (lose) { lose = false; throw new TypeError("committed copy response lost"); }
    } else assert.equal(url, "/studio/items/copy/draft");
    return Response.json({ widget: copy, draftHash: "edited-copy", baseRevisionHash: hash, files: ["src/Edited.tsx"] });
  });
  const args = { id: original.id, clientRequestID: "edit-copy-creation" };
  await assert.rejects(call(args), /copy response lost/);
  const result = await call(args);
  assert.deepEqual(forks[0], forks[1]);
  assert.equal(result.widget.id, copy.id);
  assert.equal(result.widget.name, copy.name);
  assert.equal(result.draft.draftHash, "edited-copy");
  // Already-owned drafts need no creation ID and must not return to the original.
  assert.equal((await call({ id: copy.id })).widget.id, copy.id);
  assert.equal(forks.length, 2);
});

test("parallel retries share identity; explicit new intents and different sessions stay independent", async t => {
  const creations: any[] = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = JSON.parse(init.body);
    if (url === "/studio/items") {
      creations.push(body);
      return Response.json(widget(body.clientRequestID));
    }
    const id = String(url).split("/").at(-2)!;
    return Response.json({ widget: widget(id), draftHash: "empty", baseRevisionHash: "", files: [] });
  });
  const args = { name: "Same name", clientRequestID: "same-request-key" };
  const results = await Promise.all([call(args), call(args)]);
  assert.equal(results[0].widget.id, results[1].widget.id);
  assert.deepEqual(creations[0], creations[1]);
  const otherIntent = await call({ ...args, clientRequestID: "other-request-key" });
  const otherSession = await call(args, "session-b");
  assert.equal(new Set([results[0].widget.id, otherIntent.widget.id, otherSession.widget.id]).size, 3);
});

test("missing or invalid creation identity fails before any mutation", async t => {
  const requests: any[] = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, init });
    assert.equal(url, "/studio/items/original");
    assert.equal(init?.method, undefined);
    return Response.json(original);
  });
  await assert.rejects(call({ name: "New" }), /clientRequestID is required/);
  for (const clientRequestID of ["", "short", "has spaces", "x".repeat(101)])
    await assert.rejects(call({ name: "New", clientRequestID }), /clientRequestID/);
  assert.equal(requests.length, 0);
  await assert.rejects(call({ id: original.id }), /clientRequestID is required/);
  assert.equal(requests.length, 1);
});
