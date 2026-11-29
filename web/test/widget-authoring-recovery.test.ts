import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { createWidgetSourceTools } = await server.ssrLoadModule("/src/mcp/widgetSourceTools.ts");
const { registerWidgetInspector } = await server.ssrLoadModule("/src/studio/runtime.ts");
const { closeWidgetPreview, getWidgetPreviews, showWidgetPreview } = await server.ssrLoadModule("/src/studio/previewRuntime.ts");
test.after(() => server.close());
const hash = "a".repeat(64), date = "2026-10-31T00:00:00Z";
const widget = { id: "fixture", kind: "widget", name: "Fixture", revision: 1, headRevision: hash, activeRevision: hash,
  bindings: {}, bindingVersion: 1, deleted: false, createdAt: date, updatedAt: date };
const mount = { id: "mount", itemID: widget.id, sessionID: "owner", kind: "widget", revision: 1, visible: true, createdAt: date, updatedAt: date };
const source = { kind: "widget", revision: { itemID: widget.id, hash, parentRevision: "", clientRequestID: "source", createdAt: date },
  package: { files: {} }, manifest: { schemaVersion: 1, sdkVersion: "1", entry: "src/App.tsx", sources: {}, operations: {} } };
const inspection = { text: "Useful page text", controls: [], errors: ["Author render error"], requests: [],
  layout: { viewportWidth: 800, viewportHeight: 600, documentWidth: 800, horizontalOverflow: false } };
const fixture = (t: TestContext) => {
  const client = new QueryClient();
  client.setQueryData(["widget-build", widget.id, hash], { revisionHash: hash, sdkVersion: "1", compilerVersion: "test", dependencyHash: hash, ok: true, diagnostics: [] });
  t.after(() => { client.clear(); closeWidgetPreview(); });
  t.mock.method(globalThis, "fetch", async (url: unknown) => {
    const route = String(url);
    if (route.endsWith(`/revisions/${hash}`)) return Response.json(source);
    if (route.endsWith("/open")) return Response.json(mount);
    if (route === `/studio/items/${widget.id}` || route.endsWith("/draft/commit")) return Response.json(widget);
    throw new Error(`Unexpected fixture request ${route}`);
  });
  const tools = createWidgetSourceTools("token", client);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await tools.find((tool: { name: string }) => tool.name === name).handler({ id: widget.id, ...args, _pudding_session_id: "owner" });
    return JSON.parse(result.content[0].text);
  };
};

test("committing in one session does not dismiss another session's preview of the same widget", async t => {
  const call = fixture(t);
  for (const sessionID of ["owner", "other"]) showWidgetPreview({ sessionID, id: widget.id, mountID: mount.id, revisionHash: hash });
  await call("widget_commit", { expectedDraftHash: hash, clientRequestID: "commit-1" });
  assert.equal(getWidgetPreviews().owner, undefined);
  assert.equal(getWidgetPreviews().other.revisionHash, hash);
});

test("reading and debugging an uncommitted widget give a concrete next step", async t => {
  const call = fixture(t);
  t.mock.method(globalThis, "fetch", async (url: unknown) => {
    assert.equal(String(url), `/studio/items/${widget.id}`);
    return Response.json({ ...widget, headRevision: "", activeRevision: "" });
  });
  for (const name of ["widget_read", "widget_preview", "widget_inspect"]) {
    const result = await call(name);
    assert.equal(result.code, "widget_revision_required");
    assert.match(result.nextStep, /widget_commit/);
  }
});

test("inspection returns the actual initialization failure and a reload recovery path", async t => {
  const call = fixture(t);
  t.after(registerWidgetInspector(`${widget.id}:${hash}:1`, async () => inspection, () => true, () => false, "owner", {
    state: () => ({ targetID: "failed", interactive: false, error: "Core page open failed" }), reload: () => {},
  }));
  const result = await call("widget_inspect");
  assert.equal(result.code, "widget_inspection_failed");
  assert.equal(result.page.status, "failed");
  assert.match(result.message, /Core page open failed/);
  assert.match(result.nextStep, /widget_reload/);
});

test("a missing screenshot preserves usable text and runtime error diagnostics", async t => {
  const call = fixture(t);
  t.after(registerWidgetInspector(`${widget.id}:${hash}:1`, async () => ({ ...inspection, screenshotError: "Capture unavailable" }), () => true, () => true, "owner"));
  const result = await call("widget_inspect");
  assert.equal(result.code, "widget_screenshot_unavailable");
  assert.equal(result.runtime.text, inspection.text);
  assert.deepEqual(result.runtime.errors, inspection.errors);
  assert.match(result.message, /Capture unavailable/);
  assert.equal(result.activation, undefined);
});
