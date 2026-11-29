import { currentPageToolName } from "./pageToolCompat";

// Exact legacy sheet aliases share current display/event/editing behavior.
// Retire six calendar months after the first stable builtin_sheet_* release;
// record that release and deadline in Core docs/sheets.md. Never rewrite history.
export function currentContentToolName(name: string | undefined): string | undefined {
  switch (name) {
    case "builtin_table_create": return "builtin_sheet_create";
    case "builtin_table_read": return "builtin_sheet_read";
    case "builtin_table_update": return "builtin_sheet_edit";
    default: return currentPageToolName(name);
  }
}
