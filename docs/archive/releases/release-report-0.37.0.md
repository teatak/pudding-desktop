# Pudding 0.37.0

This release follows 0.36.0. Desktop changes through `7576b4a` use Core `e92922a3`. The database stays at schema v81.

## Release Notes

### Work across conversations

- From a paired device, a main conversation can find and read other main conversations. In Work or Code mode, it can also send a task and receive the result. The receiving conversation uses its own model, permissions and approval settings.

### Review file edits

- Review changes from Codex and ACP agents in the turn that edited the files. Expand a change to compare the lines and undo the edits when needed.
- When line numbers shift, the assistant can locate edits by matching the surrounding code. Ambiguous matches stop the patch before it writes any files.

### Keep your place

- The assistant can scroll while dragging an item to a destination farther down a web page. When both ends are already in view, the page stays in place.
- Reading older messages and expanding tool results keeps your place more reliably. The new tab page lists recent outputs separately with their creation times.
- Selecting the current model and reasoning level closes the menu without saving the same settings again.

## Verification

- On Apple Silicon, 93 targeted Core tests, 293 Web tests, 173 Electron tests, TypeScript and both Web builds passed. Local Core, gateway and Relay checks covered pairing, reconnection and revocation.
- Native transcript history, tool disclosure, model selection and browser targeting checks passed. The horizontal drag fixture waits for its initial scroll event before observing coordinates. It still checks that scrolling invalidates them.
- The candidate receipts record full platform verification. Windows ARM64 is cross-compiled on x64.
