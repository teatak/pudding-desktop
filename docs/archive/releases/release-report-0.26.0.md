# Pudding 0.26.0

Based on 0.25.0 and Desktop `58aaa7ba`, with Core pinned to `e30bc327`. SQLite moves from v79 to v80. A rehearsal with a disposable 0.25.0 database preserved conversation history and approval modes. To return to 0.25.0, restore the pre-upgrade backup.

The certificate and network authentication checks passed locally after switching the test to native clicks. Large Git patches can still fall back to a marked, truncated text preview. See the [release checklist](../../releasing.md#pre-release-assessment) for candidate verification.

## Release Notes

### AI approval

- AI approval is now off by default, including for existing conversations. In Auto mode, you can turn it on for each conversation and choose the conversation model or a separate reviewer.
- The reviewer can approve individual actions, including file deletions and commands outside the sandbox. You still decide which folders and apps Pudding can access.

### Conversations and files

- Planning and execution can share conversation history when both roles use the same model and account.
- Earlier messages stay accessible after reconnecting, even when only recent messages load at first.
- Each conversation now has its own scratch space, shared with commands that use the system temporary directory.

### Reviewing changes

- Select a file in a Git diff to see its changes. Previews now handle quoted filenames, renames and binary files more reliably.
- Code blocks, tables and tool results share a more consistent layout in light and dark themes.
