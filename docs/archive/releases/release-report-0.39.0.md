# Pudding 0.39.0

This release follows 0.38.0. Desktop changes through `73fd16b` use Core `391b39cb`. The database stays at v82. The previous version does not understand Cron schedules or their time bounds. Keep a pre-upgrade backup for rollback.

## Release Notes

### Schedule recurring work

- Use a five-field Cron expression for custom schedules and preview what it means before saving. Daily, weekly and Cron schedules can start and end at times you choose.
- Schedule work in the background with Codex using the account selected for the conversation. Pudding must be running for tasks to start on time.
- Ask the assistant to delete several scheduled tasks from the same conversation at once.

### Find models and check usage

- The model picker keeps your selection in view when you reopen a long list and fits more reliably in short windows.
- Retrying a failed quota check shows progress while Pudding fetches the latest balance.

### Celebrate the New Year

- The message box has a new fireworks animation. With reduced motion enabled, the fireworks stay still.

## Verification

- Core CI and 41 targeted checks passed, including Cron time windows, batch deletion within a conversation, Codex account selection with a mock agent, and the schema contract.
- On Apple Silicon, the release pin check, TypeScript, desktop build and all 1,875 Web tests passed. The provider test environment now supplies browser media queries and models a canvas without a drawing context.
- Electron verified editing a Cron schedule, pausing and resuming a task, task templates, search, and model selection. The sidebar checks cover the separate space switch and toolbar, the fallback wordmark and the hover drawer.
- A disposable 0.38.0 database preserved its daily task after upgrade. The daily and bounded Cron tasks kept their next run after restart. Restoring the backup with the old Core recovered the daily task. Both database integrity checks passed.
- Platform receipts record the candidate checks. Windows ARM64 is cross-compiled on x64.
