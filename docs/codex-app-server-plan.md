# 在 Pudding 对话里使用 Codex

**状态（2026-11-29）**　现有 macOS dev 已接入账号、模型选择器和第 3 步的对话收发。已验证中途引导、停止、Codex 与 Antigravity 互切以及重启后的上下文续接。第 4 步已实测 Pudding 工具、原生工具审批、图片和 PDF 附件。第 5 步已用 Codex 通过 Pudding MCP 修复文件搜索问题。套餐用量接口的结果见第 1 步。首期面向免费、开源、运行在用户电脑上的 Pudding Desktop。用户首次在 Pudding 选择 Codex 时，用 ChatGPT 授权使用自己的套餐额度。Core 在本机启动官方 `codex app-server`，推理请求由该进程发往 OpenAI。Pudding 的模型 API Key 和用户已有的 `codex login` 都不参与这条路径。[OpenAI 开源应用接入说明](https://developers.openai.com/siwc/token-sharing-open-source) · [App Server 接入说明](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)

**交付目标**　用户在现有双栏选择器中选「本地 Agent → Codex → 模型」，在同一个 Pudding 对话里，通过 Pudding 工具读文件、修一个真实 bug、运行测试。下一次打开 Pudding，授权有效就能继续原对话。定时任务也可以在关联对话里自动启动 Codex。

定时任务在触发时读取关联对话的模型、账号和接力设置。通过定时任务新建 Codex 对话时，绑定创建时的默认账号。已经排队的任务保留提交时的模型和账号，执行时仍按会话的审批设置处理。已配对的浏览器可以在普通对话的定时任务上点击「立即执行」。定时触发或工作结果返回后，主会话也可以通过 Pudding 派发 Codex 子任务。账号校验和工具审批仍然生效。

桌面端的小布和子会话都可以在输入框的模型菜单里手动选择 Codex，使用 Pudding 当前已授权的 ChatGPT 账号。首次打开小布时，如果上次选的是仍可用的 Codex 模型，就用它开始对话。用户在小布对话里交办任务时，新建的独立工作会话沿用当前轮的模型，使用 Codex 时也沿用当前轮的账号。原本由 Codex 接手的子会话继续使用派发时的账号。

Codex 会话保存在 Pudding 独立目录中。普通对话和接力模式都用 `pudding_host` 连接当前会话的工具。这个名字由 Pudding 在启动会话时提供，不需要写进 Codex 配置。单独安装的外部 `pudding` MCP 保持原名。

## 现有 agy ACP 哪些能复用

| 环节 | 沿用的能力 | Codex 要做的改动 |
| --- | --- | --- |
| 选择模型 | 双栏 Profile／模型选择器、思考强度、无 API Key 时的入口 | Antigravity 与 `local_agent:codex` 分别获取和刷新自己的目录，在同一选择器下使用各自的品牌和状态。[目录 hook](../web/src/hooks/useModelCatalog.ts) · [目录投影](../web/src/lib/modelCatalog.ts) · [选择器](../web/src/components/ModelReasoningPicker.tsx) |
| 发送与历史 | Core 的 Turn、消息落盘、排队、重试、SSE、历史摘录和输入框行为 | 保留这些入口，在实际启动 Agent 时分发。现有运行时持有 `*acp.Client`，协议调用和输出解析留给各自适配器。Codex 将线程、轮次和工具事件映射回现有 Turn。[Core 会话执行](https://github.com/teatak/pudding-core/blob/7502f73846a4f11ba8cad0aab9668143c8aff6c0/internal/engine/local_agent.go) |
| 会话续接 | 已交付历史的位置、切换 Profile 后补入近期对话、附件导出、插件说明按上下文去重 | 本地线程已按「Pudding 会话、提供方、账号注册」分别保存，原有记录迁入 Antigravity。Codex 保存自己的 `threadId`、工作目录和历史位置；同账号换模型沿用线程，跨账号切换明确提示上下文变化。[持久化结构](https://github.com/teatak/pudding-core/blob/7502f73846a4f11ba8cad0aab9668143c8aff6c0/internal/store/local_agent_schema.sql) |
| 工具与审批 | `puddingd mcp --host`、当前 Turn 的权限、业务工具执行与审批栏、工具行的原始数据 | 每个 Codex 子进程通过本机 HTTP 连接同一个宿主服务，凭证仅对该进程所属的轮次有效。适配 Codex 原生命令、改文件和审批事件。同一宿主调用的内外两条记录合成一个工具行。agy 的工具名前缀和审批选项只适用于 agy。[宿主与轮次绑定](https://github.com/teatak/pudding-core/blob/7502f73846a4f11ba8cad0aab9668143c8aff6c0/internal/engine/local_agent_host.go) · [现有审批映射](https://github.com/teatak/pudding-core/blob/7502f73846a4f11ba8cad0aab9668143c8aff6c0/internal/engine/local_agent_approval.go) · [工具详情](../web/src/components/transcript/TurnParts.tsx) |
| 登录与来源 | Core 凭据存储可按用途隔离，Electron 已提供系统加密桥接；桌面与远程已有来源校验 | 新增 Pudding 自己的 ChatGPT 注册、回调、续期和退出。登录和退出在桌面端办理。已配对的浏览器可在普通对话中使用已授权账号。定时任务保留独立的触发来源。[凭据存储](https://github.com/teatak/pudding-core/blob/7502f73846a4f11ba8cad0aab9668143c8aff6c0/internal/credentialstore/store.go) · [加密桥接](../electron/plugin-credential-bridge.cjs) · [远程网关](../electron/remote-access-gateway.cjs) |

## 五步实施与验收

### 1. 在现有 dev 验证首次授权、用量、首轮回复和一次 MCP 调用

先用本机已安装的官方 Codex 可执行文件和独立的 Pudding dev 数据目录做最小探针。使用 Pudding 的应用名、独立 `CODEX_HOME` 和用户主动发起的授权。通过系统浏览器完成 OAuth，向子进程单独传入本次授权的 access token。按官方配置用 stdio 通信，Responses 走 `https://api.openai.com/v1` 和 HTTP 流式传输。用 `initialize`、`initialized`、`thread/start`、`turn/start` 跑通一句短问答，再通过本地宿主 MCP 读一次测试文件。[官方启动配置](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)

**验收**　临时 Codex 目录没有 CLI 登录也能收到成功的 `turn/completed`；从 Pudding 工具执行记录核对读到的内容。记录 CLI 版本、模型和脱敏事件。套餐预览支持本地 MCP，但会拒绝 Responses 的托管 MCP 和 `tool_search`；要实际验证所选版本生成的请求能调用本地工具。[预览能力边界](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

用同一份 Pudding 授权验证以下三项。区分「返回了零」「没有返回字段」「接口拒绝请求」和「尚未测到」。[Codex 用量协议](https://learn.chatgpt.com/docs/app-server) · [套餐限额错误](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)

| 要验证什么 | 如何判定 |
| --- | --- |
| 套餐剩余额度 | 调用 `account/rateLimits/read`，记录服务返回的额度类别、窗口时长和 `usedPercent`。有数据的窗口按 `100 - usedPercent` 计算剩余百分比。 |
| 额度重置时间 | 检查同一窗口的 `resetsAt`（Unix 秒），有值才换算本地时间。单凭 HTTP 429 无法区分应用限额或整个套餐用尽，也无法推算重置时间。 |
| 会话 token 用量 | 发一轮简短问答，按 `threadId` 和 `turnId` 对应 `thread/tokenUsage/updated`，记录线程累计 `total` 的输入、缓存输入、输出和总 token。另查 `account/usage/read` 的账号统计，单独记录该请求状态。 |

#### 2026-11-29 · dev 用量探针

现有 dev 的 Web 与 daemon 均在线。当时产品尚无 Codex 登录按钮，在同机运行临时探针，完成名为 Pudding 的首次浏览器授权，校验了 ID token 和 `chatgpt.tokens.use.direct` 权限。使用官方 CLI `0.171.0-alpha.13`、空 Codex 目录及上文的 Responses provider 配置。

| 实测项 | 结果 |
| --- | --- |
| 套餐剩余百分比、重置时间 | 两次授权实测中，`account/rateLimits/read` 均返回 JSON-RPC `-32600`。服务要求 Codex 账号认证，未返回额度窗口或重置时间。无授权的空目录对照也返回同一错误。 |
| 账号用量汇总 | `account/usage/read` 同样返回 `-32600`，要求 Codex 账号认证。结论限于这里的 CLI 版本、两个主动查询接口和 Pudding 的套餐授权配置。 |
| 会话 token 用量 | 成功。补测从模型目录选择 `gpt-6-luna`，要求仅回复 OK，`turn/completed` 状态为 `completed`。同一线程和轮次收到了 `thread/tokenUsage/updated`，累计 10,211 token，其中输入 10,206（含缓存命中 8,448），输出 5。该线程只有一次短问答，事件的 `last` 与 `total` 相同。 |

首次探针在获取模型目录时遇到网络错误；该次临时会话结束后重新授权，完成上述短问答。两次临时 OAuth 会话均已成功撤销。此轮验收了授权和用量，宿主 MCP 读取测试文件的结果见第 4 步。

产品可在当前对话展示实际收到的 token 统计；缓存命中已计入输入量。账号用量入口打开 ChatGPT 的「管理用量」，这条路径查不到百分比时不显示余额和倒计时。

### 2. 做成用户可用的登录和模型入口

Core 管理授权状态，Desktop 打开系统浏览器。首次生成稳定的主机 ID，以 `dynamic_agent_client` 注册；监听 `127.0.0.1` 回调，校验 state、PKCE、ID token 签名和 nonce。取得 OpenAI 签发的 client ID，核对 `chatgpt.tokens.use.direct` 后才启用模型。按注册与账号标识隔离保存加密凭据，续期时原子替换轮换的 token；退出时停止请求、尝试撤销并清理本地凭据。前端只拿账号状态。[注册与登录](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [账号与续期](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

在模型选择器中选 Codex，点「使用 ChatGPT 继续」完成授权。登录后，顶部邮箱菜单说明额度来自当前账号的 ChatGPT 套餐，可在这里切换或添加账号、管理用量、退出当前账号。退出后可在同一处选择已保存的账号重新登录。「设置 → Agent」中的默认账号供新选择使用。已有会话单独保存账号，主模型、接力执行模型和 AI 审批可以分别选账号。Git 提交信息生成按项目记住选择，无项目时按会话记住。用所选授权访问 `GET /v1/models` 获取账号可见模型，采用返回的模型 ID，强度只展示当前模型和客户端均支持的档位。CLI 的 `model/list` 可能返回内置目录，真实推理才验证该次请求的使用资格。[模型目录](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [官方界面指引](https://developers.openai.com/siwc/ui-ux-guidelines)

**验收**　覆盖已安装但未授权、授权成功、只同意身份登录、取消授权、重启续用、撤销或额度耗尽。CLI 缺失时显示安装指引；切换已保存的账号后刷新模型目录，能区分安装问题、账号授权问题和套餐限制。

#### 2026-11-29 · 第 2 步验收

| 场景 | 验证结果 |
| --- | --- |
| 现有 macOS dev 首次登录 | 本机检测到官方 Codex。通过 dev 的登录接口在系统浏览器完成 Pudding 的 ChatGPT 授权。Core 核验身份并保存了一份已开启套餐使用权限的注册。 |
| 账号模型目录 | 首次读取返回 502，未定位到具体上游原因。使用同一授权重试，官方 `GET /v1/models` 返回 200。dev 的桌面接口列出 10 个可见模型，10 个均返回思考强度选项。 |
| 重启续用、远程边界 | 用原数据目录重启现有 dev，账号仍已登录，再次列出 10 个模型，整个过程无需再次打开授权页。对同一账号入口模拟远程来源返回 403。 |
| 账号异常与切换 | 使用本地签名的 OAuth 测试服务验证取消、仅授权身份、重新同意套餐、切换同邮箱的不同注册、刷新轮换、撤销和套餐限额。切换时校验返回账号的身份；校验失败保留当前账号。真实账号未被登出，也未用于消耗到限额。 |
| 桌面入口 | 重启后在现有 dev 的选择器点开 Codex，界面显示 10 个模型、套餐归属及「管理用量」按钮。Electron 交互测试另验证了实际选中模型的行为。未登录时可从选择器开始授权，缺少 CLI 时显示安装入口。第 2 步验收时发送尚未开放，第 3 步已接通。 |

授权、模型目录和重启结果来自现有 dev。产品内的短问答及上下文续接结果见第 3 步。宿主 MCP 读文件见第 4 步，Windows 真机尚待验证。

### 3. 将 Codex 接入 Pudding 的会话生命周期

先迁移本地会话映射，再接入 Codex 适配器。`thread/start` 创建、`thread/resume` 恢复；`turn/start` 应用当轮的模型和强度，`turn/steer` 指向当前 `expectedTurnId`，`turn/interrupt` 用于停止。按 `turn/completed` 携带的最终状态区分完成、失败和取消。恢复时只补 Pudding 中该线程尚未收到的近期历史，交接文本只进提示词，保留用户原文。[Codex 会话协议](https://learn.chatgpt.com/docs/app-server)

每个 Codex 进程通过 `auth.command` 向 Core 获取本轮账号的访问凭证，缓存 30 秒。Core 在凭证剩余一分钟以内时续期。长工具调用结束后，下一次模型请求可在同一轮使用新凭证并带上已有工具结果。会话切换账号只影响之后新提交的消息，运行中和已排队的任务继续用提交时的账号。不同账号各自保存 Codex 线程，切换后由 Pudding 补入近期对话。已绑定的账号不可用时需要重新登录或手动更换，退出账号会停止该账号的运行轮次。[Codex 凭证命令配置](https://learn.chatgpt.com/docs/config-file/config-advanced#model-providers)

**验收**　同一对话依次切 agy → Codex → 普通 API → Codex → agy，分别验证原线程、增量历史和工具副作用次数。中途引导进入指定轮；排队即清空输入框，失败留在原消息上重试。刷新、重启和 token 轮换后历史只出现一次。

#### 2026-11-29 · 第 3 步现有 dev 实测

在原有 macOS dev 的同一条「Codex 第 3 步 · 发送、引导、停止与续接」会话中，使用 GPT-6-Luna 与 Antigravity 的 Gemini 3.8 Flash。每个标记只在首次交给对应模型时写出，回忆时的问题不含答案。

| 场景 | 实际结果 |
| --- | --- |
| Codex 发送 | 首条消息要求记住随机标记，收到原样回复，本轮完成。 |
| 运行中引导 | 让 Codex 写长清单，再从当前轮发更正并给第二个标记。引导返回原轮 ID，最终答复为第二个标记，用户更正在历史中只有一条。 |
| 从界面停止 | 确认屏幕已出现部分动物清单，再点输入框旁的停止按钮。已输出内容保留，轮次记为取消，已确认的原生轮次也更新到了本轮，下一条消息可以正常发送。 |
| Codex → agy → Codex | Gemini 3.8 说对前两个标记，并记住第三个。切回 Codex 后能说对全部三个，数据库中的 Codex 原生线程 ID 与首次发送时相同。 |
| 重启现有 dev | 用原数据目录重启，再让 agy 和 Codex 各自复述。两边各自恢复原线程，三个标记均正确。数据库中每个标记各只出现在一条用户消息里。 |

此步让两个 Agent 分别保存原生线程和已读到的 Pudding 轮次。Codex 每轮启动本地 App Server 并恢复自己的线程，补入离开期间的近期历史。中途引导和停止都使用 Codex 返回的本轮 ID。账号生命周期测试另外验证了退出只取消该注册正在运行的请求，旧账号排队的消息也不会用新账号执行。数据库迁移测试覆盖原 agy 会话和两个独立 Codex 注册在重启后分别恢复。

本次真机验收范围为这两个本地 Agent。普通 API Profile 的跨模型往返、真实在途凭证轮换及工具副作用次数尚未实测，工具与审批安排在第 4 步。

#### 2026-12-03 · 工具执行中续期

在现有 macOS dev 的「Codex 工具执行中续期验收」对话里，用本机 Codex CLI 连接模拟的授权和模型服务。原生命令运行 8 秒，旧凭证在第 5 秒到期。命令结束后，Core 自动续期一次，Codex 在同一个原生轮次用新凭证提交工具结果并完成回复。原生事件和桌面记录都只有一次命令执行，重启后仍能看到最终回复。

### 4. 接好宿主工具、原生工具和审批

复用连接级宿主凭证，将 `discover_tools`、`run_tool` 路由到当前 Turn。工具执行和审批以 Core 为准。Codex 原生工具按 `threadId/turnId/itemId` 关联开始、更新和结束；将命令和改文件的审批请求映射到现有审批栏。只有能确认来自本次宿主连接的包装调用，才合并显示或消除重复确认。账号 token 与 MCP 宿主凭证分别投递，验收时确认普通命令和工具日志拿不到账号 token。[外部 MCP 与宿主工具设计](external-agent-mcp-design.md) · [Codex 工具及审批协议](https://learn.chatgpt.com/docs/app-server)

**验收**　分别跑一次读文件、需审批的修改、失败命令和待审批时停止，核对实际文件、进程退出和工具卡片顺序。每项业务操作只显示一次，打开 `{}` 默认看到工具 JSON，可切换查看宿主的 MCP 调用记录。重连后旧宿主凭证失效。插件说明仅首次或变更时传全文，压缩后可按需查回。图片用盲测确认，PDF 等附件以该版本实际 RPC 输入为准，无法内联时沿用附件导出。[附件处理](attachments.md)

#### 2026-11-29 · 第 4 步现有 dev 实测

在原 macOS dev 的「Codex 工具与审批验收」会话中，使用 GPT-6-Luna、官方 CLI `0.171.0-alpha.13.2` 和独立的临时项目目录。审批与停止通过桌面使用的同一套 Core 接口触发。

| 场景 | 实际结果 |
| --- | --- |
| Pudding 文件工具 | Codex 通过 MCP 读对测试文件里的随机标记。写文件只产生一次 Pudding 审批，批准后内容正确。另一笔写入在待审批时停止，轮次记为取消，文件未创建，待审批列表已清空。 |
| 原生命令和文件补丁 | 通过 Pudding 和 Codex 原生工具分别执行 `/usr/bin/false`，均得到退出码 1。原生补丁只弹出一次审批，请求携带目标路径和实际 diff，批准后文件内容与补丁一致。 |
| 工具行 | 将七笔实测的调用记录送入正式会话组件的合并逻辑，每笔业务操作只占一行，MCP 调用保留插头详情。回归测试覆盖实时事件、历史回放和失败命令退出码。 |
| 图片和 PDF | 直接上传 PNG，Codex 未调用工具即读对七位随机字符。另换一张 PNG，只通过 `builtin_media_read` 的 MCP 回包看图，也读对七位字符。PDF 走 `builtin_attachment_export(scope=temp)`，用 SHA-256 确认导出内容与上传文件一致。 |
| 插件说明 | 加载 `skill-authoring` 后再发普通消息，从这条线程的实际输入确认只带插件 ID。下一轮显式调用 `pudding_tools()` 取回 5,277 个字符的说明全文。说明变更由宿主测试覆盖，本次没有触发模型自动压缩。 |
| 凭证与进程 | 原生测试命令检查两个凭证环境变量，均未出现在命令环境中。测试结束后，现有 dev 的 daemon 仍在运行，其进程树中没有残留 Codex 进程。 |

本次修复了原生失败命令摘要遗漏退出码，以及 PDF 无法内联时缺少导出指引。宿主回归测试覆盖连接关闭后拒绝工具调用，Codex 协议测试覆盖其他线程、过期轮次和取消后的审批请求。真实开发结果见第 5 步。

#### Codex 原生工具的会话审批

Core 在每轮开始时读取该会话的审批档位，通过 `thread/start` 或 `thread/resume` 设置原生工具的沙箱和审批策略。运行中切档后，Pudding 自带工具和 Codex 提交给 Pudding 的普通命令审批从下一次请求起使用新档位。完全访问下，Core 对这类请求只选择「允许一次」。Codex 进程自身的沙箱和审批策略从下一轮起更新，已启动的命令继续按原权限运行。强制人工确认、额外授权和 Computer Use 仍按各自规则处理。[Codex 审批与沙箱](https://developers.openai.com/codex/agent-approvals-security/)

| Pudding 档位 | Codex 沙箱 | Codex 审批 | 实际行为 |
| --- | --- | --- | --- |
| 请求批准（`ask`） | `read-only` | `untrusted` | 只读检查可以直接进行。原生文件修改和不受信任的命令请求批准。 |
| 替我审批（`auto`） | `workspace-write` | `on-request` | 可在工作区内编辑和运行命令，需要在沙箱外操作时请求批准。 |
| 完全访问（`full`） | `danger-full-access` | `never` | 原生补丁和命令免审批，命令在终端沙箱外运行。 |

2026-12-02 在现有 macOS dev 的同一个 GPT-6.2-Sol 会话实测。接入前，选 full 后原生补丁仍会弹审批。接入后，ask 下修改工作区文件弹了 1 次，拒绝后文件保留原内容。切到 auto 后，同一处工作区内修改直接成功。full 下，原生补丁成功修改了工作区外的专用样本文件，审批 0 次。还原样本再切回 auto，同一个补丁弹了 1 次，拒绝后文件保留原内容。

同一个 macOS 进程沙箱探针通过 Codex 原生命令在 auto、full、再回到 auto 时分别返回 `1 → 0 → 1`。通过 Pudding 自己的 `builtin_command_run` 以默认参数执行同一探针，full 返回 `0`（宿主执行），切回 auto 返回 `1`（沙箱执行）。六轮均续接原来的 Codex 线程，进入 full 和恢复 auto 后都能说出第一轮的随机口令。

在同一 dev 会话中又验证了运行中切档。原生补丁等待审批时切到 full，拒绝该补丁后，Pudding 的下一条命令已在沙箱外，Codex 原生命令仍在沙箱内。此前排队的下一轮启动后，两者都在沙箱外。反向在运行中通过桌面菜单切回 auto，Pudding 的下一条命令立即回到沙箱，Codex 原生命令在下一轮回到沙箱。两次切换都续接同一个 Codex 线程，后续回复均能说出首轮口令。[Codex 运行中引导](https://developers.openai.com/codex/app-server/#steer-an-active-turn)

### 5. 完成真实开发验收与开源发布准备

用现有 dev 修一个可复现的 Pudding 工具问题：确认修复前测试失败，让 Codex 通过 Pudding MCP 检索、修改、运行同一个测试，核对实际 diff 和通过结果。再覆盖写入审批被拒、运行中停止、会话内小组件，以及远程发送／重试被拒。用 agy 回归原有登录、续接、审批和工具展示。

正式发版前确认 Desktop 对应版本的源码和开源许可均已发布，核对 README、打包许可证和第三方声明。Desktop 和 Core 均采用 Apache-2.0。首期以用户安装的官方 CLI 为运行依赖，记录在 macOS、Windows 实际验证过的版本及发现路径。[Desktop 当前许可](../LICENSE) · [打包许可说明](../legal/README.md) · [Core 许可](https://github.com/teatak/pudding-core/blob/7502f73846a4f11ba8cad0aab9668143c8aff6c0/LICENSE)

**验收**　将真实任务、使用的模型和工具、两平台实测结果、尚未覆盖的行为写回本文，再按现有流程锁定 Core 版本和检查发布包。[Desktop 发布流程](releasing.md)

#### 2026-11-29 · 第 5 步真实开发验收

使用现有 macOS dev 的「修复单行 JSON 的文件搜索」会话和 GPT-6-Luna。为隔离进行中的开发改动，使用 Core 源码副本；已核对目标实现和测试与工作区逐字一致。Codex 通过 Pudding MCP 检索、读取、打补丁和运行 Go 测试。

| 验证 | 结果 |
| --- | --- |
| 工具复现 | 在 1,126,442 字节的单行 JSON 末尾放入唯一标记。直接指定文件调用 `builtin_file_search`，返回 `search_failed` 和 `bufio.Scanner: token too long`。 |
| 修前测试 | Codex 在现有 `internal/tool/file_test.go` 新增 `TestFileSearchLongLine`，用恰好 16 MiB、末尾没有换行的单行文件覆盖 `content`、`files` 两种模式。两个子测试都报行太长，退出码 1。首次试跑因源码副本缺少 `contracts` 包在编译期中断，补齐同版本依赖后取得上述断言失败。 |
| 修后测试 | Codex 通过 `builtin_file_patch` 修改 `internal/tool/file.go`，再通过 `builtin_command_run` 执行同一命令。两个子测试均通过，退出码 0。两次运行的完整测试文件 SHA-256 相同（前 12 位 `b92f6e457daa`）。 |
| 实际工作区 | 将通过测试的两文件补丁应用到 Core。逐字对照两个文件，在工作区重跑相关搜索测试，13 个顶层用例全部通过。 |
| 更新 dev 后复查 | 在原端口和数据目录重新启动 dev，同一 Codex 对话对原 JSON 再查一次。工具返回 1 个命中、第 1 行、搜索完整，长行摘要标为已截断。另用中文文本确认 200 字符完整显示，201 字符截至 200，汉字完整。 |

修前、修后都在项目根运行同一条命令，`-count=1` 禁用测试结果缓存。

```sh
go test -tags sqlite_fts5 ./internal/tool -run TestFileSearchLongLine -count=1 -v
```

根因是直接指定文件时，文件大小允许到 16 MiB，逐行扫描仍沿用 1 MiB 缓冲上限。修复让直接搜索使用对应上限，并给扫描器留一个字节识别文件末尾。目录扫描沿用原有限制；长行只复制要展示的前缀。

复查这次的 MCP 回包，Codex 前两次将原生 `*** Begin Patch` 格式放进了 `diff`。第三次改用结构化补丁时，引用的函数名在文件中没有精确匹配，改行号也无法定位。重新读取源码后补丁进入审批。审查时还退回了不符合既有摘要语义的草案，最终合入的是通过同一回归测试的版本。

本次验收覆盖真实修复、写入审批退回和重新提交。其余第 5 步场景及双平台发布检查仍按上方计划跟踪。

#### 2026-11-29 · Codex 补丁工具复测

现有 macOS dev 使用 GPT-6-Luna 和隔离的 Core 源码副本。每次调整工具说明后均使用新会话。任务描述指定测试行为和 Pudding MCP 工具，补丁格式与定位方式由 Codex 自选。按实际 `pudding_call` 统计补丁提交，审批与内部工具记录属于同一次提交。

- 首轮重新添加 `TestFileSearchLongLine` 时，Codex 用真实函数名作锚点，第一笔补丁就写入了正确位置。随后修订测试断言时漏掉行首 Tab，出现一次定位失败。另外退回了一笔要求截断片段包含行尾标记的业务断言。
- 第二轮修改带缩进的断言并补上 `files` 模式测试时，Codex 把换行放进了 `new_lines` 的单个元素，工具拒绝了这一笔。最终的工具目录、文件片段说明及错误提示统一推荐 `old_text` / `new_text` 多行字符串。示例保留原始 Tab，用唯一原文定位；已有 Git unified diff 仍可直接提交。
- 最终版本用同一份起始文件新开「补丁复测 · 多行修改」。首笔补丁通过 `old_text` / `new_text` 修改缩进代码并插入多行，省略文件头和行号，一次应用成功。首次跑测试退出 1，因为 Codex 仍保留了要求行首片段包含行尾标记的断言。下一轮删除该断言时漏了行首 Tab，补丁被拒；重新读片段、补回 Tab 后写入成功，测试退出 0。将同一测试指向修复前的搜索实现，复现 `bufio.Scanner: token too long`，退出 1。

最终版本两轮共提交 3 次补丁，成功写入 2 次，因缩进重试 1 次，文件头和行号错误均为 0。首次读取文件片段时还把参数 `start` / `end` 写成了 `start_line` / `end_line`，这笔读取重试单独计算。

#### 2026-11-29 · 漏写行首 Tab 的复测

结构化补丁做单行替换时，如果新旧文本漏掉相同的前导 Tab，工具可以从源文件保留这段缩进。它先在目标文件中核对整行正文是否唯一，比较时计入顶格、空格和 Tab 缩进的同文行。存在歧义就拒绝写入，并提示提供相邻源码。显式指定位置时只在该行补 Tab。多行补丁和 unified diff 继续精确匹配。

现有 macOS dev 使用 GPT-6-Luna，在两个独立的 Codex 会话中通过 Pudding MCP 操作隔离源码。次数按外层 `pudding_call` 的补丁请求统计。

| 场景 | 结果 |
| --- | --- |
| 普通改代码任务 | 上传、下载函数里都有带两级 Tab 的 `return 7`。只要求调整上传策略，Codex 自行带上函数名作上下文。1 次提交即成功，只把上传改为 9；下载与两种未限流分支均通过测试。 |
| 回放上次失败的补丁 | 将路径指向隔离副本，逐字复用上次失败的 `old_text` 和 `new_text`，两者均未带 Tab。1 次提交即成功，原 Tab 保留，整个文件与预期逐字节相同。16 MiB 单行搜索回归测试退出 0。 |

旧版的定向测试还复现了误改：同一正文既顶格又带 Tab 时，漏写缩进可能改到顶格行。修复后该用例会拒绝整笔写入并保留原文件；补上唯一的相邻代码后能准确修改目标。
