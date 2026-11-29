# Page / Sheet source naming

Updated 2026-10-18. Based on Desktop 834a322 and Core a80660a, retaining the latest insertion-point and edit-animation work.

## Canonical implementation

Page uses `web/src/studio/page/`: PageDetail, usePageEdits, usePageDrafts, changePageDraft, savePageDraft, discardPageDraft, observePage, preserveAndLoadPage, PageQuote and Page client functions. All consumers and tests import those names directly; redundant internal Note exports were removed. The Crepe/Tiptap title bridge is `pageTitle.ts`; `documentTitle` and ProseMirror `doc` are schema identities, not product names, and remain unchanged.

DOM attributes use `data-page-*` and are synchronized with editor code, styles and smoke scripts. Current tests/scenarios use page-* paths. i18n uses page.* and canonical Page/Sheet plugin/kind keys; obsolete duplicate Note translations are removed without replacing current Page translations.

Page's API identity remains `page`, `@page`, `page-authoring`, `builtin_page_*`. Sheets remain `sheet`, `@sheet`, `sheet-authoring`, `builtin_sheet_*`. This does not rename Markdown/HTML tables, editor table commands or third-party table APIs.

## Intentional residuals

- `pageToolCompat.ts` and content adapters accept historical doc/note/table tools, kinds and references; public generated Note*/Document* schemas remain exact Page aliases. Tests explicitly exercise those old inputs.
- Persisted draft keys/fields, original content IDs, source bytes, metadata, history and retry identities are unchanged. No storage migration or local profile modification is required.
- `content-smoke-compat.cjs` maps old note-* scenario names and PUDDING_NOTE_* environment keys to their PUDDING_PAGE_* replacements. Canonical values win; no real model run is enabled by default.
- Ordinary browser verbs such as noteActivity/noteSelection, OS Notes, icon names, releaseNotes, frozen fixtures and archived historical records are not obsolete Studio product names.

Runtime aliases retire six calendar months after the first stable release containing their corresponding rename; the release and deadline remain pending. Source cleanup does not wait for that window, but it must not remove retained data readers.

## Verification

page-source-naming.test.ts scans real production identifiers, import paths and DOM markers, and rejects the obsolete internal vocabulary. Existing draft/history, editor selection/title, streaming/insertion and alias tests use the renamed production paths. The paired Core PR includes its Go identifier/path regression and unchanged frozen SQL/contract fixtures. Full typecheck, Web/Electron tests and desktop/remote builds must use the exact pinned Core revision without PUDDING_CORE_DIR. Native GUI and paid-model smoke are separate, explicitly opt-in acceptance steps.

## Native Sheet residual cleanup

Sheet components and smoke selectors use data-native-sheet / data-sheet-*, and their DOM dataset properties use sheetRow/sheetColumn. The display-name key is sheet.name and plugin copy uses plugins.builtin.sheetAuthoring.*. The native smoke is sheets.cjs; content-smoke-compat.cjs retains the old tables CLI scenario at the input boundary. Markdown's data-table-inline-menu, HTML table components, ProseMirror table nodes, legacy table request fields and stored identifiers remain unchanged.
