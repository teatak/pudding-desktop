---
name: widget-code
description: Create and revise interactive Pudding widgets in Code mode.
---

# Widget authoring

To open or operate a saved widget, load `widget-interaction`. To change its source, work in Code mode.

1. If an existing widget's ID is unknown, load `widget-interaction` and find it with `widget_list`. Open or create the draft with `widget_draft_open`. For a new item or the first edit of a downloaded original, choose a clientRequestID and reuse it on retries. Continue with the returned widget.id, including when a copy was made.
2. Edit with `builtin_file_patch` in widget scope. Pass widget_id and the latest draftHash as expectedDraftHash. Commit the draft and inspect its exact revisionHash. Inspect builds and mounts the preview.
3. Check runtime errors, layout and actual data. Previews can read plugin data. Verify writes only within the user's authorization. Read the actual plugin Skill and API before using an external service.
4. Activate the inspected revisionHash with the item's expectedRevision. On an uncertain reply reuse the exact arguments. Before switching versions, explain that page state is version-specific and shared storage survives. Honor a request to leave a draft unpublished.
5. Verify the requested behavior on the returned ready page.targetID. A targetID identifies a live page and changes on reload. expectedStateVersion comes from the latest observation or result on that target. Inspect alone is sufficient for diagnosis. Reload loads the active version; it does not publish pending edits.

Load one detailed guide with `builtin_plugin_load({plugin_id:"widget-authoring", skill_id:"…"})`.

- `widget-data` — package, UI, state, storage and external plugin data
- `widget-collaboration` — declared interfaces, participants, notifications and resume
- `widget-host` — clipboard, notifications, file import/export and links
- `widget-diagnostics` — draft editing, inspection, activation and failure recovery
