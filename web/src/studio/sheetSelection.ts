import type { SheetContent } from "@/contracts/studio";
import type { StudioReference, StudioReferenceInput } from "@/lib/studioReferences";
import { cellText } from "./sheetModel";

export type SheetTextSelection = {
  rowID: string;
  rowNumber: number;
  columnID: string;
  value: string;
  start: number;
  end: number;
};

export function validateSheetSelection(selection: SheetTextSelection, source: SheetContent) {
  const column = source.body.columns.find((column) => column.id === selection.columnID);
  const row = source.body.rows.find((row) => row.id === selection.rowID);
  if (!column || !row || cellText(row.cells[column.id]) !== selection.value)
    throw new Error("selectionComment.changed");
}

export function prepareSheetReferences(references: StudioReference[], current: SheetContent, latest: SheetContent): StudioReference[] {
  return references.map((reference) => {
    if (reference.kind !== "sheet") throw new Error("selectionComment.changed");
    if ("row" in reference) {
      if (!latest.body.rows.some((row) => row.id === reference.row.rowID)) throw new Error("selectionComment.changed");
      return { ...reference, revision: latest.revisionID };
    }
    const column = latest.body.columns.find((column) => column.id === reference.columnID);
    if (!column) throw new Error("selectionComment.changed");
    if (reference.cell) {
      const cell = reference.cell;
      if (cell.cellValue === undefined) throw new Error("selectionComment.changed");
      const selection = { rowID: cell.rowID, rowNumber: cell.rowNumber, columnID: reference.columnID,
        value: cell.cellValue, start: cell.startOffset, end: cell.endOffset };
      validateSheetSelection(selection, current);
      validateSheetSelection(selection, latest);
    }
    return { ...reference, columnName: column.name, revision: latest.revisionID };
  });
}

export function sheetReference(
  item: { id: string; name: string },
  column: { id: string; name: string },
  selection?: SheetTextSelection,
  revision?: string,
): StudioReferenceInput {
  return {
    kind: "sheet", itemID: item.id, name: item.name, revision,
    columnID: column.id,
    columnName: column.name,
    ...(selection ? { cell: {
      rowID: selection.rowID, rowNumber: selection.rowNumber,
      cellValue: selection.value,
      startOffset: selection.start, endOffset: selection.end,
      coordinates: "0-based UTF-16 offsets within the cell, exclusive end" as const,
      selectedText: selection.value.slice(selection.start, selection.end),
    } } : {}),
  };
}
