# Pudding 0.23.0

Based on 0.22.1 with Core pinned to `8e91c3ca`. SQLite schema v75 adds optional result collection for cross-session task dispatches and defaults existing rows to collect results. Disposable upgrade and rollback checks verified the v74-to-v75 migration, automatic pre-upgrade backup, foreign-key integrity, and rollback restoration. This release builds and publishes macOS (`arm64` and `x64`) artifacts only.

## Release Notes

### Session collaboration

- Send tasks across sessions with optional result collection, and reference another session directly from the `@` mention menu.
- Open `session://` links directly and view collaboration task progress in the conversation.
- Notify the originating session when a queued collaboration task is archived before completion.

### Project Git and files

- Fetch, pull, and push directly from the project Git bar, with clear status when a branch has no upstream remote and push disabled when no commits are ahead.
- Preserve commit message drafts and the active repository when opening the branch menu, alongside refined Git panel layout and file status tooltips.
- Compact single-child directory chains in the project file tree for faster navigation.

### Usage and models

- Break down and filter daily usage statistics by model in Usage settings, with catalog profiles and local agent display names.
- Support Antigravity quota lookup over remote connections, and hide `/compact` in local agent sessions where it does not apply.

### Tools and browser

- Improved built-in browser wait matching, typing resilience, and element observation.
- Improved file patch shortcuts, macOS Swift/Xcode tool isolation, and Codex CLI executable discovery.
