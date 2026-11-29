import { newClientID } from "@/lib/id";
import {
  sheetBody,
  sheetOperation,
  type SheetBody,
  type SheetCell,
  type SheetColumn,
  type SheetOperation,
} from "@/contracts/studio";
import policy from "@/contracts/studio.json";

export function parseSheetCell(column: SheetColumn, text: string): SheetCell {
  if (column.type === "text") {
    if (new TextEncoder().encode(text).length > policy.maxSheetCellBytes)
      throw new Error("sheet.error.cellSize");
    return text;
  }
  if (text === "") return null;
  switch (column.type) {
    case "number": {
      const value = Number(text);
      if (!text.trim() || !Number.isFinite(value))
        throw new Error("sheet.error.number");
      return value;
    }
    case "checkbox":
      if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
      throw new Error("sheet.error.checkbox");
    case "date": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text))
        throw new Error("sheet.error.date");
      const date = new Date(`${text}T00:00:00Z`);
      if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== text
      )
        throw new Error("sheet.error.date");
      return text;
    }
    case "select":
      if (!column.options?.includes(text))
        throw new Error("sheet.error.select");
      return text;
    case "link": {
      let url: URL;
      try {
        url = new URL(text);
      } catch {
        throw new Error("sheet.error.link");
      }
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname)
        throw new Error("sheet.error.link");
      return text;
    }
  }
}
export const cellText = (value: SheetCell | undefined) =>
  value == null ? "" : String(value);
export const newSheetID = (kind: "row" | "column") =>
  `${kind}_${newClientID().replaceAll("-", "")}`;

// A transient projection of canonical content plus unsaved operations. The
// server validates the same batch against its latest body inside the transaction.
export function applySheetOperations(
  body: SheetBody,
  operations: SheetOperation[],
): SheetBody {
  const out = structuredClone(body);
  const move = <T extends { id: string }>(
    items: T[],
    item: T,
    beforeID?: string,
  ) => {
    const at = beforeID
      ? items.findIndex((v) => v.id === beforeID)
      : items.length;
    if (at < 0) throw new Error("sheet.error.deleted");
    items.splice(at, 0, item);
  };
  for (const raw of operations) {
    const op = sheetOperation.parse(raw);
    const row =
      "rowID" in op ? out.rows.find((r) => r.id === op.rowID) : undefined;
    const column =
      "columnID" in op
        ? out.columns.find((c) => c.id === op.columnID)
        : undefined;
    if (("rowID" in op && !row) || ("columnID" in op && !column))
      throw new Error("sheet.error.deleted");
    switch (op.kind) {
      case "set_cell":
        if (
          Object.hasOwn(op, "expected") &&
          (row!.cells[op.columnID] ?? null) !== op.expected
        )
          throw new Error("sheet.error.conflict");
        if (op.value === null) delete row!.cells[op.columnID];
        else row!.cells[op.columnID] = op.value;
        break;
      case "add_row":
        if (out.rows.some((r) => r.id === op.row.id))
          throw new Error("sheet.error.duplicate");
        move(out.rows, structuredClone(op.row), op.beforeID);
        break;
      case "delete_row":
        out.rows.splice(out.rows.indexOf(row!), 1);
        break;
      case "move_row":
        if (op.beforeID !== op.rowID) {
          out.rows.splice(out.rows.indexOf(row!), 1);
          move(out.rows, row!, op.beforeID);
        }
        break;
      case "add_column":
        if (out.columns.some((c) => c.id === op.column.id))
          throw new Error("sheet.error.duplicate");
        move(out.columns, structuredClone(op.column), op.beforeID);
        break;
      case "update_column":
        if (op.column.id !== op.columnID)
          throw new Error("sheet.error.duplicate");
        out.columns[out.columns.indexOf(column!)] = structuredClone(op.column);
        break;
      case "delete_column":
        out.columns.splice(out.columns.indexOf(column!), 1);
        for (const r of out.rows) delete r.cells[op.columnID];
        break;
      case "move_column":
        if (op.beforeID !== op.columnID) {
          out.columns.splice(out.columns.indexOf(column!), 1);
          move(out.columns, column!, op.beforeID);
        }
        break;
    }
  }
  validateSheet(out);
  return out;
}
export function validateSheet(body: SheetBody) {
  sheetBody.parse(body);
  if (
    body.rows.length > policy.maxSheetRows ||
    body.columns.length > policy.maxSheetColumns ||
    new TextEncoder().encode(JSON.stringify(body)).length > policy.maxSheetBytes
  )
    throw new Error("sheet.error.size");
  const ids = new Set<string>();
  for (const column of body.columns) {
    if (ids.has(column.id)) throw new Error("sheet.error.duplicate");
    ids.add(column.id);
    if (
      !column.name.trim() ||
      new TextEncoder().encode(column.name).length > 200
    )
      throw new Error("sheet.error.columnName");
    if (
      (column.type !== "select" && column.options?.length) ||
      (column.options?.length ?? 0) > 100 ||
      new Set(column.options).size !== (column.options?.length ?? 0) ||
      column.options?.some(
        (v) => !v || new TextEncoder().encode(v).length > 200,
      )
    )
      throw new Error("sheet.error.options");
  }
  const rows = new Set<string>();
  const columns = new Map(body.columns.map((column) => [column.id, column]));
  for (const row of body.rows) {
    if (rows.has(row.id)) throw new Error("sheet.error.duplicate");
    rows.add(row.id);
    for (const [id, value] of Object.entries(row.cells)) {
      const column = columns.get(id);
      if (!column) throw new Error("sheet.error.deleted");
      if (value != null && parseSheetCell(column, cellText(value)) !== value)
        throw new Error(`sheet.error.${column.type}`);
    }
  }
}

