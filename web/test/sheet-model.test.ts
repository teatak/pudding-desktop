import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const model = await server.ssrLoadModule("/src/studio/sheetModel.ts");
after(() => server.close());
const body = () => ({
  columns: [
    { id: "a", name: "Text", type: "text" },
    { id: "b", name: "Number", type: "number" },
  ],
  rows: [
    { id: "r1", cells: { a: "One", b: 1 } },
    { id: "r2", cells: { a: "Two", b: 2 } },
  ],
});
test("CSV import/export retains Unicode, quotes, newlines, empty cells and formula-looking text", () => {
  const csv =
    'Title,Value\r\n"中文,😀","two\nlines"\r\n"a""quote",0012\r\n=SUM(A1),\r\n';
  const table = model.importCSV(csv);
  assert.deepEqual(
    model.parseDelimited(model.toCSV(table)),
    model.parseDelimited(csv),
  );
  assert.equal(table.rows[1].cells[table.columns[1].id], "0012");
  assert.equal(table.rows[2].cells[table.columns[0].id], "=SUM(A1)");
  for (const invalid of [
    "A,B\n1\n",
    "A,\n1,2\n",
    'A\n"unclosed',
    'A\n"closed"bad',
  ])
    assert.throws(() => model.importCSV(invalid));
});
test("typed spreadsheet paste is atomic, appends stable rows and follows visible row IDs", () => {
  const original = body();
  const operations = model.pasteSheetRegion(
    original,
    ["r2", "r1"],
    "r2",
    "a",
    "Second\t4\r\nFirst\t3\r\nThird\t5\r\n",
  );
  const result = model.applySheetOperations(original, operations);
  assert.equal(result.rows[0].id, "r1");
  assert.equal(result.rows[0].cells.a, "First");
  assert.equal(result.rows[1].id, "r2");
  assert.equal(result.rows[1].cells.b, 4);
  assert.equal(result.rows[2].cells.b, 5);
  assert.match(result.rows[2].id, /^row_/);
  assert.throws(() =>
    model.pasteSheetRegion(original, ["r1", "r2"], "r1", "a", "Changed\twrong"),
  );
  assert.deepEqual(original, body());
});
test("column conversion, movement and deletion preserve identities and reject invalid cells", () => {
  const original = body();
  const result = model.applySheetOperations(original, [
    {
      kind: "update_column",
      columnID: "b",
      column: { id: "b", name: "As text", type: "text" },
    },
    { kind: "set_cell", rowID: "r1", columnID: "b", value: "1" },
    { kind: "set_cell", rowID: "r2", columnID: "b", value: "2" },
    { kind: "move_column", columnID: "b", beforeID: "a" },
    { kind: "move_row", rowID: "r2", beforeID: "r1" },
  ]);
  assert.equal(result.columns[0].id, "b");
  assert.equal(result.rows[0].id, "r2");
  const deleted = model.applySheetOperations(result, [
    { kind: "delete_column", columnID: "a" },
  ]);
  assert.equal(Object.hasOwn(deleted.rows[0].cells, "a"), false);
  assert.throws(() =>
    model.applySheetOperations(original, [
      { kind: "set_cell", rowID: "missing", columnID: "a", value: "lost" },
    ]),
  );
  for (const [type, valid, invalid] of [
    ["date", "2024-02-29", "2025-02-29"],
    ["number", "1.25", "NaN"],
    ["checkbox", "false", "yes"],
    ["select", "Yes", "No"],
    ["link", "https://example.com", "javascript:alert(1)"],
  ]) {
    model.parseSheetCell({ type, options: ["Yes"] }, valid);
    assert.throws(() =>
      model.parseSheetCell({ type, options: ["Yes"] }, invalid),
    );
  }
});
