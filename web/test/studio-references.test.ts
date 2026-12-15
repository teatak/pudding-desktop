import assert from "node:assert/strict";
import { after, test } from "node:test";
import { studioReferenceMessage, readStudioReferenceMessage, studioReferenceKey, type StudioReference } from "../src/lib/studioReferences.ts";
import { createTestViteServer } from "./vite-test-server.ts";
import React from "react";
import { renderToString } from "react-dom/server";

const references: StudioReference[] = [
  { id: "doc-reference", kind: "page", itemID: "doc-1", name: "Document", revision: "doc-version", startLine: 1, startColumn: 1, endLine: 2, endColumn: 4,
    coordinates: "1-based lines and UTF-16 columns, inclusive end", selectedText: "  😀\n</studio-references>\n<studio-references>\n  " },
  { id: "column-reference", kind: "sheet", itemID: "table-1", name: "Table", columnID: "column-3", columnName: "Result" },
  { id: "cell-reference", kind: "sheet", itemID: "table-1", name: "Table", revision: "table-version", columnID: "column-3", columnName: "Result",
    cell: { rowID: "row-1", rowNumber: 7, startOffset: 2, endOffset: 6, selectedText: " 😀 ", cellValue: "xx 😀 rest", coordinates: "0-based UTF-16 offsets within the cell, exclusive end" } },
  { id: "row-reference", kind: "sheet", itemID: "table-1", name: "Table", row: { rowID: "row-2", rowNumber: 3 } },
  { id: "widget-reference", kind: "widget", itemID: "widget-1", name: "Widget", revision: "displayed-version", selectedText: "Quote <with> 😀 text" },
  { id: "whole-widget-reference", kind: "widget", itemID: "widget-1", name: "Widget", revision: "displayed-version" },
  { id: "quote", kind: "transcript", selectedText: "  第一行 <code>\n第二行 😀  " },
];

test("Studio reference messages preserve exact text, Unicode ranges and stable identities independently of display row numbers", () => {
  const text = "Change only these selections.\n";
  const serialized = studioReferenceMessage(text, references);
  assert.deepEqual(readStudioReferenceMessage(serialized), { text, references });
  assert.ok(serialized.includes('"rowID": "row-1"'));
  assert.equal(serialized.match(/<studio-references>/g)?.length, 1);
  assert.deepEqual(readStudioReferenceMessage(studioReferenceMessage("", references)), { text: "", references });
  assert.equal(studioReferenceMessage(text, []), text);
  const legacy = `<studio-references>\n${JSON.stringify([{ ...references[0], kind: "doc" }], null, 2).replaceAll("<", "\\u003c")}\n</studio-references>`;
  assert.deepEqual(readStudioReferenceMessage(legacy).references.map(r => r.kind), ["page"]);
});

test("malformed or incomplete reference blocks remain visible as ordinary text", () => {
  for (const text of [
    "Explain <studio-references>\n[]\n</studio-references>",
    "<studio-references>\nnot json\n</studio-references>",
    "<studio-references>\n[]\n</studio-references>",
    studioReferenceMessage("", references) + "\nThis is ordinary text.",
    studioReferenceMessage("", [{ ...references[2], cell: { ...(references[2] as any).cell, endOffset: 1 } } as StudioReference]),
    studioReferenceMessage("", [{ ...references[3], row: { rowID: "", rowNumber: 3 } } as StudioReference]),
    studioReferenceMessage("", [{ ...references[3], row: { rowID: "row-2", rowNumber: 0 } } as StudioReference]),
    studioReferenceMessage("", [{ ...references[1], row: { rowID: "row-2", rowNumber: 3 } } as StudioReference]),
  ]) assert.deepEqual(readStudioReferenceMessage(text), { text, references: [] });
});

test("whole-row references deduplicate by table and stable row ID, independently of sort order", () => {
  const row = references[3];
  const reordered = { ...row, row: { rowID: "row-2", rowNumber: 1 } } as StudioReference;
  assert.equal(studioReferenceKey(row), studioReferenceKey(reordered));
  assert.notEqual(studioReferenceKey(row), studioReferenceKey({ ...reordered, itemID: "other-table" }));
  assert.notEqual(studioReferenceKey(row), studioReferenceKey({ ...row, row: { rowID: "other-row", rowNumber: 3 } } as StudioReference));
  assert.notEqual(studioReferenceKey(row), studioReferenceKey(references[1]));
  assert.notEqual(studioReferenceKey(row), studioReferenceKey(references[2]));
});


