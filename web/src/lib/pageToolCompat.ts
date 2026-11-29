// Compatibility for the doc tools shipped in Desktop v0.5.0.
// Retire six calendar months after the first stable release containing the Page rename.
// Release version/date: pending; record them and the remove-after date in Core
// docs/studio.md (Tool names and legacy doc retirement) when this change ships.
// Then remove this helper and its history, event, editing and test callers in
// the first maintenance release on/after that date, without a runtime date gate.
export function currentPageToolName(name: string | undefined): string | undefined {
  switch (name) {
    case "builtin_doc_create":
    case "builtin_note_create":
      return "builtin_page_create";
    case "builtin_doc_read":
    case "builtin_note_read":
      return "builtin_page_read";
    case "builtin_doc_edit":
    case "builtin_note_edit":
      return "builtin_page_edit";
    case "builtin_doc_rename":
    case "builtin_note_rename":
      return "builtin_page_rename";
    default:
      return name;
  }
}
