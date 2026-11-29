# Widget drafts and diagnostics

## Open the correct draft

1. If the widget ID is unknown, load `widget-interaction` and use `widget_list` to find the existing item.
2. Call `widget_draft_open` to create or resume a persistent draft.
3. Continue with its returned `widget.id`. The first edit of a downloaded original creates a copy of its source and durable data; that copy may have a different ID. Owned items and existing copies keep their IDs.

New items and first editing copies require `clientRequestID`: 8–100 ASCII letters, digits, underscores or hyphens. Choose it once for that creation intent. After a lost response, reconnect or uncertain outcome, retry with the same ID and original arguments. Do not create another item to recover from an uncertain result. A genuinely different requested item needs a new ID, even if its title is the same.

For a new item, choose an optional template from the `widget_draft_open` tool schema. Use tasks for task lists, timeline for events and game for interactive challenges. Omit template for a blank draft and when editing an existing item. Templates supply editable layout, not business data. Choose a suitable icon/iconColor from the tool's fixed lists.

## Edit source files

The authoring plugin supplies draft, commit, preview, inspect and activation tools. File editing uses the built-in file tools:

- Read with `builtin_file_list/read/slice/search`, passing `scope:"widget"`, `widget_id` and relative paths as required.
- Write with `builtin_file_patch`, passing the same scope/ID and the latest `expectedDraftHash`.
- For a new file, use `action:"create"` with complete content. For full replacement, use replace with complete content. For a partial change, use edit with exact hunks. Do not mix content and hunks.
- Each successful patch returns the next draftHash. A rejected patch leaves the draft unchanged; correct the reported problem before retrying.

If the file patch tool is missing, check Code mode. Its absence from the authoring plugin's own tool list does not mean source editing is unavailable. Do not claim an edit succeeded before the tool confirms it.

A draft may be incomplete during editing. File edits do not change a running widget. A draft conflict requires rereading the current draft; a commit conflict requires comparing the changed head with your draft. Reconcile the intended changes instead of merely replacing the expected hash.

`widget_revision_required` means the widget exists but has no committed source yet. Continue editing that draft and commit it before `widget_read`, `widget_preview` or `widget_inspect`; do not create a replacement item. Use built-in file tools to read uncommitted files.

## Inspect and activate

Inspect the exact committed hash: review screenshot, text, runtime errors, real query results and horizontal overflow. A successful build alone does not establish working behavior. Previews permit real read-only plugin requests, but cannot write durable data, submit plugin actions or alter links. Verify writes only within the user's authorized scope. Commit closes only the caller's preview, leaving other sessions' inspections intact.

Choose the next step from the returned `code`, `page.status`, `nextStep` and version fields:

| Result | Next step |
| --- | --- |
| `widget_revision_required` | The item exists but has no committed source. Continue its draft and commit; use file tools to read uncommitted files. |
| Build `ok:false` with diagnostics | Correct the source, commit and inspect again. Reloading cannot fix a compilation error. |
| Runtime or plugin request errors | Identify whether source, account/connection or the upstream service failed; correct the actual cause and retest. Do not replace failure with empty or invented successful data. |
| `widget_inspection_failed` | Read the actual error and page status. For failed initialization, fix its cause and reload the exact revision; do not recreate the item. A connected page can still provide read-only diagnostics after an interaction failure. |
| `widget_screenshot_unavailable` | Continue with returned text/errors/requests, restore capture and retry inspection. Visual verification is incomplete. |
| `widget_activation_failed` or an uncertain activation reply | Activation may already have succeeded. Retry the SAME id, revisionHash and expectedRevision to finish selection without activating twice. |
| `widget_activation_conflict` | Read and review the concurrent change. Do not blindly renew expectedRevision and overwrite it. |
| `page.status: ready`, visible and interactive | Use the returned targetID, observe and verify. No additional open/reload is needed. |
| `initializing` | Check `widget_targets.unavailable` for progress. If it remains unchanged, inspect the cause instead of cycling open/reload or recreating the widget. |
| `failed` | Address the reported failure before reloading. Do not treat a mount record as a ready page. |
| `preview` | Inspect first; activate the exact revision when the user requested a working widget. If already active, open the existing page for interaction instead of repeatedly activating. |
| `background` | Inspect can continue without foreground navigation. Ordinary interaction needs the existing conversation tab opened; repeated reload will not bring it forward. |
| `pendingRevisionHash` | Reload loaded the active version. Inspect and activate the pending hash to use the new edits; commit and reload alone do not publish them. |

`widget_open` preserves the page's selected version. `widget_reload({id})` loads the latest active revision; an explicit revisionHash can load a committed debugging preview. Both same-version refresh and version switching use this one reload tool. Reload replaces targetID and cancels in-flight input: discard the old target and state version, then observe the returned target. It never starts a new round or resumes paused participants, and it does not switch the foreground conversation. Other independent pages keep their selected versions.

Before activating or reloading a different source version, tell the user the current page state will not carry over; shared durable storage remains. Surface returned `warnings`. Same-version reload restores committed page state; React-only unsaved values are transient. Store records that must survive upgrades in `pudding.storage` with compatible schema changes.

When reporting completion, distinguish **saved**, **activated**, and **verified**. For a usable widget, confirm `widget.activeRevision` and `page.revisionHash` match the inspected hash, inspect the screenshot/runtime diagnostics, and verify the requested behavior on the available target. Verify business results, not just successful input delivery. Report any remaining capture, background-interaction or external-service limitation explicitly. Leave a draft unactivated if the user requested a draft; do not manufacture extra live data merely to claim verification.
