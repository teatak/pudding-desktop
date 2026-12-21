# Pudding 0.33.1

This patch follows 0.33.0 and keeps Core at `619a4649`. The database schema is unchanged.

## Release Notes

### Find files from the start tab

- In a conversation without a project, open **Session files** from the workspace start tab to see folders you've granted access to and files created in the session. The shortcut stays hidden when the only folder is an empty temporary folder.
- Conversations linked to a project keep the **Current project** shortcut.

### A more consistent interface

- Buttons, menus and dialogs now share a consistent style across chat, the browser, Studio and settings. Hovered and selected items are easier to distinguish.
- Single-line messages and attachments now have rounded ends. Long messages still expand and collapse as before.

## Verification

- All 108 targeted Web tests passed, including coverage for the session files shortcut, browser address field, workspace state and transcript.
- On Apple Silicon, Electron passed 11 workspace checks, 13 browser navigation checks and 6 conversation selection checks.
- The model picker passed all 39 interaction checks after moving the rounded button's hit area behind its inner controls.
- The release build records the full test results and package checks for each platform. Windows ARM64 is cross-compiled on x64.
