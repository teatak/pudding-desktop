import type { NativePageContent } from "./NativePageControls";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  createSortedRowModel,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, EllipsisVertical, Plus } from "lucide-react";
import { toast } from "@/lib/notifications";
import { openExternalURL } from "@/lib/desktopBridge";
import { isReferenceSelectionShortcut, referenceSelectionShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";
import type {
  SheetBody as Body,
  SheetColumn,
  SheetOperation,
  SheetRow as Row,
} from "@/contracts/studio";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/AppDialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AppDropdownMenuContent,
  AppDropdownMenuItem,
} from "@/components/AppMenu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  cellText,
  newSheetID,
  parseSheetCell,
  pasteSheetRegion,
} from "./sheetModel";
import { sheetCellKey, useSheetDrafts } from "./sheetDrafts";
import type { SheetTextSelection } from "./sheetSelection";

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { basic: sortFn_basic },
});
const types: SheetColumn["type"][] = [
  "text",
  "number",
  "date",
  "select",
  "checkbox",
  "link",
];
export function SheetEditor({
  pageControls,
  id,
  body,
  saving,
  onSelectColumn,
  onSelectRow,
  edit,
  apply,
}: {
  pageControls: NativePageContent;
  id: string;
  body: Body;
  saving: boolean;
  onSelectColumn: (column: SheetColumn, selection?: SheetTextSelection) => void;
  onSelectRow: (rowID: string, rowNumber: number) => void;
  edit: (rowID: string, columnID: string, text: string) => void;
  apply: (operations: SheetOperation[]) => void;
}) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const pendingColumnAction = useRef<SheetColumn>(undefined);
  const pendingRowAction = useRef<{ rowID: string; rowNumber: number }>(undefined);
  const actionLabel = t("project.browserReferenceSelectionShort");
  const [selectionAction, setSelectionAction] = useState<{
    column: SheetColumn;
    selection: SheetTextSelection;
    x: number;
    y: number;
  }>();
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    // Native Select All emits textarea/input selectionchange, without a key event.
    const update = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) || !input.hasAttribute("data-cell-input")) return;
      const columnID = input.closest<HTMLElement>("[data-sheet-column]")?.dataset.sheetColumn;
      const rowID = input.closest<HTMLElement>("[data-sheet-row]")?.dataset.sheetRow;
      const column = body.columns.find((column) => column.id === columnID);
      const start = input.selectionStart, end = input.selectionEnd;
      if (!column || !rowID || document.activeElement !== input || start == null || end == null || start === end || !input.value.slice(start, end).trim()) {
        setSelectionAction(undefined);
        return;
      }
      const rect = input.getBoundingClientRect();
      const bounds = root.getBoundingClientRect();
      const top = rect.top - bounds.top - 38;
      setSelectionAction({
        column,
        selection: { rowID, rowNumber: Number(input.closest<HTMLElement>("[data-sheet-row]")?.dataset.sheetRowNumber), columnID: column.id, value: input.value, start, end },
        x: Math.max(8, Math.min(rect.left - bounds.left + 8, bounds.width - 168)),
        y: Math.max(8, Math.min(top >= 8 ? top : rect.bottom - bounds.top + 6, bounds.height - 40)),
      });
    };
    root.addEventListener("selectionchange", update, true);
    return () => root.removeEventListener("selectionchange", update, true);
  }, [body.columns]);
  const cells = useSheetDrafts((state) => state.drafts[id]?.cells);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnEditor, setColumnEditor] = useState<SheetColumn | "new">();
  const columns = useMemo<ColumnDef<typeof features, Row>[]>(
    () =>
      body.columns.map((column) => ({
        id: column.id,
        accessorFn: (row) => row.cells[column.id] ?? undefined,
        header: column.name,
        sortFn: "basic",
      })),
    [body.columns],
  );
  const table = useTable({
    features,
    data: body.rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
  });
  const rows = table.getRowModel().rows;
  const rowIDs = rows.map((row) => row.id);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport.current,
    estimateSize: () => 36 * pageControls.zoom,
    overscan: 8,
    getItemKey: (index) => rows[index].id,
  });
  const visible = virtual.getVirtualItems();
  useEffect(() => { virtual.measure(); }, [virtual, pageControls.zoom]);
  const matches = useMemo(() => {
    if (!pageControls.query) return [];
    const query = pageControls.query.toLocaleLowerCase();
    return rows.flatMap((row, rowIndex) => body.columns.flatMap((column) => {
      const text = cells?.[sheetCellKey(row.id, column.id)]?.text ?? cellText(row.original.cells[column.id]);
      return text.toLocaleLowerCase().includes(query) ? [{ rowIndex, rowID: row.id, columnID: column.id }] : [];
    }));
  }, [rows, body.columns, cells, pageControls.query]);
  const activeMatch = matches[pageControls.index];
  const matchedCells = useMemo(() => new Set(matches.map((match) => sheetCellKey(match.rowID, match.columnID))), [matches]);
  useEffect(() => { pageControls.reportMatches(matches.length); }, [matches.length, pageControls.reportMatches]);
  useEffect(() => {
    if (!activeMatch) return;
    virtual.scrollToIndex(activeMatch.rowIndex, { align: "auto" });
    const frame = requestAnimationFrame(() => {
      const cell = viewport.current?.querySelector<HTMLElement>(`[data-sheet-row="${activeMatch.rowID}"] [data-sheet-column="${activeMatch.columnID}"]`);
      if (!cell || !viewport.current) return;
      const bounds = viewport.current.getBoundingClientRect(), rect = cell.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right)
        viewport.current.scrollLeft += rect.left - bounds.left - Math.max(0, (bounds.width - rect.width) / 2);
    });
    return () => cancelAnimationFrame(frame);
  }, [activeMatch, virtual, pageControls.zoom]);
  const printRef = pageControls.print;
  useEffect(() => {
    printRef.current = async () => {
      const snapshot = document.createElement("table");
      const header = snapshot.createTHead().insertRow();
      for (const column of body.columns) {
        const th = document.createElement("th");
        th.textContent = column.name;
        header.append(th);
      }
      const tbody = snapshot.createTBody();
      // Read all sorted rows and raw cell drafts, never the virtual viewport.
      for (const row of rows) {
        const tr = tbody.insertRow();
        for (const column of body.columns) {
          tr.insertCell().textContent = cells?.[sheetCellKey(row.id, column.id)]?.text ?? cellText(row.original.cells[column.id]);
        }
      }
      return snapshot;
    };
    return () => { printRef.current = null; };
  }, [rows, body.columns, cells, printRef]);

  const run = (operations: SheetOperation[]) => {
    try {
      apply(operations);
      return true;
    } catch (error) {
      toast.error(t((error as Error).message));
      return false;
    }
  };
  const moveFocus = (rowIndex: number, columnIndex: number) => {
    const rowID = rowIDs[rowIndex],
      columnID = body.columns[columnIndex]?.id;
    if (!rowID || !columnID) return;
    virtual.scrollToIndex(rowIndex, { align: "auto" });
    requestAnimationFrame(() =>
      viewport.current
        ?.querySelector<HTMLElement>(
          `[data-sheet-row="${rowID}"] [data-sheet-column="${columnID}"] [data-cell-input]`,
        )
        ?.focus(),
    );
  };
  return (
    <div
      ref={container}
      className="relative flex min-h-0 flex-1 flex-col"
      data-sheet-editor
      onBlurCapture={() => setSelectionAction(undefined)}
      onPointerDownCapture={(event) => {
        if (!(event.target as HTMLElement).closest("[data-sheet-selection-action]"))
          setSelectionAction(undefined);
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Escape") {
          setSelectionAction(undefined);
          return;
        }
        if (selectionAction && isReferenceSelectionShortcut(event)) {
          event.preventDefault();
          event.stopPropagation();
          onSelectColumn(selectionAction.column, selectionAction.selection);
          setSelectionAction(undefined);
        }
      }}
    >
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <Button
          size="sm"
          variant="outline"
          disabled={saving || !body.columns.length}
          data-sheet-add-row
          onClick={() =>
            run([
              { kind: "add_row", row: { id: newSheetID("row"), cells: {} } },
            ])
          }
        >
          <Plus className="size-3.5" />
          {t("sheet.addRow")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={saving}
          data-sheet-add-column
          onClick={() => setColumnEditor("new")}
        >
          <Plus className="size-3.5" />
          {t("sheet.addColumn")}
        </Button>
        {sorting.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setSorting([])}>
            {t("sheet.clearSort")}
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {t("sheet.dimensions", {
            rows: body.rows.length,
            columns: body.columns.length,
          })}
        </span>
      </div>
      <div
        ref={viewport}
        data-sheet-viewport
        className="min-h-0 flex-1 overflow-auto [&_[data-slot=table-container]]:overflow-visible"
        onScrollCapture={() => setSelectionAction(undefined)}
      >
        <div style={{ zoom: pageControls.zoom }}>
        <Table
          className="table-fixed"
          style={{ minWidth: Math.max(400, 56 + body.columns.length * 180) }}
        >
          <TableHeader className="sticky top-0 z-10 bg-background">
            <TableRow>
              <TableHead className="w-14">#</TableHead>
              {table.getHeaderGroups()[0]?.headers.map((header, index) => {
                const column = body.columns[index];
                const direction = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    className="h-10 w-[180px] border-l px-2"
                    data-sheet-header={column.id}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        className="flex min-w-0 flex-1 items-center gap-1 truncate text-left"
                        onClick={header.column.getToggleSortingHandler()}
                        title={t(`sheet.type.${column.type}`)}
                      >
                        <span className="truncate">{column.name}</span>
                        {direction === "asc" ? (
                          <ArrowUp className="size-3 shrink-0" />
                        ) : direction === "desc" ? (
                          <ArrowDown className="size-3 shrink-0" />
                        ) : null}
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="pudding-round-action"
                            data-sheet-column-menu={column.id}
                            aria-label={t("sheet.columnActions")}
                            disabled={saving}
                          >
                            <EllipsisVertical className="size-3.5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <AppDropdownMenuContent
                          align="end"
                          onCloseAutoFocus={(event) => {
                            const pending = pendingColumnAction.current;
                            if (!pending) return;
                            // Transfer focus only after the menu releases its focus scope.
                            event.preventDefault();
                            pendingColumnAction.current = undefined;
                            onSelectColumn(pending);
                          }}
                        >
                          <AppDropdownMenuItem
                            data-sheet-column-action
                            onSelect={() => { pendingColumnAction.current = column; }}
                          >
                            {actionLabel}
                          </AppDropdownMenuItem>
                          <AppDropdownMenuItem
                            onClick={() => setColumnEditor(column)}
                          >
                            {t("sheet.columnSettings")}
                          </AppDropdownMenuItem>
                          <AppDropdownMenuItem
                            disabled={!index}
                            onClick={() =>
                              run([
                                {
                                  kind: "move_column",
                                  columnID: column.id,
                                  beforeID: body.columns[index - 1]?.id,
                                },
                              ])
                            }
                          >
                            {t("sheet.moveLeft")}
                          </AppDropdownMenuItem>
                          <AppDropdownMenuItem
                            disabled={index === body.columns.length - 1}
                            onClick={() =>
                              run([
                                {
                                  kind: "move_column",
                                  columnID: column.id,
                                  beforeID: body.columns[index + 2]?.id,
                                },
                              ])
                            }
                          >
                            {t("sheet.moveRight")}
                          </AppDropdownMenuItem>
                          <AppDropdownMenuItem
                            onClick={() =>
                              run([
                                { kind: "delete_column", columnID: column.id },
                              ])
                            }
                          >
                            {t("sheet.deleteColumn")}
                          </AppDropdownMenuItem>
                        </AppDropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible[0]?.start > 0 && (
              <TableRow aria-hidden>
                <TableCell
                  colSpan={body.columns.length + 1}
                  style={{ height: visible[0].start / pageControls.zoom, padding: 0 }}
                />
              </TableRow>
            )}
            {visible.map((virtualRow) => {
              const row = rows[virtualRow.index].original;
              return (
                <TableRow key={row.id} data-sheet-row={row.id} data-sheet-row-number={virtualRow.index + 1} className="h-9">
                  <TableCell className="h-9 p-0 text-center text-xs text-muted-foreground">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          className="h-9 w-full"
                          disabled={saving}
                          data-sheet-row-menu={row.id}
                          aria-label={t("sheet.rowActions")}
                        >
                          {virtualRow.index + 1}
                        </button>
                      </DropdownMenuTrigger>
                      <AppDropdownMenuContent onCloseAutoFocus={(event) => {
                        const pending = pendingRowAction.current;
                        if (!pending) return;
                        event.preventDefault();
                        pendingRowAction.current = undefined;
                        onSelectRow(pending.rowID, pending.rowNumber);
                      }}>
                        <AppDropdownMenuItem
                          data-sheet-row-reference
                          onSelect={() => {
                            pendingRowAction.current = { rowID: row.id, rowNumber: virtualRow.index + 1 };
                          }}
                        >
                          {actionLabel}
                        </AppDropdownMenuItem>
                        <AppDropdownMenuItem
                          disabled={!!sorting.length || !virtualRow.index}
                          onClick={() =>
                            run([
                              {
                                kind: "move_row",
                                rowID: row.id,
                                beforeID: rowIDs[virtualRow.index - 1],
                              },
                            ])
                          }
                        >
                          {t("sheet.moveUp")}
                        </AppDropdownMenuItem>
                        <AppDropdownMenuItem
                          disabled={
                            !!sorting.length ||
                            virtualRow.index === rows.length - 1
                          }
                          onClick={() =>
                            run([
                              {
                                kind: "move_row",
                                rowID: row.id,
                                beforeID: rowIDs[virtualRow.index + 2],
                              },
                            ])
                          }
                        >
                          {t("sheet.moveDown")}
                        </AppDropdownMenuItem>
                        <AppDropdownMenuItem
                          onClick={() =>
                            run([{ kind: "delete_row", rowID: row.id }])
                          }
                        >
                          {t("sheet.deleteRow")}
                        </AppDropdownMenuItem>
                      </AppDropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                  {body.columns.map((column, index) => {
                    const raw = cells?.[sheetCellKey(row.id, column.id)]?.text;
                    const text = raw ?? cellText(row.cells[column.id]);
                    let invalid = false;
                    if (raw !== undefined) {
                      try {
                        parseSheetCell(column, raw);
                      } catch {
                        invalid = true;
                      }
                    }
                    const change = (value: string) =>
                      edit(row.id, column.id, value);
                    return (
                      <TableCell
                        key={column.id}
                        data-sheet-column={column.id}
                        data-find-match={matchedCells.has(sheetCellKey(row.id, column.id)) || undefined}
                        data-find-active={(activeMatch?.rowID === row.id && activeMatch.columnID === column.id) || undefined}
                        className="h-9 border-l p-0 data-[find-match]:bg-yellow-300/25 data-[find-active]:bg-orange-400/40 data-[find-active]:ring-2 data-[find-active]:ring-inset data-[find-active]:ring-orange-400"
                        onPaste={(event) => {
                          const text =
                            event.clipboardData.getData("text/plain");
                          if (!/[\t\r\n]/.test(text)) return;
                          event.preventDefault();
                          try {
                            run(
                              pasteSheetRegion(
                                body,
                                rowIDs,
                                row.id,
                                column.id,
                                text,
                              ),
                            );
                          } catch (error) {
                            toast.error(t((error as Error).message));
                          }
                        }}
                        onKeyDown={(event) => {
                          if (
                            event.nativeEvent.isComposing ||
                            event.altKey ||
                            (!["INPUT", "TEXTAREA"].includes(
                              (event.target as HTMLElement).tagName,
                            ) &&
                              event.key !== "Tab")
                          )
                            return;
                          const input = event.target as HTMLInputElement;
                          let nextRow = virtualRow.index,
                            nextColumn = index;
                          if (event.key === "Tab") {
                            nextColumn += event.shiftKey ? -1 : 1;
                            if (nextColumn < 0) {
                              nextRow--;
                              nextColumn = body.columns.length - 1;
                            } else if (nextColumn >= body.columns.length) {
                              nextRow++;
                              nextColumn = 0;
                            }
                          } else if (
                            event.key === "Enter" ||
                            (["INPUT", "TEXTAREA"].includes(input.tagName) &&
                              event.key === "ArrowDown")
                          )
                            nextRow += event.shiftKey ? -1 : 1;
                          else if (
                            ["INPUT", "TEXTAREA"].includes(input.tagName) &&
                            event.key === "ArrowUp"
                          )
                            nextRow--;
                          else if (
                            ["INPUT", "TEXTAREA"].includes(input.tagName) &&
                            event.key === "ArrowLeft" &&
                            input.selectionStart === 0 &&
                            input.selectionEnd === 0
                          )
                            nextColumn--;
                          else if (
                            ["INPUT", "TEXTAREA"].includes(input.tagName) &&
                            event.key === "ArrowRight" &&
                            input.selectionStart === input.value.length &&
                            input.selectionEnd === input.value.length
                          )
                            nextColumn++;
                          else return;
                          if (
                            nextRow >= 0 &&
                            nextRow < rows.length &&
                            nextColumn >= 0 &&
                            nextColumn < body.columns.length
                          ) {
                            event.preventDefault();
                            moveFocus(nextRow, nextColumn);
                          }
                        }}
                      >
                        {column.type === "checkbox" ? (
                          <div className="flex h-9 items-center justify-center">
                            <Checkbox
                              data-cell-input
                              aria-label={`${column.name} ${virtualRow.index + 1}`}
                              checked={text === "true"}
                              onCheckedChange={(checked) =>
                                change(String(checked === true))
                              }
                            />
                          </div>
                        ) : column.type === "select" ? (
                          <Select
                            value={
                              text
                                ? String(column.options?.indexOf(text))
                                : "blank"
                            }
                            onValueChange={(value) =>
                              change(
                                value === "blank"
                                  ? ""
                                  : (column.options?.[Number(value)] ?? ""),
                              )
                            }
                          >
                            <SelectTrigger
                              data-cell-input
                              className="h-9 w-full rounded-none border-0 bg-transparent shadow-none"
                              aria-label={`${column.name} ${virtualRow.index + 1}`}
                            >
                              <SelectValue placeholder="—" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="blank">—</SelectItem>
                              {column.options?.map((value, i) => (
                                <SelectItem key={value} value={String(i)}>
                                  {value}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : column.type === "text" ? (
                          <Textarea
                            data-cell-input
                            value={text}
                            aria-label={`${column.name} ${virtualRow.index + 1}`}
                            aria-invalid={invalid}
                            title={text}
                            className="h-9 min-h-9 resize-none rounded-none border-0 bg-transparent px-2 py-2 shadow-none focus-visible:ring-1 focus-visible:ring-inset"
                            onChange={(event) => change(event.target.value)}
                          />
                        ) : (
                          <Input
                            data-cell-input
                            onClick={(event) => {
                              if (
                                column.type === "link" &&
                                (event.metaKey || event.ctrlKey)
                              ) {
                                try {
                                  parseSheetCell(column, text);
                                  if (text) void openExternalURL(text);
                                } catch {
                                  /* An unsaved invalid link stays editable. */
                                }
                              }
                            }}
                            value={text}
                            aria-invalid={invalid}
                            aria-label={`${column.name} ${virtualRow.index + 1}`}
                            inputMode={
                              column.type === "number" ? "decimal" : undefined
                            }
                            placeholder={
                              column.type === "date" ? "YYYY-MM-DD" : undefined
                            }
                            className="h-9 w-full rounded-none border-0 bg-transparent px-2 shadow-none focus-visible:ring-1 focus-visible:ring-inset"
                            onChange={(event) => change(event.target.value)}
                          />
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
            {visible.length > 0 && (
              <TableRow aria-hidden>
                <TableCell
                  colSpan={body.columns.length + 1}
                  style={{
                    height: Math.max(
                      0,
                      (virtual.getTotalSize() - visible[visible.length - 1].end) / pageControls.zoom,
                    ),
                    padding: 0,
                  }}
                />
              </TableRow>
            )}
            {!body.rows.length && (
              <TableRow>
                <TableCell
                  colSpan={body.columns.length + 1}
                  className="h-28 text-center text-muted-foreground"
                >
                  {t("sheet.empty")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        </div>
      </div>
      {selectionAction && (
        <div
          data-sheet-selection-actions
          className="absolute z-30 inline-flex rounded-full border border-border bg-popover text-xs font-medium text-popover-foreground shadow-lg"
          style={{ left: selectionAction.x, top: selectionAction.y }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            data-sheet-selection-action
            data-project-selection-action
            aria-keyshortcuts={referenceSelectionShortcut().aria}
            className="pudding-round-action inline-flex h-8 items-center gap-1.5 px-3 hover:bg-accent"
            type="button"
            onClick={() => {
              onSelectColumn(selectionAction.column, selectionAction.selection);
              setSelectionAction(undefined);
            }}
          >
            <span>{actionLabel}</span>
            <kbd className={shortcutKeycapClassName}>{referenceSelectionShortcut().label}</kbd>
          </button>
        </div>
      )}
      {columnEditor && (
        <ColumnEditor
          column={columnEditor === "new" ? undefined : columnEditor}
          onClose={() => setColumnEditor(undefined)}
          onSubmit={(column) => {
            const ops: SheetOperation[] =
              columnEditor === "new"
                ? [{ kind: "add_column", column }]
                : [{ kind: "update_column", columnID: column.id, column }];
            if (columnEditor !== "new")
              for (const row of body.rows) {
                const current = row.cells[column.id];
                if (current != null) {
                  const value = parseSheetCell(column, cellText(current));
                  if (value !== current)
                    ops.push({
                      kind: "set_cell",
                      rowID: row.id,
                      columnID: column.id,
                      value,
                    });
                }
              }
            apply(ops);
            setColumnEditor(undefined);
          }}
        />
      )}
    </div>
  );
}
function ColumnEditor({
  column,
  onClose,
  onSubmit,
}: {
  column?: SheetColumn;
  onClose: () => void;
  onSubmit: (column: SheetColumn) => void;
}) {
  const { t } = useI18n();
  const form = useForm({
    defaultValues: {
      name: column?.name ?? "",
      type: column?.type ?? "text",
      options: column?.options?.join("\n") ?? "",
    },
  });
  const [error, setError] = useState("");
  const type = form.watch("type");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(column ? "sheet.columnSettings" : "sheet.addColumn")}
          </DialogTitle>
          <DialogDescription>{t("sheet.columnHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={form.handleSubmit((values) => {
            try {
              onSubmit({
                id: column?.id ?? newSheetID("column"),
                name: values.name,
                type: values.type,
                ...(values.type === "select"
                  ? { options: values.options.split("\n").filter(Boolean) }
                  : {}),
              });
            } catch (error) {
              setError(t((error as Error).message));
            }
          })}
        >
          <label className="block space-y-2 text-sm">
            {t("sheet.columnName")}
            <Input
              data-sheet-column-name
              autoFocus
              {...form.register("name", { required: true })}
            />
          </label>
          <label className="block space-y-2 text-sm">
            {t("sheet.columnType")}
            <Select
              value={type}
              onValueChange={(value) =>
                form.setValue("type", value as SheetColumn["type"])
              }
            >
              <SelectTrigger data-sheet-column-type className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`sheet.type.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          {type === "select" && (
            <label className="block space-y-2 text-sm">
              {t("sheet.options")}
              <Textarea
                data-sheet-column-options
                {...form.register("options")}
              />
            </label>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" data-sheet-column-submit>
            {t("common.save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
