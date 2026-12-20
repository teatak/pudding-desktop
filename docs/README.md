# Desktop 文档索引

本仓维护 Electron、Web UI、macOS Helper 与桌面发布。daemon 和公共契约见 [core 文档](https://github.com/teatak/pudding-core/blob/main/docs/README.md)。当前行为以源码／契约／测试为准。

## 插件与小组件开发文档

面向作者的中英文指南统一在 [Hub 开发文档](https://github.com/teatak/pudding-hub/blob/main/docs/README.zh-CN.md)／[English](https://github.com/teatak/pudding-hub/blob/main/docs/README.md)：[插件开发](https://github.com/teatak/pudding-hub/blob/main/docs/plugin-development.zh-CN.md)、[小组件开发](https://github.com/teatak/pudding-hub/blob/main/docs/widget-development.zh-CN.md)、[完整 SDK](https://github.com/teatak/pudding-hub/blob/main/docs/widget-sdk.zh-CN.md)。本仓保留实现、产品行为和验收记录。


Email 插件的新增预设需要配套 Core 协议 59 / Plugin API 1.3。支持 iCloud、Gmail、QQ、163/126、Yahoo、Fastmail 和自定义 IMAP/SMTP，指南见 [Hub 邮件配置](https://github.com/teatak/pudding-hub/blob/main/docs/email.zh-CN.md)。本地联合开发使用 `PUDDING_CORE_DIR` 指向当前 Core 源码；发布时再更新 `core.lock.json`。

## 当前参考

| 文档 | 内容 |
| --- | --- |
| [小组件与内置浏览器 DevTools](guest-devtools.md) | 独立调试窗口、快捷键、请求过滤根因与 Chrome 远程调试 |
| [内置浏览器 WebAuthn](browser-webauthn.md) | Mac 本机 Touch ID、签名权限、账号选择、自动化等待与验收边界 |
| [Studio：Page、Sheet 与小组件](studio.md) | 当前内容入口、Widget 源码／运行／共享，以及明确标注的早期实现记录 |
| [Markdown：Milkdown Crepe](features/studio-crepe.md) | Studio Page 与项目 Markdown 共用编辑器、原文保真、项目文件保存／冲突、AI 范围保护和回归命令 |
| [内容命名约定](content-naming.md) | 笔记／文档、插件、i18n key、Web 模块与兼容边界 |
| [桌面 UI 设计与实现边界](design.md) | 当前主题、布局、状态和验证要求 |
| [项目 Git 操作](project-git.md) | 检查更新、拉取、推送、提交草稿和状态反馈 |
| [操作反馈与全局提醒](features/notifications.md) | 普通操作就地反馈、上方提醒、重复提示合并与归档撤销 |
| [附件与多模态输入](attachments.md) | 附件事实源、图片／音频投递、队列编辑及清理边界 |
| [Markdown 与本地文件链接](local-html-preview-and-links-design.md) | 文件定位、HTML 预览、浏览器复用和确认边界 |
| [失败轮次重试](turn-retry.md) | 重试条件、历史展示和跨仓联调 |
| [流式性能说明](transcript-stream-performance.md) | Worker 高亮、折叠渲染、delta 合并及测量证据 |
| [开发版空闲内存排查](memory-retention.md) | React 性能记录保留修复、后台更新回归及 GPU 结论边界 |
| [Computer Use](computer-use-design.md) | macOS 观察、操作、授权和恢复契约 |
| [Voice Input Architecture](voice-migration-plan.md) | 语音输入、原音与小布实时通话 |
| [桌面发布](releasing.md) | core 锁定、构建、签名、公证与发布流程 |
| [Microsoft Store 自动送审](windows-store-api.md) | Entra 配置、凭据保存、候选包上传、送审、状态与中断恢复 |
| [Mac 统一构建入口](desktop-build.md) | 固定源码，通过 SSH 调用 PVE 单机生成 Windows x64 / ARM64 候选产物；原生与交叉验收边界 |
| [远程访问使用说明](remote-access.zh-CN.md) / [English](remote-access.md) | LAN HTTP、Docker relay 登记、配对、撤销、Windows 配置与当前边界 |
| [远程访问实施报告 / Implementation report](remote-access-implementation.md) | 三仓交付、macOS／Windows 验证结果及真实手机、公网与容量发布验收 |

## 跨仓当前契约

| Core 文档 | 用途 |
| --- | --- |
| [架构](https://github.com/teatak/pudding-core/blob/main/docs/technology-decisions.md)／[契约对照](https://github.com/teatak/pudding-core/blob/main/docs/contracts-checklist.md) | 协议和状态所有权 |
| [会话协作](https://github.com/teatak/pudding-core/blob/main/docs/session-collaboration-plan.md) | 内置插件、父子调度、右侧完整会话和主窗口审批 |
| [定时任务](https://github.com/teatak/pudding-core/blob/main/docs/scheduled-tasks-plan.md) | 独立管理页、原会话执行、规则、记录与通知 |
| [用户问题收集](https://github.com/teatak/pudding-core/blob/main/docs/user-input-flow.md) | 等待与异步补答 |
| [Agent 工具契约](https://github.com/teatak/pudding-core/blob/main/docs/agent-tool-contracts.md) | 文件、命令和附件工具当前行为 |

协作与定时任务共用右侧会话任务卡片；窄栏逐项显示图标，展开工作区后继续保留。协作列表工具已映射为“查看子任务列表”（含繁中、英文）；准确 core 依赖由 `core.lock.json` 定义，具体发布范围以对应发布报告为准。
子任务支持在工作区总览中单个／批量归档已完成任务，并在原主会话总览中查看和恢复；不进入设置的会话归档，不独立计时删除。主会话过期清理会带走全部子任务。每次用户请求最多新建 3 个子会话，续跑、重试和归档不重置额度；已有超限任务不会自动清理。

## 插件与模型凭据

模型 API Key，以及插件连接的 OAuth token、API token、密码和群晖 SID 等，均由 Electron `safeStorage` 加密，配置只保留凭据引用；旧数据首次读取时迁移，失败保留原数据并报错。编辑时不回传已有秘密，留空保留，选填秘密有明确的清除操作。群晖登录密码和验证码仍只用于当次登录。

Core 需要桌面端提供的私有加密桥接，系统凭据库不可用时不退回明文。配置和密文需一起备份；换机器、系统用户或数据目录可能需要重新连接。实现及恢复边界见 [Core 插件凭据说明](https://github.com/teatak/pudding-core/blob/main/docs/plugins.md#encrypted-connection-credentials-protocol-56)。模型配置使用独立的凭据目录，插件和模型删除操作不会清理彼此的密文；MCP 配置中的字面量秘密不在本次迁移范围。编辑模型时仅显示“已设置”，旧密钥不回显；加载模型列表由后台读取密钥，未保存的连接地址变更需先保存或填写新密钥。

本地联合验证须设置 `PUDDING_CORE_DIR` 指向修改后的 Core checkout，发布前按现有流程更新 `core.lock.json`。原生凭据冒烟为 `web/node_modules/.bin/electron electron/smoke/plugin-credentials.cjs`，只在临时目录处理合成凭据，需要可用的系统凭据库。

## 设计与演进

| 文档 | 内容 |
| --- | --- |
| [会话互通与 @ 会话引用](session-interoperability.md) | 普通主会话定向协作、按任务选择回报，以及 @ 会话二级菜单 |
| [让外部 Agent 使用指定会话的工具](external-agent-mcp-design.md) | 会话邀请、工具与权限继承、MCP 工具实测、Skill 热加载及首版验收 |
| [添加本地 Agent](acp-agents.md) | ACP 预设与自定义命令、AGY 历史会话、登录和权限 |
| [在 Pudding 对话里使用 Antigravity](antigravity-acp-plan.md) | 五步实施计划，前四步核心链路已验证；包含 ACP 对话、MCP 工具、双栏选择器、实际限制与待做的真实修 bug 验收 |
| [在 Pudding 对话里使用 Codex](codex-app-server-plan.md) | 开源本地版的 ChatGPT 授权、与 agy ACP 共用的能力、App Server 适配及五步验收计划 |
| [接力模式设计与实施计划](execution-delegation-design.md) | API、AGY 和 Codex 可分别担任规划和执行角色，涵盖计划交接、会话隔离、验收和用量对照 |
| [小布 Live 的 Windows 接入计划](windows-live-plan.md) | x64 和 ARM64 能力缺口、双向音频、视频共享、工具复用及实机验收 |
| [Windows 命令沙箱实施计划](windows-command-sandbox-plan.md) | MXC 版本要求、宿主机审批、项目缓存与 Windows 虚拟机实测 |
| [小组件运行时授权](widget-permissions-design.md) | 剪贴板只写与系统通知的独立授权、权限管理、通用通知 API 和原生投递生命周期 |
| [Studio 与对话工作区融合实施方案](studio-workspace-unification-plan.md) | 左侧统一内容导航与内容库、切内容保持会话、原地并排与专注小窗；实施范围与回归记录 |
| [Markdown 编辑器选型与 AI 局部编辑](markdown-editor-and-ai-editing-design.md) | Tiptap／Milkdown／CodeMirror 早期评估、Agent editor 交互、Markdown 保真、笔记范围锁与事务修改；Studio Page 当前接入见上方 Crepe 实现说明 |
| [手机远程访问与 pudding-relay 设计](remote-access-and-relay-design.md) | 手机浏览器、局域网直连与自部署中继、配对与授权、轻量 admin、部署及发布验收；双平台与本地三仓联调通过，真实手机、公网与容量待验收 |
| [Pudding 个人助手与团队人机协作规划](team-collaboration-and-assistant-plan.md) | 2026-10-23：唯一助手默认进入聊天、三个点编辑资料与按部位装配；默认小布／Puddy，不支持归档；记忆取用待接通，会话调度留在第二阶段 |

## 路径约定

`web/`、`electron/`、`native/` 相对本仓；`internal/`、`cmd/`、`contracts/` 属于 core。历史路径、行号和临时证据对应原记录版本，不保证现在存在。`core.lock.json` 定义发布依赖，`web/contracts/` 为生成文件，不手改、不提交。

