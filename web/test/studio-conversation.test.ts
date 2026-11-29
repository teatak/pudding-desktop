import assert from "node:assert/strict";
import { test } from "node:test";
import { clampConversationPosition, defaultConversationLayout, parseConversationLayout, resizeConversation } from "../src/studio/conversationLayout.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { prepareDraftText, prepareDraftUIContext } = await server.ssrLoadModule("/src/lib/prepareDraftText.ts");
const { useSessionDraftStore } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
const { captureConversationReference, prepareConversationReferences, createConversationSource, prepareConversationSubmission, createConversationReferenceTransfers } = await server.ssrLoadModule("/src/studio/conversationReferences.ts");
const { studioReferenceMessage, readStudioReferenceMessage } = await server.ssrLoadModule("/src/lib/studioReferences.ts");

test("expansion keeps the bottom-right anchor, narrow viewports clamp without overwriting the saved position", () => {
  const anchor = { right: 80, bottom: 72 };
  const viewport = { width: 1000, height: 800 };
  for (const height of [160, 560]) assert.deepEqual(clampConversationPosition(anchor, viewport, { width: 440, height }), anchor);
  assert.deepEqual(clampConversationPosition(anchor, { width: 320, height: 260 }, { width: 304, height: 244 }), { right: 8, bottom: 8 });
  assert.deepEqual(anchor, { right: 80, bottom: 72 });
});

test("invalid persisted layouts are rejected and edge positions are bounded", () => {
  assert.equal(parseConversationLayout(null), undefined);
  assert.equal(parseConversationLayout({ ...defaultConversationLayout, mode: "invalid" }), undefined);
  assert.equal(parseConversationLayout({ ...defaultConversationLayout, position: { right: NaN, bottom: 5 } }), undefined);
  assert.deepEqual(parseConversationLayout({ ...defaultConversationLayout, dockY: 20 }).dockY, 1);
});

test("reference preparation keeps exactly the same retry payload across surface changes, while later edits use a new snapshot", async () => {
  const state = useSessionDraftStore.getState();
  state.setText("retry", "Explain this selection");
  state.setStudioReferences("retry", [{ id: "quote", kind: "widget", itemID: "widget", name: "Widget", revision: "v1" }]);
  const first = state.prepareSubmission("retry");
  let saves = 0;
  const prepare = async () => { saves++; return { text: "Saved selection at v2" }; };
  assert.deepEqual(await Promise.all([prepareDraftText(first, prepare), prepareDraftText(first, prepare)]), ["Saved selection at v2", "Saved selection at v2"]);
  assert.equal(await prepareDraftText(state.prepareSubmission("retry")), "Saved selection at v2", "a retry in the main conversation keeps its prepared context");
  assert.equal(saves, 1);
  state.setText("retry", "Changed request");
  const edited = state.prepareSubmission("retry");
  assert.notEqual(edited.clientMessageID, first.clientMessageID);
  assert.match(await prepareDraftText(edited), /Changed request/);
});

test("a rejected source validation can be retried without clearing any draft cards", async () => {
  const state = useSessionDraftStore.getState();
  state.setText("validate", "Question");
  state.setAttachments("validate", [{ id: "upload", name: "image.png", status: "uploading", size: 10 }]);
  const snapshot = state.prepareSubmission("validate");
  await assert.rejects(prepareDraftText(snapshot, async () => { throw new Error("save failed"); }), /save failed/);
  assert.equal(await prepareDraftText(snapshot, async () => ({ text: "Saved" })), "Saved");
  assert.equal(state.ensure("validate").attachments[0].id, "upload");
  assert.equal(state.ensure("validate").text, "Question");
});

test("references keep their source validation after the composer moves to another canvas", async () => {
  const reference = { id: "original", kind: "widget", itemID: "source", name: "Source", revision: "v1" };
  let valid = false;
  captureConversationReference(reference, async (_text, references) => {
    if (!valid) throw new Error("source changed");
    return { text: studioReferenceMessage("", references.map(reference => ({ ...reference, revision: "v2" }))) };
  });
  await assert.rejects(prepareConversationReferences([reference]), /source changed/);
  valid = true;
  const prepared = await prepareConversationReferences([reference]);
  assert.equal(prepared[0].revision, "v2");
  assert.equal(reference.revision, "v1", "preparation never rewrites the draft's original snapshot");
});


