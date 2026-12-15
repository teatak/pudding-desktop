import { z } from "zod";

const identity = { id: z.string().min(1), itemID: z.string().min(1), name: z.string(), revision: z.string().min(1).optional() };
const referenceSchema = z.union([
  // A conversation quote is a text snapshot, independent of any Studio item.
  z.object({
    id: z.string().min(1),
    kind: z.literal("transcript"),
    selectedText: z.string().min(1),
  }).strict(),
  z.object({
    ...identity,
    kind: z.literal("widget"),
    revision: z.string().min(1),
    selectedText: z.string().min(1).optional(),
  }).strict(),
  z.object({
    ...identity,
    kind: z.preprocess((v) => (v === "doc" || v === "note" ? "page" : v), z.literal("page")),
    startLine: z.number().int().positive(),
    startColumn: z.number().int().positive(),
    endLine: z.number().int().positive(),
    endColumn: z.number().int().positive(),
    coordinates: z.literal("1-based lines and UTF-16 columns, inclusive end"),
    selectedText: z.string(),
  }).refine((r) => r.endLine > r.startLine || (r.endLine === r.startLine && r.endColumn >= r.startColumn)),
  z.object({
    ...identity,
    kind: z.preprocess((v) => (v === "table" ? "sheet" : v), z.literal("sheet")),
    columnID: z.string().min(1),
    columnName: z.string(),
    cell: z.object({
      rowID: z.string().min(1),
      rowNumber: z.number().int().positive(),
      startOffset: z.number().int().nonnegative(),
      endOffset: z.number().int().positive(),
      coordinates: z.literal("0-based UTF-16 offsets within the cell, exclusive end"),
      selectedText: z.string(),
      cellValue: z.string().optional(),
    }).refine((c) => c.endOffset > c.startOffset && c.selectedText.length === c.endOffset - c.startOffset).optional(),
  }).strict(),
  z.object({
    ...identity,
    kind: z.preprocess((v) => (v === "table" ? "sheet" : v), z.literal("sheet")),
    row: z.object({
      rowID: z.string().min(1),
      rowNumber: z.number().int().positive(),
    }),
  }).strict(),
]);

export type StudioReference = z.infer<typeof referenceSchema>;
export { referenceSchema as studioReferenceSchema };
type WithoutID<T> = T extends unknown ? Omit<T, "id"> : never;
export type StudioReferenceInput = WithoutID<StudioReference>;

const startMarker = "<studio-references>\n";
const endMarker = "\n</studio-references>";

// References stay in the canonical message text that reaches the model. Cards,
// including queued-input editing, are derived from this same serialized context.
export function studioReferenceMessage(text: string, references: StudioReference[]) {
  if (!references.length) return text;
  const context = JSON.stringify(references, null, 2).replaceAll("<", "\\u003c");
  return `${text ? `${text}\n\n` : ""}${startMarker}${context}${endMarker}`;
}

export function readStudioReferenceMessage(text: string): { text: string; references: StudioReference[] } {
  const unchanged = { text, references: [] };
  if (!text.endsWith(endMarker)) return unchanged;
  const start = text.lastIndexOf(startMarker);
  if (start < 0 || (start > 0 && text.slice(start - 2, start) !== "\n\n")) return unchanged;
  try {
    const parsed = z.array(referenceSchema).nonempty().safeParse(JSON.parse(text.slice(start + startMarker.length, -endMarker.length)));
    if (!parsed.success) return unchanged;
    return { text: start === 0 ? "" : text.slice(0, start - 2), references: parsed.data };
  } catch {
    return unchanged;
  }
}

export function studioReferenceLabel(reference: StudioReference) {
  return reference.kind === "transcript" ? reference.selectedText : reference.name;
}

export function studioReferenceKey(reference: StudioReferenceInput) {
  if (reference.kind === "transcript") return JSON.stringify([reference.kind, reference.selectedText]);
  return JSON.stringify(reference.kind === "widget"
    ? [reference.kind, reference.itemID, reference.revision, reference.selectedText]
    : reference.kind === "page"
    ? [reference.kind, reference.itemID, reference.startLine, reference.startColumn, reference.endLine, reference.endColumn, reference.selectedText]
    : "row" in reference ? [reference.kind, reference.itemID, "row", reference.row.rowID]
    : [reference.kind, reference.itemID, reference.columnID, reference.cell?.rowID, reference.cell?.startOffset, reference.cell?.endOffset, reference.cell?.selectedText]);
}
