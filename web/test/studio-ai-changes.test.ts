import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { selectedText } = await server.ssrLoadModule(
  "/src/lib/selectionComment.ts",
);
const { studioReferenceMessage, readStudioReferenceMessage } = await server.ssrLoadModule("/src/lib/studioReferences.ts");
const { validateSheetSelection, sheetReference } = await server.ssrLoadModule("/src/studio/sheetSelection.ts");
after(() => server.close());
test("table selections use stable cell IDs and preserve Unicode offsets after row reordering", () => {
  const value = "前😀 选中文字 后缀";
  const start = value.indexOf("选"), end = value.indexOf(" 后缀");
  const selection = { rowID: "row_a", rowNumber: 2, columnID: "c", value, start, end };
  const source = {
    itemID: "table_a", revisionID: "latest",
    body: {
      columns: [{ id: "c", name: "正文", type: "text" }],
      rows: [{ id: "row_b", cells: { c: "other" } }, { id: "row_a", cells: { c: value } }],
    },
  };
  validateSheetSelection(selection, source);
  const reference = sheetReference({ id: source.itemID, name: "Table" }, source.body.columns[0], selection, source.revisionID);
  const context = reference.cell;
  assert.equal(context.rowID, "row_a");
  assert.equal(reference.columnID, "c");
  assert.equal(reference.revision, "latest");
  assert.equal(context.cellValue, value);
  assert.equal(context.selectedText, "选中文字");
  assert.equal(context.startOffset, 4);
  assert.equal(context.endOffset, end);
});
test("table selections reject changed or deleted cells instead of moving the request", () => {
  const selection = { rowID: "a", columnID: "c", value: "before", start: 0, end: 6 };
  for (const body of [
    { columns: [{ id: "c" }], rows: [{ id: "a", cells: { c: "after" } }] },
    { columns: [{ id: "c" }], rows: [] },
    { columns: [], rows: [{ id: "a", cells: { c: "before" } }] },
  ]) assert.throws(() => validateSheetSelection(selection, { body }), /selectionComment.changed/);
});
test("rewrite selection uses inclusive editor positions and prompts preserve explicit item and column identities", () => {
  assert.equal(
    selectedText("prefix 中文\nsecond line\nsuffix", {
      startLine: 1,
      startColumn: 8,
      endLine: 2,
      endColumn: 6,
    }),
    "中文\nsecond",
  );
  const reference = { ...sheetReference({ id: "table_id", name: "Name" }, { id: "column_id", name: "Result" }, undefined, "revision"), id: "ref" };
  const text = studioReferenceMessage("Keep original", [reference]);
  assert.deepEqual(readStudioReferenceMessage(text), { text: "Keep original", references: [reference] });
  assert.match(text, /table_id/);
  assert.match(text, /column_id/);
});
