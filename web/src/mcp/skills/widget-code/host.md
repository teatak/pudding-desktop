# Widget host APIs

## Copy, notify and export

### Clipboard

Use `await pudding.clipboard.writeText(text)` for up to 256 KiB. Report copied only after it resolves. The host asks permission, remembers Allow or Deny per item, and provides permission management. Clipboard reads are unavailable.

Refusal rejects with `permission_denied: clipboard.write`. Treat it as a normal permission outcome, without a second error popup. The host handles the neutral permission reminder for later blocked user actions. Do not retry or request permission repeatedly in the background.

### System notifications

These notify the user through the OS, not a model. Check `pudding.capabilities.systemNotifications` before calling the API. When the user enables reminders, call `notifications.requestPermission()` from the visible page; getPermission reads the current prompt/granted/denied decision.

`notifications.show({title,body?,tag?})` accepts title 1–120 characters, body up to 1000 and a nonempty tag up to 80. It returns `{shown:true}` or `{shown:false,reason}`. Reasons are unavailable, closed, permission_denied, permission_required, rate_limited and delivery_failed. Check the result before reporting delivery. Invalid input throws a validation error.

Permission is separate from clipboard writing. An authorized running page can notify while hidden; an undecided hidden page cannot open a prompt. Closing/reloading or revoking permission closes its notifications. The same tag replaces the item's previous notification; delivery is limited to one per item every three seconds. OS notification settings still apply. Use this API rather than new Notification; closing a widget ends its timers.

### Import and export

`pudding.exportFile({filename,content})` opens the native save dialog for text such as CSV, JSON or Markdown. It returns `{saved:boolean}`; cancellation is normal. For binary export, check `pudding.capabilities.binaryFileExport`, pass encoding base64 and base64 content, up to 8 MiB decoded.

If supporting an older SDK, check optional capabilities before newer methods. Use typed optional extensions and separate argument variables where needed for old declarations; do not use any or suppress type errors. A new feature being unavailable must not prevent the rest of the widget from opening.

For import, use a file input/FileReader and validate the complete file before replacing business data. Do not claim a file was saved when the user cancelled.

## Link records or hand off work

`pudding.links.list()` reads persisted links. create accepts left/right sides with source, entityType and entityID; remove takes linkID. Creation/removal require user confirmation. Links retain their original plugin/account identities when source connections change. Show unavailable records rather than silently resolving them against a different account. Multiple external actions remain separate confirmed operations.

`pudding.requestAgent({prompt,context})` asks the user to select a conversation and confirm a model task. Use interaction request-action for already selected participants. System notifications never imply permission to start a model.