test("multiple selections use the latest source callback and save only once per submission", async () => {
  const first = { id: "first", kind: "page", itemID: "note", name: "Note", selectedText: "First", startLine: 1, endLine: 1, startColumn: 1, endColumn: 5, coordinates: "1-based lines and UTF-16 columns, inclusive end" };
  const second = { ...first, id: "second", selectedText: "Second" };
  let oldCalls = 0, saves = 0;
  const current = { current: async () => { oldCalls++; throw new Error("stale closure"); } };
  const source = createConversationSource(current);
  captureConversationReference(first, source);
  current.current = async (text, references) => {
    saves++;
    assert.deepEqual(references, [first, second]);
    return { text: studioReferenceMessage(text, references.map(reference => ({ ...reference, revision: "saved" }))) };
  };
  captureConversationReference(second, source);
  const prepared = await prepareConversationSubmission("Explain", [first, second]);
  assert.equal(saves, 1);
  assert.equal(oldCalls, 0);
  assert.match(prepared.text, /Explain/);
  assert.deepEqual(readStudioReferenceMessage(prepared.text).references.map(reference => reference.revision), ["saved", "saved"]);
});

test("unquoted requests keep only user text; current-window identity travels separately", async () => {
  const result = await prepareConversationSubmission("Explain", []);
  assert.equal(result.text, "Explain");
  assert.deepEqual(readStudioReferenceMessage(result.text).references, []);
});

test("an unchanged retry keeps its captured window or disabled context; editing creates a new snapshot", async () => {
  const state = useSessionDraftStore.getState();
  state.setText("context-retry", "Explain");
  const first = state.prepareSubmission("context-retry");
  const a = { type: "ui_context", surface: "studio", resource: "studio_item", kind: "page", id: "a" };
  const b = { ...a, id: "b" };
  let preparations = 0;
  const prepare = async context => { preparations++; return context; };
  assert.equal(await prepareDraftUIContext(first, a, prepare), a);
  assert.equal(await prepareDraftUIContext(state.prepareSubmission("context-retry"), b, prepare), a);
  assert.equal(preparations, 1);
  state.setText("context-retry", "Explain a different page");
  const next = state.prepareSubmission("context-retry");
  assert.equal(await prepareDraftUIContext(next, b, prepare), b);
  state.setText("context-retry", "No context");
  const disabled = state.prepareSubmission("context-retry");
  assert.equal(await prepareDraftUIContext(disabled, undefined, prepare), undefined);
  assert.equal(await prepareDraftUIContext(disabled, b, prepare), undefined);
});

test("failed context saving can be retried without dropping the draft or treating failure as no context", async () => {
  const state = useSessionDraftStore.getState();
  state.setText("context-save", "Explain my edits");
  const draft = state.prepareSubmission("context-save");
  const context = { type: "ui_context", surface: "studio", id: "page" };
  await assert.rejects(prepareDraftUIContext(draft, context, async () => { throw new Error("save failed"); }), /save failed/);
  assert.equal(state.ensure("context-save").text, "Explain my edits");
  assert.equal(await prepareDraftUIContext(draft, context, async value => value), context);
});

test("selection transfer is per destination and accepts the same ID after removal or consumption", () => {
  const transfers = createConversationReferenceTransfers();
  const reference = { id: "same", kind: "widget", itemID: "widget", name: "Widget" };
  transfers.mark("session-a", [reference]);
  assert.deepEqual(transfers.pending("session-a", [reference]), []);
  assert.deepEqual(transfers.pending("session-b", [reference]), [reference]);
  transfers.mark("session-b", [reference]);
  assert.deepEqual(transfers.pending("queue-edit", [reference]), [reference]);
  transfers.forget(reference.id);
  assert.deepEqual(transfers.pending("session-a", [reference]), [reference]);
  transfers.mark("session-a", [reference]);
  transfers.retain([]);
  assert.deepEqual(transfers.pending("session-a", [reference]), [reference]);
});

test("resizing keeps opposite edges anchored, clamps minimum size and bounds, and restores legacy layouts", () => {
  const viewport = { width: 1000, height: 800 }, size = { width: 440, height: 560 }, position = { right: 40, bottom: 40 };
  const expanded = resizeConversation(position, size, viewport, "nw", -100, -100);
  assert.deepEqual(expanded, { position, size: { width: 540, height: 660 } });
  const bounded = resizeConversation(position, size, viewport, "se", 500, 500);
  assert.deepEqual(bounded, { position: { right: 8, bottom: 8 }, size: { width: 472, height: 592 } });
  assert.deepEqual(resizeConversation(position, size, viewport, "nw", 1000, 1000).size, { width: 280, height: 260 });
  assert.deepEqual(parseConversationLayout(defaultConversationLayout).size, { width: 280, height: 260 });
  assert.deepEqual(parseConversationLayout({ ...defaultConversationLayout, size: undefined }).size, { width: 280, height: 260 });
  assert.deepEqual(parseConversationLayout({ ...defaultConversationLayout, size: expanded.size }).size, expanded.size);
  assert.deepEqual(parseConversationLayout({ ...defaultConversationLayout, size: { width: NaN, height: 200 } }).size, { width: 280, height: 260 });
  assert.deepEqual(parseConversationLayout({ ...defaultConversationLayout, size: { width: 400, height: Infinity } }).size, { width: 400, height: 260 });
});
