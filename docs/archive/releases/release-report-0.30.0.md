# Pudding 0.30.0

This release follows 0.29.2 and includes Desktop changes through `891b84d3` and Core `9da60a45`. The database remains at schema version 80.

## Release Notes

### Use local agents in more places

- Choose an enabled ACP agent for scheduled tasks, Git commit messages, optional AI approvals and task handoffs.
- Paired browsers can use the preset and custom ACP agents you enable on your computer, including agents you enable later. Sign-in and launch settings stay on the computer.

### Guide a running conversation

- Answer supported agent forms directly in the chat. Queue a follow-up for the next turn, or send guidance to the current turn when the agent supports it.
- Antigravity and other ACP agents share a model picker. When a model needs to load its reasoning options, you can switch to it right away.
- Related actions such as file reads and searches stay grouped when you reopen a conversation.

### Resume work across panes and widgets

- In focus mode the sidebar collapses automatically only when the window is narrower than 720 pixels. Your manual preference is preserved when you leave focus mode.
- With reduced motion enabled, the model picker opens without an animation.
- Split conversations reopen at the saved ratio. Double-click the divider to restore equal panes.
- Widgets can notify an agent while a question is waiting for your answer. If delivery fails, the desktop app shows which agent missed the request.

## Verification

- Source checks covered remote access over LAN and an isolated relay, including pairing, credential filtering, page edits, reconnects and revocation.
- Source Electron on Apple Silicon exercised split restoration, independent drafts and submissions, model selection with simulated agents, and transcript activity.
- A disposable database created with the 0.29.2 Core retained both sessions and their tool records across upgrade, restart, rollback and another upgrade. All five integrity checks passed.
- The build receipt and platform validation logs record checks on the final packages.