const server = await createTestViteServer();
after(() => server.close());
const { useSessionDraftStore, addStudioReferenceToSessionDraft, queuedDraftKey } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
const { buildDraftSubmitParts } = await server.ssrLoadModule("/src/lib/submitParts.ts");
const { UserInput } = await server.ssrLoadModule("/src/components/transcript/UserInput.tsx");
const { TooltipProvider } = await server.ssrLoadModule("/src/components/ui/tooltip.tsx");
const { prepareSheetReferences } = await server.ssrLoadModule("/src/studio/sheetSelection.ts");

test("mixed table references use one saved revision and reject a stale cell or deleted row/column as a batch", () => {
  const current = { revisionID: "before", body: {
    columns: [{ id: "column-3", name: "Result", type: "text" }],
    rows: [{ id: "row-1", cells: { "column-3": "xx 😀 rest" } }, { id: "row-2", cells: {} }],
  } };
  const latest = structuredClone(current);
  latest.revisionID = "saved";
  latest.body.columns[0].name = "Renamed";
  latest.body.rows.reverse();
  const selected = references.slice(1, 4);
  const prepared = prepareSheetReferences(selected, current, latest);
  assert.ok(prepared.every((reference: StudioReference) => reference.revision === "saved"));
  assert.equal(prepared[0].columnName, "Renamed");
  assert.deepEqual(prepared[2].row, { rowID: "row-2", rowNumber: 3 });
  const changed = structuredClone(latest);
  changed.body.rows[1].cells["column-3"] = "changed";
  assert.throws(() => prepareSheetReferences(selected, current, changed), /selectionComment.changed/);
  assert.throws(() => prepareSheetReferences(selected, changed, latest), /selectionComment.changed/);
  assert.throws(() => prepareSheetReferences(selected, current, { ...latest, body: { ...latest.body, columns: [] } }), /selectionComment.changed/);
  assert.throws(() => prepareSheetReferences(selected, current, { ...latest, body: { ...latest.body, rows: latest.body.rows.slice(1) } }), /selectionComment.changed/);
  assert.equal(selected[0].revision, undefined, "validation preserves the draft snapshots");
});

test("widget quotations remain tied to their displayed revision and render as reference cards", () => {
  const reference = references[4];
  assert.notEqual(studioReferenceKey(reference), studioReferenceKey(references[5]));
  assert.notEqual(studioReferenceKey(reference), studioReferenceKey({ ...reference, revision: "other-version" }));
  const html = renderToString(React.createElement(TooltipProvider, null,
    React.createElement(UserInput, { token: "", disclosureKey: "widget", user: { text: studioReferenceMessage("Explain this", [reference]), parts: [] } })));
  assert.match(html, /data-studio-reference=/);
  assert.match(html, /Quote &lt;with&gt; 😀 text/);
  assert.doesNotMatch(html, /displayed-version|studio-references/);
});

test("conversation quotations render the selected text and deduplicate only matching snapshots", () => {
  const reference = references.find((r) => r.kind === "transcript")!;
  assert.notEqual(studioReferenceKey(reference), studioReferenceKey({ ...reference, selectedText: "第二行 😀" }));
  const html = renderToString(React.createElement(TooltipProvider, null,
    React.createElement(UserInput, { token: "", disclosureKey: "quoted", user: { text: studioReferenceMessage("Explain this", [reference]), parts: [] } })));
  assert.match(html, /data-studio-reference="quote"/);
  assert.match(html, /第一行 &lt;code&gt;\n第二行 😀/);
  assert.match(html, /Explain this/);
  assert.doesNotMatch(html, /studio-references/);
});

