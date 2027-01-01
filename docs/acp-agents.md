# 添加本地 Agent

打开 **设置 → Agent**，按接入方式管理本机的编程助手。

- **ACP** 选择预设，或通过「自定义」添加支持 ACP 标准输入输出的程序。
- **Codex** 添加、切换或重新登录 ChatGPT 账号。切换时进行中的任务继续使用原账号，退出时该账号的任务会停止。对话里的快速切换入口仍可使用。

## 查看能力和用量

在「设置 → Agent」中点击「验证连接」，可查看 ACP Agent 支持的输入类型、推理强度、接力角色和会话恢复方式。模型选择器中的刷新按钮会重新获取模型和能力。

Antigravity 和其他 ACP Agent 共用模型选择器，按各自的配置缓存能力。Antigravity 一次返回所有模型的强度选项。桌面端再次启动时，输入框先按上次的结果显示推理强度和原音按钮，后台确认模型能力后即可操作。遇到只返回当前模型强度的 Agent，Pudding 会在切换后后台补齐选项，不影响选模。

- **Antigravity** 点击用量图标可查看各时段的剩余额度和重置时间。
- **Qoder 和 Qoder CN** 模型名称旁显示 CLI 提供的积分消耗倍率。点击用量图标可查看剩余积分和套餐到期时间。两个版本分别查询。
- **Codex、Grok Build 和已有的 Cursor CLI** 点击用量图标会打开官方用量页面。浏览器可能登录了不同账号，请核对账号。

本机额度仅在打开用量面板时查询，结果缓存一分钟。面板里的刷新按钮可以立即重查。没有可用查询方式的 Agent 会隐藏用量图标。

输入框旁的圆环表示当前对话的上下文占用。优先使用 Agent 通过 ACP 上报的数据。Qoder 和 Qoder CN 没有上报时，Pudding 会从本机对应会话的记录中读取占用比例。只有比例时，面板显示百分比，不推算 token 数。

## 会话文件

没有项目目录时，本地 Agent 默认在 `<PUDDING_HOME>/workspaces/<会话 ID>` 工作。代码模式没有其他授权目录时也使用这里。切换 Agent、关闭应用或归档会话都会保留文件和 CLI 写在这里的授权配置。只有永久删除会话时才会一起清理。项目本身的文件不受影响。

命令和文件工具使用的系统临时目录仍会清理，需要保留的成果请放在项目或会话工作区。

## 添加 ACP Agent

还没配置模型和 Agent 时，新对话页也有「添加本地 Agent」入口。

1. 选择预设，打开卡片里的安装说明。安装 CLI 后，复制登录命令到终端运行。使用 Qwen Code 时，先运行 `qwen`，等程序启动后再输入 `/auth`。
2. 核对启动命令和参数。命令可以填写程序名或可执行文件的绝对路径，参数每行一个。只使用信任的程序，别把密钥写进启动参数。
3. 点击「验证连接」查看可用模型和支持的功能，再保存。从新对话页添加通用 ACP 时，会优先选中 CLI 返回的当前模型。如果列表中没有该模型，则选第一项。也可以直接保存，安装或登录后再到模型选择器刷新。

编辑已有配置时，「安装与登录说明」默认收起。验证连接时如果 Agent 提示需要登录，说明会自动展开。完成登录后再次点击「验证连接」。

刚安装完 CLI，直接点击「验证连接」即可。Windows 会查找系统和用户最新的 PATH，macOS 会重新读取登录 Shell 的 PATH。若安装器只在当前终端临时设置了 PATH，请在「启动命令」中填写程序的绝对路径。

Windows 识别预设时忽略文件名大小写和 `.exe`、`.cmd`、`.bat` 后缀。保存时保留原始命令和已有配置的会话关联。

已添加的预设会标为「已添加」，停用后仍保留。可直接编辑或重新启用，删除配置后才能再次选择该预设。

浏览预设不会安装程序，也不会启动 CLI。测试连接会在临时目录启动所选程序，不发送聊天消息，也不挂载项目工具。

## 预设

点击 Agent 名称查看安装说明。在终端完成登录后，选择预设即可自动填入 ACP 启动命令和参数。

