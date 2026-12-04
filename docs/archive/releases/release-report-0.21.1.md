# Pudding 0.21.1

Based on 0.21.0 with Core pinned to `01c2ac43`. Both versions use database schema v72. Targeted checks covered archive undo, old capability tool names, conversation history, original image downloads, and Codex sign-in.

## Release Notes

### Appearance and interactions

- The composer shows a holiday theme from December 1 through 25.
- Refreshed navigation and provider icons. Model names are easier to read in the picker and conversation history.
- Updated archive and download notifications, with clearer **Undo** and **Show in folder** actions.
- Fixed notification details sometimes reopening after you collapse them with the keyboard.

### Agents and images

- Read Antigravity plans in the approval panel and revisit them in the conversation.
- Agents that remember the old authorization tool name can still request approval.
- Fixed cases where previewing an image first could prevent downloading the original.
- Applied upstream security fixes to a library used by Codex sign-in.
