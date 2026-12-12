# Pudding 0.25.0

Based on 0.24.2 and Desktop `adb3dad0`, with Core pinned to `33cde541`. SQLite moves from v75 to v79. Existing conversations keep their model and history. Earlier turns retain their usage totals, with per-role details available for newly recorded turns. To return to 0.24.2, restore the pre-upgrade database backup.

Focused checks passed for model selection, handoffs, usage, approval history, browser and remote access, control search, schema migration, backup and rollback. See the [release checklist](../../releasing.md#pre-release-assessment) for candidate verification.

## Release Notes

### Two models in one conversation

- Choose a planning model and an execution model. The planner can send work to the executor and review the result.
- See which model handled each role and how many tokens it used in the last turn.

### Tool approvals

- In Auto mode, the current model can review individual tool requests. You still control access to folders and apps.
- Open the approval history in a conversation to see who approved an action. Enable approval diagnostics in Settings to troubleshoot delays.

### Browsing, files and search

- Browser tools can read long pages and tables in sections.
- Fit an image to the width of the project preview pane.
- On macOS, agents can search for controls by name, text or role and use nearby fields to distinguish similar results.
- History search now warns you when results may be incomplete.
