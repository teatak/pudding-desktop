# Pudding 0.16.0

以 0.15.1 为基线。当前 Desktop 的 Core 已锁定到 `4ef870b6`。数据库从 v69 升至 v70，本地 Agent 会话按提供方和账号分别保存。

用 0.15.1 正式 daemon 创建临时 v69 数据库，在最新 Core 上升级并重启。Antigravity 原线程、会话标题和审批设置保留。旧版拒绝打开 v70，换回升级前备份后可正常启动。[Core CI](https://github.com/teatak/pudding-core/actions/runs/46220543810)

## Release Notes

### Desktop source code

- The desktop app, native helpers and build tools are now open source under Apache-2.0, alongside Pudding Core. [Desktop source](https://github.com/teatak/pudding-desktop)

### Codex in Pudding

- With the official Codex CLI installed, select Codex in the local agent model picker and sign in with an eligible ChatGPT account. You can choose a model and switch between saved accounts.
- Codex and Antigravity keep separate threads, so you can switch between them and return to a previous thread.
- Paired browsers can use the local agents available on the computer and switch between authorized Codex accounts. Account sign-in and sign-out take place on the desktop.

### Conversations and tools

- Touch scrolling in conversation history now stays where you left it while new output arrives away from the bottom.
- Search can find matches in long single-line files. Structured patches handle common single-line indentation omissions when the target is unique.
