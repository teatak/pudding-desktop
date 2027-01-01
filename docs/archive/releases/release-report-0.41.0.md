# Pudding 0.41.0

This release follows 0.40.0. Desktop changes through `e34e230` use Core `1daaeca1`. The database stays at v82. Remembered script approvals live in memory.

## Release Notes

### Open and copy links

- Right-click a web link in a conversation to open it in your default browser or copy its address. A regular click still opens the link in Pudding.

### Review project scripts

- On macOS, allow a supported script once or let it run again in this chat. For built-in commands, Pudding checks the script contents, arguments, directory, environment and access scope. For external agents, the choice is tied to the agent, script, arguments and directory. The agent's environment and dependencies can change.
- Revoke repeat access in Temporary permissions or restart Pudding to clear it.
- In Auto mode, Smart approval can use up to four recent user messages, plans, tool summaries and earlier decisions to review commands. For eligible scripts, it also receives redacted code, Git status and file comparisons. The agent can try a less privileged approach before asking you to decide.

### Keep working in longer conversations

- Automatic summaries use smaller batches for very long conversations and have more time to finish. When an agent reports no available models, the picker now says so.
- File edits can recover from more patch mismatches. In projects with multiple folders, Pudding can suggest an absolute path when a relative path has a single match in the allowed folders.

## Verification

- Core CI and 268 targeted Core checks passed, covering command review, script permissions, compaction, file editing and temporary workspaces.
- The release pin check, TypeScript, desktop build, 266 Web checks and nine Electron link menu checks passed. The menu checks used simulated browser and clipboard actions.
- Isolated Electron checks on Apple Silicon passed for command permission reuse, scope changes and revocation, and for Markdown links, draft retention and approval cancellation.
- Platform receipts record candidate checks. Windows ARM64 is cross-compiled on x64.
