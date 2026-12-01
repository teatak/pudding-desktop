# Pudding 0.19.0

Based on 0.18.0. Core is pinned to `334e5b2e`. The database schema advances from v70 to v72. An upgrade rehearsal preserved the existing conversation and its Antigravity link and verified the pre-upgrade backup.

## Release Notes

### Puddy and Antigravity

- Give Puddy several assignments at once. Each runs in its own conversation, and its task card links to the corresponding work and result.
- Use a local Antigravity model for delegated work and scheduled tasks that start a new conversation.
- See Antigravity quota by model group and its reset time in the desktop model picker.

### Projects and the built-in browser

- Choose the model that writes Git commit messages for your project.
- Open developer tools for the active browser tab from the menu or keyboard shortcut.
- Fixed an issue where reloading a crashed browser popup could report “Target crashed” even after the page had loaded.
