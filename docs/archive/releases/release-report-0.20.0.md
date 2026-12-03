# Pudding 0.20.0

Based on 0.19.0 with Core pinned to `64151e43`. Both versions use database schema v72. Native checks on Apple Silicon covered project folder ordering and entering a linked conversation with an existing draft.

## Release Notes

### Projects and conversations

- Drag project folders into the order you want, or choose **Make primary** to move a folder to the top.
- Select a Git repository by clicking its row. Colored markers in the diff margin show which lines were added or removed in both light and dark themes.
- See where you switched models in a conversation, including when you reopen it or load older messages.
- Files ignored by Git are excluded from the turn’s change list and its undo and redo actions.

### Working with agents

- In a conversation linked to an external agent, choose **Type here** to edit your draft in Pudding. The input locks again after five minutes of inactivity.
- Codex shows the sign-in result when you return to Pudding and can renew credentials during a long turn.
- Antigravity can resume the same conversation after you change its working directory.