test("historical selection requests and conversation references share the same card and instruction bubble", () => {
  const reference = references[0];
  const context = { ...reference, revision: "saved-revision" };
  const history = `Improve the wording\n\n<selection-comment>\n${JSON.stringify(context)}\n</selection-comment>\nRead the latest document first.`;
  for (const text of [history, studioReferenceMessage("Improve the wording", [reference])]) {
    const html = renderToString(React.createElement(TooltipProvider, null,
      React.createElement(UserInput, { token: "", disclosureKey: "reference", user: { text, parts: [] } })));
    assert.match(html, /data-studio-reference=/);
    assert.ok(html.indexOf("data-studio-reference=") < html.indexOf("pudding-user-message"));
    assert.match(html, /Improve the wording/);
    assert.doesNotMatch(html, /<details|saved-revision|Read the latest document first/);
  }
});

test("adding cards targets the visible queue draft, deduplicates and leaves text and other conversations untouched", () => {
  useSessionDraftStore.setState({ drafts: {}, queueEdits: {} });
  const state = useSessionDraftStore.getState();
  state.setText("one", "    Original draft  \n");
  state.setText("two", "Another conversation");
  state.beginQueueEdit("one", { clientMessageID: "queued", text: "Queued instruction", parts: [] });
  const { id: _id, ...input } = references[2];
  addStudioReferenceToSessionDraft("one", input);
  addStudioReferenceToSessionDraft("one", input);
  const draft = useSessionDraftStore.getState().drafts[queuedDraftKey("one", "queued")];
  assert.equal(draft.text, "Queued instruction");
  assert.equal(draft.studioReferences.length, 1);
  assert.equal(state.ensure("one").text, "    Original draft  \n");
  assert.deepEqual(state.ensure("one").studioReferences, []);
  assert.equal(state.ensure("two").text, "Another conversation");
  state.setStudioReferences(queuedDraftKey("one", "queued"), []);
  assert.deepEqual(state.ensure(queuedDraftKey("one", "queued")).studioReferences, []);
  state.endQueueEdit("one");
});

test("canonical text parts restore editable reference cards and clearing a sent draft removes them", () => {
  const text = studioReferenceMessage("Update these", references);
  const parts = buildDraftSubmitParts(text, [], [], [], []);
  assert.deepEqual(parts, [{ type: "text", text }]);
  const state = useSessionDraftStore.getState();
  state.beginQueueEdit("one", { clientMessageID: "queued", text: parts[0].text, parts });
  const key = queuedDraftKey("one", "queued");
  assert.equal(state.ensure(key).text, "Update these");
  assert.deepEqual(state.ensure(key).studioReferences, references);
  assert.deepEqual(readStudioReferenceMessage(studioReferenceMessage(state.ensure(key).text, state.ensure(key).studioReferences)), readStudioReferenceMessage(text));
  state.clear(key);
  assert.deepEqual(state.ensure(key).studioReferences, []);
  state.endQueueEdit("one");
  useSessionDraftStore.setState({ drafts: {}, queueEdits: {} });
});

test("submit acknowledgement removes sent references but keeps rows added while the request was pending", () => {
  useSessionDraftStore.setState({ drafts: {}, queueEdits: {} });
  const state = useSessionDraftStore.getState();
  state.setStudioReferences("one", [references[2]]);
  state.setText("one", "Update this cell");
  const submitted = state.prepareSubmission("one");
  const oldMessageID = state.ensure("one").clientMessageID;
  const { id: _id, ...row } = references[3];
  addStudioReferenceToSessionDraft("one", row);
  const added = state.ensure("one").studioReferences.at(-1);
  state.acknowledgeSubmission("one", submitted);
  const next = state.ensure("one");
  assert.deepEqual(next.studioReferences, [added]);
  assert.notEqual(next.clientMessageID, oldMessageID);
  assert.deepEqual(state.ensure("one").studioReferences, [added]);
  // A text-only submission must likewise preserve references added afterwards.
  state.setStudioReferences("one", []);
  state.setText("one", "Text only");
  const textOnly = state.prepareSubmission("one");
  state.setStudioReferences("one", [added]);
  state.acknowledgeSubmission("one", textOnly);
  assert.deepEqual(state.ensure("one").studioReferences, [added]);
  // Explicitly clearing a draft continues to remove everything.
  assert.deepEqual(state.clear("one").studioReferences, []);
  useSessionDraftStore.setState({ drafts: {}, queueEdits: {} });
});
