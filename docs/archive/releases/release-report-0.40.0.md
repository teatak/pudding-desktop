# Pudding 0.40.0

This release follows 0.39.0. Desktop changes through `11e11f6` use Core `e2215bea`. The database stays at v82. Remembered push approvals live in memory. Existing screenshot attachments remain available.

## Release Notes

### Choose when to approve a Git push

- On macOS, when Antigravity asks to push a branch in Auto mode, you can allow it once or remember the decision for this conversation. It applies only to regular pushes from the same repository to the same remote name, push URL and branch. Force pushes and branch deletions still go through the usual approval process.
- Revoke a remembered push in Temporary permissions. Changing approval mode or restarting Pudding clears it too.
- Smart approval settings explain what the review model receives and when Pudding will ask you to decide.

### Find matches across project folders

- Pudding searches multiple folders in parallel and keeps results in workspace order. On long lines, the preview keeps the first match in view.

### Work remotely and capture screenshots

- Remote app approval cards show the app identifier when a desktop name is unavailable. You can approve or deny the request without waiting for a lookup.
- External MCP clients now receive browser screenshots without creating an extra local copy. The original is available as an attachment for export on demand.

## Verification

- 147 targeted Core checks passed, including Antigravity approval scope, project search order and limits, and screenshot attachments. The push tests used fixtures.
- The release pin check, TypeScript, the desktop build and 290 targeted Web tests passed. The Web checks cover one-time and remembered push decisions, denial and remote app approvals.
- On Apple Silicon, isolated Electron checks passed for project search and navigation, command permission reuse and revocation, and localized application names.
- Platform receipts record the candidate checks. Windows ARM64 is cross-compiled on x64.
