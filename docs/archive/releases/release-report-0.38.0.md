# Pudding 0.38.0

This release follows 0.37.0. Desktop changes through `961f76e` use Core `1cbb7c84`. The v81 to v82 migration saves the last known Codex accounts for conversations and their executors. To return to 0.37.0, restore the pre-upgrade database backup.

## Release Notes

### Choose a Codex account for each conversation

- Choose separate Codex accounts for the main model, the handoff executor and the AI approval reviewer. Git commit message generation remembers your choice for each project.
- Sending waits for an account switch to finish. Running and queued tasks keep their original account. If that account is signed out, sign back in or choose another account for new messages.

### Preview files and review changes

- Play supported audio and video files directly in Pudding. Zoom in on images and start at the default zoom when switching pictures.
- Open a file or review its changes from a subtask in the parent conversation’s workspace.

### Manage approvals from a paired device

- Use a paired Relay device to change a conversation’s approval mode. This also changes the setting on your computer. Full access allows file operations without approval and commands outside the sandbox.
- Direct LAN connections can still answer individual requests. Choose the AI reviewer on the desktop.

### Check the result of desktop actions

- On macOS, the assistant can inspect the same window after an action and report how far an interrupted gesture progressed.

## Verification

- Apple Silicon checks passed for account selection and dispatch, project previews, model switching, both Web builds, TypeScript, the native helper in debug and release, and 291 targeted Electron tests.
- All 1,866 Web tests passed after updating the reviewer assertion to include its account. The window lifecycle checks passed with the media registry in their test environment. The local Core, gateway and Relay smoke verified approval changes over Relay, rejection over LAN, pairing, reconnection and revocation.
- A disposable 0.37.0 database retained both messages, the private thread, and distinct main and executor accounts through upgrade and restart. The old binary rejected v82 and read the automatic v81 backup successfully.
- Platform receipts record the full candidate checks. Windows ARM64 is cross-compiled on x64.
