# Pudding 0.24.0

Based on Mac 0.23.0 and Windows Store 0.22.1, with Core pinned to `9f0db17d`. Mac 0.23.0 and 0.24.0 use SQLite schema v75. Windows upgrades from 0.22.1 use the existing v74-to-v75 migration, which preserves conversation data and defaults existing collaboration tasks to collect results. Git regression checks covered completing merges with an unchanged working tree and keeping deletions from either branch.

## Release Notes

### Project Git

- Browse commit history and inspect changes by commit and file.
- Amend or undo the latest eligible commit.
- Merge branches, choose which side to keep for each conflict, and finish or abort a merge from the Git panel. A merge can finish when the resolved files match the current branch.

### Editor and browser

- Search and replace text in the project editor, and preview local text files in the workspace.
- See browser downloads across conversations in one history, with controls to remove completed entries.
- Refined the composer layout in narrow Studio panels and improved typing in embedded webpages.

### Local agents and Windows

- Improved voice handling for local agents and commit message generation with Antigravity.
- Reduced extra console windows when running local agents on Windows.
- The Windows Store build also brings cross-session task sharing and usage breakdowns by model to Windows.
