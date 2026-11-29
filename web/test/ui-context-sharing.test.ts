import assert from "node:assert/strict";
import { after, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
after(() => { if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage); else Reflect.deleteProperty(globalThis, "localStorage"); });
const server = await createTestViteServer();
const context = await server.ssrLoadModule("/src/state/uiContextStore.ts");
const { prepareStudioUIContext } = await server.ssrLoadModule("/src/studio/prepareUIContext.ts");
const pages = await server.ssrLoadModule("/src/studio/page/drafts.ts");
const sheets = await server.ssrLoadModule("/src/studio/sheetDrafts.ts");
const { studioKeys } = await server.ssrLoadModule("/src/studio/client.ts");

for (const kind of ["page", "sheet", "widget"]) test(`${kind}: split shares one context, replacing/removing a pane revokes only its current reference`, () => {
  const resource = { type: "ui_context", surface: "studio", resource: "studio_item", id: "content-id", name: "Shared", kind };
  context.setVisibleUIContext("a", resource, ["a", "b"]);
  assert.equal(context.getVisibleUIContext("a"), resource);
  assert.equal(context.getVisibleUIContext("b"), resource);
  assert.equal(context.getVisibleUIContext("c"), undefined);
  context.setVisibleUIContext("a", resource, ["a", "c"]);
  assert.equal(context.getVisibleUIContext("b"), undefined);
  assert.equal(context.getVisibleUIContext("c"), resource);
  context.clearVisibleUIContext("b");
  assert.equal(context.getVisibleUIContext("a"), resource, "departing secondary must not clear the owner's context");
  context.setVisibleUIContext("a", undefined, ["a", "c"]);
  assert.equal(context.getVisibleUIContext("a"), undefined);
  assert.equal(context.getVisibleUIContext("c"), undefined);
});

test("browser and project context keep their existing session boundary; switching resources replaces both Studio references", () => {
  for (const surface of ["browser", "project", "file_preview"]) {
    const resource = { type: "ui_context", surface, id: "private" };
    context.setVisibleUIContext("a", resource, ["b"]);
    assert.equal(context.getVisibleUIContext("a"), resource);
    assert.equal(context.getVisibleUIContext("b"), undefined);
  }
  const resource = { type: "ui_context", surface: "studio", resource: "studio_item", id: "new-page", kind: "page" };
  context.setVisibleUIContext("b", resource, ["a", "b"]);
  context.clearVisibleUIContext("a");
  assert.equal(context.getVisibleUIContext("a").id, "new-page");
  context.clearVisibleUIContext("b");
  assert.equal(context.getVisibleUIContext("a"), undefined);
});

test("Page context saves the shared draft before submission; failures preserve it and block stale reads", async t => {
  const client = new QueryClient(), original = globalThis.fetch;
  const base = { itemID: "page", body: "Before", contentHash: "a".repeat(64), revisionID: "b".repeat(64) };
  const resource = { type: "ui_context", surface: "studio", resource: "studio_item", id: "page", kind: "page" };
  const writes: any[] = [];
  t.after(() => { globalThis.fetch = original; pages.discardPageDraft("page"); client.clear(); });
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)); writes.push(request);
    return Response.json({ ...base, body: request.body });
  };
  pages.changePageDraft("page", "Human edits", base, "token", client);
  await prepareStudioUIContext(resource, "token", client, "Save first");
  assert.equal(writes[0].body, "Human edits");
  assert.equal(pages.usePageDrafts.getState().drafts.page, undefined);
  pages.changePageDraft("page", "Keep my draft", base, "token", client);
  globalThis.fetch = async () => { throw new Error("offline"); };
  await assert.rejects(prepareStudioUIContext(resource, "token", client, "Save first"), /Save first/);
  assert.equal(pages.usePageDrafts.getState().drafts.page.body, "Keep my draft");
});

test("Sheet context saves pending cells; widget context does not touch storage", async t => {
  const client = new QueryClient(), original = globalThis.fetch;
  const base = { itemID: "sheet", contentHash: "a".repeat(64), revisionID: "b".repeat(64), body: {
    columns: [{ id: "title", name: "Title", type: "text" }], rows: [{ id: "row", cells: { title: "Before" } }],
  } };
  client.setQueryData(studioKeys.content("sheet"), base);
  const writes: any[] = [];
  t.after(() => { globalThis.fetch = original; sheets.discardSheetDraft("sheet"); client.clear(); });
  globalThis.fetch = async (_url, init) => {
    if (init?.method === "POST") { writes.push(JSON.parse(String(init.body))); base.body.rows[0].cells.title = "Human cell"; }
    return Response.json(base);
  };
  sheets.editSheetCell("sheet", "row", "title", "Human cell", "token", client);
  await prepareStudioUIContext({ surface: "studio", resource: "studio_item", id: "sheet", kind: "sheet" }, "token", client, "Save first");
  assert.equal(writes[0].operations[0].value, "Human cell");
  assert.equal(sheets.useSheetDrafts.getState().drafts.sheet, undefined);
  globalThis.fetch = async () => { throw new Error("Widget must not read or save native content"); };
  await prepareStudioUIContext({ surface: "studio", resource: "studio_item", id: "widget", kind: "widget" }, "token", client, "Save first");
});


test("pending saves and invalid drafts block submission while preserving human edits", async t => {
  const client = new QueryClient(), original = globalThis.fetch;
  let requests = 0;
  t.after(() => {
    globalThis.fetch = original;
    pages.discardPageDraft("busy-page");
    sheets.discardSheetDraft("busy-sheet");
    client.clear();
  });
  globalThis.fetch = async () => { requests++; throw new Error("Do not duplicate a pending save"); };
  for (const state of [{ saving: true }, { conflict: true }]) {
    pages.usePageDrafts.setState({ drafts: { "busy-page": { body: "Keep Page", base: { body: "Before" }, ...state } } });
    await assert.rejects(prepareStudioUIContext({ surface: "studio", resource: "studio_item", kind: "page", id: "busy-page" }, "token", client, "Save first"), /Save first/);
    assert.equal(pages.usePageDrafts.getState().drafts["busy-page"].body, "Keep Page");
  }
  const sheet = { itemID: "busy-sheet", body: { columns: [{ id: "number", name: "Count", type: "number" }], rows: [{ id: "r", cells: { number: 1 } }] } };
  client.setQueryData(studioKeys.content("busy-sheet"), sheet);
  const cells = { "r/number": { rowID: "r", columnID: "number", text: "not a number" } };
  for (const saving of [true, false]) {
    sheets.useSheetDrafts.setState({ drafts: { "busy-sheet": { operations: [], cells, saving } } });
    await assert.rejects(prepareStudioUIContext({ surface: "studio", resource: "studio_item", kind: "sheet", id: "busy-sheet" }, "token", client, "Save first"), /Save first/);
    assert.equal(sheets.useSheetDrafts.getState().drafts["busy-sheet"].cells["r/number"].text, "not a number");
  }
  assert.equal(requests, 0);
});
