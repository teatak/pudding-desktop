# Pudding 0.34.0

This release follows 0.33.1 and updates Core from `619a4649` to `f1178b6f`. SQLite v81 adds the output index. Core creates a v80 backup before upgrading. To roll back, close Pudding, preserve the current database and restore the v80 backup to a separate copy for the old app. The backup only contains changes made before the upgrade.

## Release Notes

### Find your way back to recent work

- The workspace start tab shows favorites first, then recently visited sites and widgets with the time you last opened them. Favorites and recent sites stay visible when you expand the browser history. Studio has its own grid for pages, tables and widgets.
- The Recent outputs panel looks through the last five turns that produced files or attachments, even if the latest messages were just conversation. It groups repeated versions of a file and recognizes an image presented from the same path.
- Indexing starts with this update. You can still find earlier files in the original conversation history.

### Browse in separate tabs

- Open a site from a new workspace tab to keep two copies of the same page open. Links from chat and project documents still reuse a matching tab in the conversation.
- Stopping a page load restores the previous address. Fixed a problem that could leave websites using background workers stuck loading.

## Verification

- All 151 targeted Web tests and 143 Electron browser host and WebAuthn tests passed.
- On a disposable database, upgraded v80 to v81, reopened it, checked old and new turns and confirmed that the old Core refused v81. Restored the v80 backup with the old Core, upgraded again and reopened it. Integrity and foreign key checks passed at every step.
- Electron on Apple Silicon passed 14 workspace overview checks, 17 local file navigation checks and 14 link loading checks. The link loading run on `dbb0180` confirmed both bookmarks and recent sites stay in quick access while history is expanded.
- The release build records the full package checks for each platform. Windows ARM64 is cross-compiled on x64.
