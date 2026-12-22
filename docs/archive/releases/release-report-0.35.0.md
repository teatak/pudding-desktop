# Pudding 0.35.0

This release follows 0.34.0. Desktop changes through `ce4f54a` use the same Core revision, `f1178b6f`. The database stays at schema v81.

## Release Notes

### Find things from a new tab

- Type in the address bar to see matching favorites, Studio items, tasks, files and browsing history. The list opens below the address bar and keeps your place on the start page.
- Use Tab or the arrow keys to select a suggestion, then press Enter to open it. Press Esc to close the list and keep what you typed.
- In either address bar, type a site name like `google` and press Ctrl+Enter to open `https://www.google.com`.

### Switch between browsing and chat

- Quick access and Studio keep a steadier layout when you enter focus mode. Closing the last tab takes you straight back to chat without flashing a white border around the message box.
- When you reopen Pudding, the Antigravity model picker and voice controls show the last known options while Pudding checks which ones are available.

## Verification

- On Apple Silicon, 167 targeted Web tests and 73 Electron checks passed across the workspace overview, link loading, workspace layout and assistant conversations. TypeScript, desktop and remote Web builds, and the release Core snapshot check passed.
- The candidate receipts record full platform verification. Windows ARM64 is cross-compiled on x64.
