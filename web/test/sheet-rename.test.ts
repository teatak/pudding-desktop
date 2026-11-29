import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
after(() => server.close());
const { currentContentToolName } = await server.ssrLoadModule("/src/lib/contentToolCompat.ts");
const { toolIcon, toolDisplayName } = await server.ssrLoadModule("/src/lib/toolPresentation.ts");
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { readStudioReferenceMessage, studioReferenceMessage, studioReferenceKey } = await server.ssrLoadModule("/src/lib/studioReferences.ts");
const { filterComposerMentionReferences } = await server.ssrLoadModule("/src/components/composerMentionReferences.ts");
const { buildComposerMentionReferences } = await server.ssrLoadModule("/src/components/composerMentionData.ts");
const schemas = await server.ssrLoadModule("/contracts/studio.ts");

for (const [old, current] of [["builtin_table_create", "builtin_sheet_create"], ["builtin_table_read", "builtin_sheet_read"], ["builtin_table_update", "builtin_sheet_edit"]]) {
  test(`${old} retains the canonical sheet label, icon and event identity`, () => {
    assert.equal(currentContentToolName(old), current);
    assert.equal(currentContentToolName(current), current);
    assert.equal(toolIcon(old), toolIcon(current));
    for (const locale of ["zh-CN", "zh-TW", "en"]) {
      const t = (key: string) => translate(key, locale);
      const label = toolDisplayName(current, "", t);
      assert.equal(toolDisplayName(old, "", t), label);
      assert.ok(!label.includes("builtin_") && !label.includes("sheet.tool"));
    }
  });
}

test("sheet compatibility never renames document tools or invents aliases", () => {
  for (const name of ["builtin_table_edit", "builtin_sheet_update", "builtin_table_create_extra", "custom"]) assert.equal(currentContentToolName(name), name);
  assert.equal(currentContentToolName("builtin_doc_edit"), "builtin_page_edit");
  assert.equal(currentContentToolName("builtin_note_edit"), "builtin_page_edit");
  assert.equal(currentContentToolName(undefined), undefined);
});

test("old table reference cards project to sheet without losing IDs, coordinates or source text", () => {
  for (const details of [{ row: { rowID: "r", rowNumber: 2 } }, { columnID: "c", columnName: "列", cell: { rowID: "r", rowNumber: 2, startOffset: 0, endOffset: 3, coordinates: "0-based UTF-16 offsets within the cell, exclusive end", selectedText: "中😀", cellValue: "中😀" } }]) {
    const old = { id: "saved-reference", kind: "table", itemID: "table_old", name: "表格", revision: "immutable", ...details };
    const text = `保留\n\n<studio-references>\n${JSON.stringify([old])}\n</studio-references>`;
    const result = readStudioReferenceMessage(text);
    const canonical = { ...old, kind: "sheet" };
    assert.equal(result.text, "保留");
    assert.deepEqual(result.references, [canonical]);
    assert.equal(studioReferenceKey(result.references[0]), studioReferenceKey(canonical));
    assert.ok(studioReferenceMessage(result.text, result.references).includes('"kind": "sheet"'));
    assert.ok(text.includes('"kind":"table"'));
  }
});

test("new sheet mentions use sheet while old table namespaces remain searchable", () => {
  const item = { id: "table_original", kind: "sheet", name: "预算", icon: "table" };
  const refs = buildComposerMentionReferences({ plugins: [], skills: [], studioItems: [item], locale: "en", t: (key: string) => translate(key, "en"), token: "" });
  // The menu takes canonical items; filtering retains the original content ID.
  const reference = { kind: "sheet", id: item.id, label: item.name, description: "Sheet", insertText: `@sheet/${item.id}(${item.name})` };
  for (const query of ["sheet", "table", "sheet/table_original", "table/table_original"]) assert.deepEqual(filterComposerMentionReferences([reference], query), [reference]);
  assert.ok(refs.every((ref: { kind: string }) => ref.kind !== "table"));
  assert.equal(refs.find((ref: { kind: string }) => ref.kind === "sheet")?.insertText, reference.insertText);
});

test("shared sheet schemas keep typed operations and document table nodes distinct", () => {
  const body = { columns: [{ id: "c", name: "数字", type: "number" }], rows: [{ id: "r", cells: { c: 1 } }] };
  assert.deepEqual(schemas.sheetBody.parse(body), body);
  assert.equal(schemas.tableBody, undefined);
  assert.equal(schemas.sheetOperation.parse({ kind: "update_column", columnID: "c", column: body.columns[0] }).kind, "update_column");
});
