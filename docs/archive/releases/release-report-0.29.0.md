# Pudding 0.29.0

This release follows 0.28.1 and includes Desktop changes through `f1ceb112` and Core `c8022ba2`. SQLite stays at v80. Session files move to per-session workspaces on disk.

## Release Notes

### Set up local agents

- Open Settings → Agent to manage Codex accounts and local ACP agents. Choose a preset such as Grok Build, follow its install and sign-in instructions, and test the connection before saving.
- The model picker shows what each agent supports. Check Antigravity quotas and Qoder credit balances, see Qoder model multipliers, or open a supported agent’s usage page.
- Choose Qoder CN as the executor in a handoff. Qoder and Qoder CN keep separate model lists and balances.

### Keep conversation files together

- Without a project folder, local agents and Code mode now share a workspace for each conversation. Files stay there when you switch agents, quit Pudding or archive the conversation. Permanently deleting the conversation removes its workspace.
- Open the updated app before February 18, 2027 at 00:00 (UTC+8) to migrate existing session workspaces automatically. Pudding preserves conflicting files in a recovery folder and keeps links to moved files working.

## Verification

The macOS source preflight passed the web suite and 18 native browser scenarios. A model-selection check timed out once and passed on a separate run with simulated agents. A disposable 0.28.1 upgrade preserved both copies of a same-named file, CLI settings, directory permissions and historical paths across a restart. Platform results are recorded in the build receipt.
