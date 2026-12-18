# Pudding 0.29.2

This patch follows 0.29.1 and includes Desktop changes through `e98d2ab5` and Core `a23532cb`. It introduces no database or workspace migration.

## Release Notes

### Switch models

- Switch local agent models immediately. Pudding loads the selected model’s reasoning levels in the background and keeps your saved preference while it waits.
- The model picker stays in place when switching roles. Familiar reasoning levels appear in order of intensity, with the agent’s default preserved.

### Understand approvals

- Click the shield next to an agent action to see how it was approved. When Pudding asks you to decide, the prompt explains why.
- In ordinary ACP chats, automatic approval allows a verified read of a regular file in an authorized folder for that request only. Choose an AI reviewer for each conversation. Without one, commands and edits that need approval come to you.

### Check context usage

- Qoder and Qoder CN can show the percentage of context used from the linked session record when the agent omits it. If only the percentage is available, Pudding leaves out unknown token counts.

## Verification

On Apple silicon, 219 targeted web tests, 39 model picker checks and four permission checks passed with isolated fixtures. The checks covered per-model reasoning options, approval reasons, separate approval settings in two conversations, expiring folder access and percentage-only usage. The release-mode Core snapshot matched the lock. See the build receipt for platform checks.
