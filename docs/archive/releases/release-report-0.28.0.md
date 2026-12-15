# Pudding 0.28.0

This release follows 0.27.0 and includes Desktop changes through `c828cc44`. Core is pinned to `1a976c43`. The SQLite schema is unchanged.

## Release Notes

### Quote messages

- Select part of a message or reply and click the quote button, or press Command+L on Mac or Ctrl+L on Windows. The quote goes into the draft in the same pane. You can edit your message or remove the quote before sending.

### Start a conversation

- Connect an external agent from a new chat without setting up a model in Pudding. Copying the invitation creates the conversation and keeps your draft intact.
- The assistant welcome screen now offers model setup alongside the message box. Choosing your first model keeps the input in place.

### Windows commands

- On supported Windows systems, Pudding uses Microsoft Execution Containers to isolate built-in commands. In Auto mode, eligible read-only PowerShell queries can run without an approval prompt. Host access still follows your approval settings.

### Updates

- The sidebar shows download progress and the target version when available. On Mac, the restart action also shows which version will be installed.
