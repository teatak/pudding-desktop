# Pudding 0.36.0

This release follows 0.35.0. Desktop changes through `45bfc2c` use Core `530f5632`. The database stays at schema v81.

## Release Notes

### Create and edit files

- Start a draft in the file editor, even in a conversation without a project. Choose a name and location when you save. If a file already exists there, you can pick another name without losing your draft.
- Drag a text file into the editor to edit it in place. Pudding asks before overwriting changes made in another app.

### Keep your place while browsing

- When the assistant opens a new page, it opens in a background tab so you can keep typing. Follow a link in the conversation to take over that tab.
- The assistant can read long pages in sections and skip unchanged text where successive screens overlap. Browser results sent to the model are more compact, and the full results stay in conversation history.

### Choose a model

- The model picker now explains when a model is still loading, unavailable or unable to hand off a plan for execution.

## Verification

- Core CI and the release-mode contract check passed. On Apple Silicon, 272 targeted Electron tests, 292 Web tests and TypeScript checks passed. The native file editor smoke test passed 15 checks including first save, conflicts, dropped files and cancellation.
- The release build records platform tests, package checks and native browser results separately. Windows ARM64 is cross-compiled on x64.
