# Pudding 0.26.1

This release follows 0.26.0 and includes Desktop changes through `875e2151`. Core is pinned to `368ce86b` with SQLite schema v80 unchanged. Core CI and the release-mode snapshot check passed. The Antigravity CLI may ignore the auto-compaction override.

## Release Notes

### Git and conversations

- Commit and push in one step, or publish a new branch. If the remote step fails, retry it without repeating the local commit. Pushing also sends earlier unpushed commits.
- Send tasks and follow-ups between main conversations without a separate dispatch prompt. The receiving conversation still applies its own tool, folder and app permissions.
- Set an independent auto-compaction threshold for Antigravity. Support depends on the installed CLI.

### Approval settings

- Clicking the arrow after hovering over Auto now keeps AI approval settings open. The arrow is easier to click and keyboard navigation returns focus to the control you used.
- Shortened the approval descriptions in all eight languages and made the scope available to screen readers.
- The model picker now shows which model AI approval follows when you use the conversation model.

### Terminal and composer

- Live command output now follows the latest lines. Faded edges indicate when there is more output to scroll through.
- Adjusted the spacing between setup options and the composer in new conversations.
