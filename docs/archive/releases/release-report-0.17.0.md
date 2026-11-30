# Pudding 0.17.0

Based on 0.16.0. Core is pinned to `89252a92`. The database schema remains at v70.

The feature commits passed [Desktop CI](https://github.com/teatak/pudding-desktop/actions/runs/46337566443) on Apple Silicon and Intel. The pinned revision passed [Core CI](https://github.com/teatak/pudding-core/actions/runs/46327662673).

## Release Notes

### Agent collaboration

- Subtasks can use a different model from the parent conversation. Codex and Antigravity can delegate work and receive the results in the main conversation.
- Retrying a local agent keeps the original request. If a Codex conversation needs its original account, Pudding tells you to switch back.

### Codex sign-in

- The browser shows the sign-in result in your interface language and offers a button to return to Pudding.

### Conversations and files

- File links such as `src/main.ts:12` open at the referenced line.
- The conversation shows clearer processing status, and long commands and errors scroll inside their cards.
- The Plugins, Scheduled Tasks, and Projects shortcuts scroll with the conversation list.