// RFC 4180 quoting also covers the tab-delimited rectangles copied by Excel and
// Numbers. Never evaluate cells as formulas or trim their contents.
export function parseDelimited(input: string, delimiter = ","): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  if (!text) return [];
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else cell += c;
    } else if (c === delimiter) {
      row.push(cell);
      cell = "";
      closed = false;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      closed = false;
    } else if (c === '"' && !cell && !closed) quoted = true;
    else {
      if (closed || c === '"') throw new Error("sheet.error.csv");
      cell += c;
    }
  }
  if (quoted) throw new Error("sheet.error.csv");
  if (cell || row.length || closed || !/[\r\n]$/.test(text)) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
export function toCSV(body: SheetBody) {
  const quote = (text: string) =>
    /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  return (
    [
      body.columns.map((c) => c.name),
      ...body.rows.map((r) => body.columns.map((c) => cellText(r.cells[c.id]))),
    ]
      .map((row) => row.map(quote).join(","))
      .join("\r\n") + "\r\n"
  );
}
export function importCSV(text: string): SheetBody {
  const [header, ...rows] = parseDelimited(text);
  if (
    !header?.length ||
    header.some((name) => !name.trim()) ||
    rows.some((row) => row.length !== header.length)
  )
    throw new Error("sheet.error.csv");
  const columns = header.map((name) => ({
    id: newSheetID("column"),
    name,
    type: "text" as const,
  }));
  const body = {
    columns,
    rows: rows.map((values) => ({
      id: newSheetID("row"),
      cells: Object.fromEntries(
        columns.map((column, i) => [column.id, values[i]]),
      ),
    })),
  };
  validateSheet(body);
  return body;
}
export function pasteSheetRegion(
  body: SheetBody,
  rowIDs: string[],
  rowID: string,
  columnID: string,
  text: string,
): SheetOperation[] {
  const grid = parseDelimited(text, "\t");
  const startRow = rowIDs.indexOf(rowID),
    startColumn = body.columns.findIndex((c) => c.id === columnID);
  if (startRow < 0 || startColumn < 0) throw new Error("sheet.error.deleted");
  if (grid.some((row) => row.length + startColumn > body.columns.length))
    throw new Error("sheet.error.pasteColumns");
  const operations: SheetOperation[] = [];
  const targets = [...rowIDs];
  for (let y = 0; y < grid.length; y++) {
    const cells = Object.fromEntries(
      grid[y].map((text, x) => {
        const c = body.columns[startColumn + x];
        return [c.id, parseSheetCell(c, text)];
      }),
    );
    const target = targets[startRow + y];
    if (target) {
      for (const [id, value] of Object.entries(cells))
        operations.push({
          kind: "set_cell",
          rowID: target,
          columnID: id,
          value,
        });
    } else {
      const id = newSheetID("row");
      operations.push({ kind: "add_row", row: { id, cells } });
      targets.push(id);
    }
  }
  if (operations.length > policy.maxSheetOperations)
    throw new Error("sheet.error.batchSize");
  applySheetOperations(body, operations);
  return operations;
}