| Agent | 终端登录 | ACP 启动命令 | 参数（每项一行） |
| --- | --- | --- | --- |
| [Antigravity](https://antigravity.google/docs/getting-started/?tab=cli) | `agy login` | `agy` | `acp` |
| [Claude Code 适配器](https://github.com/agentclientprotocol/claude-agent-acp#standalone-executables) | `claude-agent-acp --cli auth login` | `claude-agent-acp` | 无 |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) | `copilot login` | `copilot` | `--acp`、`--stdio` |
| [Grok Build](https://docs.grok.com/build/overview) | `grok login` | `grok` | `agent`、`stdio` |
| [Kimi Code](https://moonshotai.github.io/kimi-code/en/guides/getting-started.html) | `kimi login` | `kimi` | `acp` |
| [OpenCode](https://opencode.ai/docs/) | `opencode auth login` | `opencode` | `acp` |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/) | 运行 `qwen`，再在会话中输入 `/auth` | `qwen` | `--acp` |
| [Qoder](https://docs.qoder.com/cli/acp) | `qodercli login` | `qodercli` | `--acp` |
| [Qoder CN](https://docs.qoder.cn/cli/installation) | `qoderclicn login` | `qoderclicn` | `--acp` |

Claude Code 需要单独安装 ACP 适配器。使用独立安装包时，请把 `claude-agent-acp` 和随附的 `claude` 放在同一目录。

已有的 Cursor CLI 配置继续使用原命令，可与 [Grok Build ACP](https://docs.grok.com/build/cli/headless-scripting) 并存。

Qoder 国际版也识别 `qoder`。两版的模型列表和原生会话各自独立。

## 启动环境变量

编辑 ACP Agent 时，Pudding 会根据启动命令显示对应的配置卡片。设置只传给这个 Agent，下一轮启动时生效。选「跟随默认」或关闭开关会移除 Pudding 设置的变量，沿用 CLI 原有配置。

| Agent | 卡片设置 | 对应的环境变量 |
| --- | --- | --- |
| Antigravity | 自动压缩阈值，预设为 80%，可直接选 70%、80%、90% 或自定义为 `800K` 等 | `AGY_CLI_AUTO_COMPACT_OVERRIDE` |
| [Qoder](https://docs.qoder.com/cli/settings-reference) 和 [Qoder CN](https://docs.qoder.cn/cli/settings-reference) | 按需加载 MCP 工具 | `QODER_MCP_LAZY=1` |
| [Claude Code](https://code.claude.com/docs/en/env-vars) | 停用 CLI 自动更新 | `DISABLE_AUTOUPDATER=1` |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) | 停用 CLI 自动更新 | `COPILOT_AUTO_UPDATE=false` |
| [Kimi Code](https://moonshotai.github.io/kimi-cli/en/configuration/env-vars.html) | 停用 CLI 自动更新 | `KIMI_CLI_NO_AUTO_UPDATE=1` |
| [OpenCode](https://opencode.ai/changelog) | 停用 CLI 自动更新 | `OPENCODE_DISABLE_AUTOUPDATE=true` |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/) | 停用使用统计 | `QWEN_USAGE_STATISTICS_ENABLED=false` |

在底部「自定义环境变量」中点击「添加变量」，分别填写变量名和值。已有的其他变量会保留。变量名不能重复。环境变量在本机明文保存，请勿填写密钥。

部分 AGY 版本可能忽略自动压缩阈值。审批和 Git 提交信息也会使用该 Agent 的启动环境。

## 升级和历史会话

首次升级时，Pudding 会为用过的 Antigravity、Qoder 和 Qoder CN 建立配置。已归档会话、执行或审批模型、原生会话记录和显式设置过的 AGY 压缩阈值也会纳入判断。原有标识、历史消息和原生会话关联保留。原 AGY 压缩阈值移入启动环境变量，曾主动清空时继续沿用外部环境。Codex 账号和授权记录仍单独保存。

设置保存在 Pudding 数据目录的 `config/agents.yaml`。停用后可重新启用。删除只移除配置，重启不会自动加回。自定义 Agent 重新添加时会获得新标识，想稍后沿用原配置时建议先停用。

## 支持范围

- 通用 ACP 读取 CLI 提供的模型、推理强度和输入能力。没有模型列表时使用 CLI 默认模型。
- 优先通过 `session/resume` 恢复原生会话，其次使用 `session/load`。两者都不支持时，Pudding 会带上近期对话片段继续。
- Antigravity 保留原有的插话、原生提问和自动压缩阈值。已有配置和历史会话可以直接继续使用。
- 本机桌面端对已启用的预设和自定义 ACP 开放相同的入口。可在定时任务中选择模型、给子 Agent 指定模型，也可以在跨会话任务完成后自动回到原会话汇报。
- 已配对的浏览器可以直接使用电脑上已启用的所有预设和自定义 ACP Agent，包括以后启用的 Agent。详见[远程访问](remote-access.zh-CN.md#配对使用与撤销)。
- 生成 Git 提交信息和智能审批会单独启动临时会话，不接入当前对话的 Pudding 工具。CLI 支持删除会话时，结束后会一并删除。

### 排队和插话

任务运行时，按 Enter 会把消息排到下一轮。Agent 声明支持插话或运行中追加消息时，可以按 ⌘ Enter（Windows 和 Linux 用 Ctrl Enter）补充当前任务的要求，也可以点排队消息上的「立即引导」。预设和自定义 Agent 使用同一套判断。

Agent 可能要等当前工具执行完才会处理新要求。等待审批或填写表单时，请先处理对应请求。如果提示 Agent 未确认收到引导，消息仍保留在对话里。建议先看它接下来的回复，再决定是否重发。

### 通用 ACP 对话的审批

Pudding 工具沿用会话审批规则。确认连接、会话和当前轮次后，读取 Pudding 工具目录和进入工具调用入口可单次放行。实际操作仍需通过 Pudding 的权限检查。

Agent 自行放行的操作不受影响。对于 Agent 发来的原生授权请求，Pudding 按收到请求时的档位处理。

- **请求批准** 由你选择 Agent 提供的授权选项。
- **替我审批** 自动允许本次读取已授权目录内可核实的普通文件。Agent 自己运行的命令和文件修改可交给审批模型审核。未开启智能审批、审核超时或未通过时由你确认。
- **完全访问** 对上述可识别的请求自动选择「允许一次」，不更改 Agent 自己的沙箱或长期授权。

无法识别的操作、额外目录访问、第三方 MCP 和没有唯一单次允许选项的请求仍由你确认。

使用「替我审批」时，Antigravity 申请在沙箱外运行 `git push origin test` 这类普通推送，可以选「本会话记住此操作」。Pudding 只在当前会话复用对同一仓库、远端名称、实际推送地址和分支的授权。「允许此次」仍然只生效一次。强推、删除分支、同时推送多个分支、附带其他命令或可执行的推送钩子都走原审批流程。可在「临时授权」撤销，切换审批模式或重启后也会失效。

当 Agent 通过 Pudding 的 `builtin_command_run` 在沙箱外重复运行项目脚本时，macOS 上可以选择「本会话允许重复运行此脚本」。只有脚本内容、参数、工作目录、环境和授权范围相同才会复用。脚本调用的其他代码可能变化，只对你信任的脚本使用。可在「临时授权」撤销，重启后失效。

在当前会话的「替我审批」中打开「智能审批」，默认跟随当前会话模型，也可以单独选择任一已启用的 ACP、Codex 或 API 模型。清除指定模型后恢复跟随。审批模型会收到本轮指令、操作参数和项目路径。审核命令时还可能收到本会话最近 4 条用户消息和一条手动批准过的命令及退出码。这些记录仅供参考，模型只能批准本次操作。你可以随时在该会话里更换模型或关闭智能审批。点击工具旁的小盾牌可查看审批来源和原因。

### ACP 接力模式

在支持只读沙箱的 macOS 桌面端，小布、普通会话和项目会话都可以在代码模式下使用接力。已启用的 ACP Agent 可选作规划模型或执行模型。Antigravity 需要支持默认模式，且只能选择普通模型，Orchestrator 系列不参与接力。接力需要 CLI 能连接 Pudding 提供的 MCP 服务并调用交接工具。

没有项目目录时，Agent 在该会话的独立目录中启动。接力时，工作目录和已授权目录对 ACP 进程只读。文件修改和命令通过 Pudding 工具执行，沿用当前会话的审批设置。

规划模型提交计划后等执行结果返回原会话，再验收或要求返工。独立的执行模型使用临时会话，返工时沿用该会话。接力结束后会关闭临时会话，CLI 支持删除时一并删除。

## 开发联调

使用同级 `pudding-core` 工作区时运行 `make desktop-dev-local`。Core 的 `internal/acp`、`internal/engine` 和 `internal/api` 测试使用模拟 CLI。桌面端在 `web` 目录运行 `npm run smoke:reasoning` 验证登录提示、刷新、选模和接力。
