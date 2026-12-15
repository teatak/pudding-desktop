# 让外部 Agent 使用指定 Pudding 会话的工具

桌面端随包提供原生命令 `puddingd mcp`。会话菜单「连接 Agent」提供客户端配置、十分钟有效的一次性会话邀请及逐个断开连接的操作。完成客户端配置即可接入普通 Widget。

会话工具通过 `pudding_session_tools` 查目录及参数，通过 `pudding_session_call` 执行。同一用户任务显式开始和结束一个 Core Turn。短暂重连可用 `pudding_session_status` 找回自己正在进行的轮次。空闲十分钟会自动中止，执行工具和等待该工具审批的时间不计入空闲。

开发环境已用独立 Electron 和原生命令验证待办小组件免绑定增删改查及隐藏后收回访问、邀请单次兑换、绑定隔离、项目规则、文件读取、会话浏览器、Skill 正文更新、Page 编辑与读回、WAV 音频块，以及在原对话中记录工具调用。以下保留产品设计、旧 Debug 的盘点和跨客户端验收范围。Gemini App、Codex 对最终安装包的验收单独进行。

## 用户怎么用

以「发布前检查」这段对话为例。用户已经在它的工作区打开了测试网页，也已经给它添加了代码目录。

桌面端在「新对话」中央提供「连接外部 Agent」，有无模型都可使用。首次打开向导时显示 MCP 配置指引。已检测到 MCP 连接或已有绑定时，可直接复制邀请。只看配置就关闭，仍停留在新对话草稿。点击「复制邀请」时才创建会话，同一向导内重试邀请复用该会话。关闭向导后进入已创建的会话，新对话草稿保留。

1. 首次邀请在连接向导中复制。已有会话可以从标题旁的「…」再次打开连接面板。面板显示目标会话名和权限说明。连接列表和会话卡片都优先显示客户端的 `title`，缺少时依次采用本机 App 名和客户端的 `name`。两处使用同样的名称格式。macOS 能识别启动 App 时显示系统图标，其余情况显示通用 MCP 图标。
2. Pudding 提供一句能直接复制到目标 App 聊天里的邀请，例如「连接 Pudding 的『发布前检查』，使用邀请码 ‹一次性邀请码›」。Agent 通过已配置的 MCP 兑换邀请，取得本次绑定标识、会话名和可用工具摘要。邀请码短时有效，兑换后失效。
3. 用户在 Gemini 里说「看一下刚打开的测试页面，再读 README 里的发布步骤」。Gemini 可以观察**原会话已经打开的标签页**，读取**原会话已允许的目录**。用户切到另一段 Pudding 对话，Gemini 仍在「发布前检查」里工作。
4. 原对话菜单的连接面板列出已接入的 Agent。用户可以查看会话里的操作、单独断开某个 Agent，也可以在同一会话选择模型并通过普通输入框发送消息。若 Agent 调用会话已有的历史查询工具，按该工具原有规则返回结果。

## 小组件什么时候需要会话

**建议保留小组件直连，同时允许它作为会话里的一步。** 用户只配置一个 Pudding MCP。如果所有操作都要求绑定，查看一个看板也要先选对话，独立棋手的座位和私有通知仍需单独管理。按用户要操作的对象选择入口，可以省掉这一步。

| 用户想做什么 | Agent 如何调用 | 操作归属 |
| --- | --- | --- |
| 查看或操作已打开的普通小组件 | 直接用现有 `widget_targets` 找到可见目标，再观察或调用其接口。沿用小组件自己的页面和操作权限。 | 独立访问，无需邀请、加入玩家池或创建 Pudding 对话 Turn。 |
| 作为玩家参加棋局 | `widget_join` 取得玩家身份，用户分配座位后，携带该身份参与活动。 | 座位、私有通知和退出归属该玩家，无需绑定对话。 |
| 按「发布检查」会话的要求读文件、更新会话里的看板 | 在该会话的 Turn 中通过会话工具调用入口执行文件和 Widget 操作。 | 使用该会话能访问的目标，两步归入同一个 Turn。 |

**同名工具按调用入口区分。** 保留现有顶层 `widget_*` 工具名和参数；直接调用 `widget_observe` 始终按现有小组件身份执行。需要归入会话时，从携带绑定和 `turnID` 的会话入口调用同一个 `widget_observe`。即使 Gemini 同时绑定了会话、也有棋局座位，接入器也按本次明确指定的身份路由。会话权限不足或玩家凭证失效时，原路返回原因，不自动切换身份重试。[小组件交互与授权](../web/src/mcp/widgetInteractionTools.ts) · [外部参与者路由](../electron/widget-mcp-client.cjs)

迁移期保留旧小组件客户端的配置和调用方式。改用安装包的原生命令后，普通访问仍可直接使用，玩家仍按已有身份及凭证恢复规则处理。独立玩家退出、断开会话绑定各自生效。

## 为什么绑定要比 MCP 连接多一层

每个 Pudding 会话绑定一个外部聊天。同一个 App 里的两个聊天可以分别绑定到 Pudding 会话 A 和 B，共用一份 MCP 配置。Core 按绑定标识将调用送到对应会话，接入器在本机保存凭证。外部聊天使用连接时返回的 `bindingID` 重连。

在「管理 Agent」中选择「更换 Agent」，将邀请发给要接手的聊天。新聊天成功兑换邀请时，Core 在同一笔事务里启用新绑定、撤销本会话的旧绑定。重新生成邀请会让上一张待用邀请失效。邀请过期时，原聊天仍可使用。已有任务正在执行时，等它结束，或在 Pudding 中停止后再更换。旧版本留下多个绑定的会话也按这套流程交接，由用户选定保留哪个聊天。

MCP 的传输会话从客户端初始化开始，标准工具调用包含工具名和参数。协议本身没有提供可以依赖的外部聊天 ID。在共享接入器中，绑定标识用于准确路由，Core 凭本次连接持有的受限凭证确认授权。[MCP 会话管理](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#session-management) · [MCP 工具调用](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#calling-tools)

原生命令从 `<home>/mcp` 读取本机接入配置。Desktop 将会话绑定凭证保存在 `<home>/data/mcp-session-bindings`，升级时自动迁移旧绑定。外部聊天保留自己的 `bindingID` 即可重连。

## 工具怎样跟着会话走

- **工具和权限实时继承会话。** Core 按目标会话当前的模式、已加载插件和运行环境列出工具。每个工具沿用原有参数和访问规则。例如，项目文件沿用会话的目录授权，浏览器沿用已打开的标签页，插件沿用会话选定的连接。用户在会话里切换模式、加载插件或调整目录后，下一次调用自然按新状态执行。
- **发现方式只影响 Agent 如何找到工具。** 共享 MCP 可以给读文件、观察网页等常用操作提供直接入口，也支持按绑定搜索和调用其他会话工具。两种入口都由 Core 在执行时检查会话当前状态，即使客户端缓存了旧清单也一样。
- **审批沿用原有范围。** 已经对整个会话生效的授权可由外部 Agent 使用。按原规则需要审批的操作，仍在目标会话显示发起方和操作对象。「仅本轮」的目录或模式授权在当前 Turn 内生效。针对单次写入或命令的批准，仍按原操作的规则执行。

## 怎样定义一个 Turn

**一个 Turn 是外部 Agent 为答复当前这次用户请求，在一个已绑定的 Pudding 会话里所做的一轮工作。** 例如「查 README、修正发布文档，再读回来核对」，可以包含文件读取、Page 开始编辑、提交和复查。每次操作有自己的调用 ID，全部归入同一个 Turn。用户下一句「再把英文版也改了」开启下一轮；在界面回答本轮的问题或批准本轮操作，仍属于原轮。只在外部聊天回答、浏览工具目录、兑换邀请或独立参与 Widget 时，都无需创建会话 Turn。

**由发起方告诉 Pudding 何时开始和结束。** 在现有通用 MCP 工具调用中，Core 能看到每次工具请求，无法据此可靠还原外部聊天的用户消息边界。建议提供两个简单动作，其余业务工具共用同一套调用方式。[MCP 工具调用](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#calling-tools)

1. **开始。** 准备执行第一个会话工具时，Agent 用绑定标识和一句任务描述调用 `pudding_turn_begin`。Core 验证绑定，创建一个正常的 Core Turn，返回 `turnID`。任务描述标记为外部 Agent 提供的摘要。同一会话已有运行中的轮次时返回忙，不合并不同发起方的工作。
2. **执行。** 文件、浏览器、Page 等会话工具携带同一个 `turnID`；Core 校验它属于当前绑定且仍有效，每次重新校验工具权限，分别保存调用和结果。一次工具报错后，Agent 可以在本轮修正和复查。返回值可回显轮次标识。具备用户消息生命周期的宿主可以代办开始和结束；只有 MCP 工具能力的 Agent 也能显式调用这两个动作。
3. **结束。** Agent 完成当前请求、确认无法继续，或准备交还控制等下一条用户指令时，调用 `pudding_turn_end` 并报告结果。Pudding 此时收尾文件变更、释放本轮授权并让出会话。用户也可从 Pudding 停止。已结束的标识拒绝后续业务调用。

短暂断线后，同一绑定可查询并续用仍活跃的 Turn；已经关闭的轮次返回最终状态。若 Agent 漏报结束，在没有工具执行或有效审批等待时，由空闲超时按中断收尾，界面保留已经执行的步骤。超时只用于回收遗留轮次。撤销绑定时立即取消它持有的活跃轮次。首版沿用 Core 每个会话同时一个运行中 Turn 的约束。[轮次收尾](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/engine/engine.go) · [会话轮次约束](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/store/schema.sql)

## 操作在原对话里长什么样

每个外部 Turn 的开头用一张卡片显示 Agent 图标、名称和任务，例如 **「Gemini · 核对发布说明」**。工具调用和最终答复直接显示在卡片下方。用户可以分别展开工具详情、查看文件差异，并对支持撤销的修改执行撤销。下一条用户请求另起一个 Turn。

Core 为工具轮次记录明确的外部来源，历史和实时事件使用同一份来源信息。界面据此渲染活动，用户无需再看到一排 `MCP tool: builtin_…` 气泡。分组只改变展示，每次调用仍有独立结果。原对话的输入框、模型选择和普通消息继续服务于用户与 Pudding 的交流。

绑定后，空闲输入框显示 Agent 名称和「在 Pudding 中输入」。点击后可以连续输入，5 分钟未操作输入框会恢复蒙版。外部 Agent 执行时显示执行状态，可以审批或停止任务。空闲蒙版和外部执行期间，工具栏中的审批模式与后台进程控件保持可操作，其余仅限本地输入的控件置灰并禁用。任务结束后恢复蒙版，草稿和输入框高度均保留。

## 旧 Debug 工具盘点（实施前基线）

核对版本为 Desktop 锁定的 Core `f1d397c3`。下表中的实测使用临时数据目录、本地 MCP 客户端和测试文件。桌面浏览器另用独立 Electron 实例打开本机网页。工具数会随模式、已加载插件、会话身份和运行环境变化。

| 实测环境 | 默认列出的工具数 | 会话业务工具数 |
| --- | ---: | ---: |
| 普通主会话，Chat，无桌面、未加载插件 | 5 | 11 |
| 同一会话，切换到 Work | 5 | 11 |
| 同一会话，切换到 Code | 16 | 36 |
| 自动加载适用插件的 MCP Debug，Code，无桌面 | 17 | 79 |

默认列出的数量含绑定、搜索和代调三个 MCP 入口。业务工具数是完整目录扣除这三个入口后的结果。即使首页只列出 17 个，Agent 也可以搜索浏览器工具、取得参数格式再调用。绑定普通会话时应保留它实际加载的插件。当前 Debug 在全新且未配置模型的环境中，连首次列举工具也会失败，原因是创建默认调试会话需要模型配置。[Debug 目录](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/api/mcp_debug.go) · [会话工具执行](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/engine/direct_tools.go)

| 工具 | 今天通过会话 MCP 能做到什么 |
| --- | --- |
| 会话基础工具 | 时间、天气、历史搜索与消息读取、模式或目录授权申请、加载及卸载插件均有执行入口。全局 Skill 和媒体的返回差异见下文。主会话另有定时任务。联网服务、授权和数据可用性沿用原条件。 |
| Code 工具 | 文件的列举、属性、读取、切片、搜索、写入、补丁、删除、移动和复制；临时工作区及附件导出；Git 状态、差异、日志、暂存、取消暂存和提交；代码符号、定义、引用、诊断和重命名；命令执行和进程交互。项目文件读回已实测。代码分析依赖对应语言服务，命令沿用会话的沙箱、目录和审批。 |
| Studio 与联网插件 | 加载相应插件后可以列举和打开 Studio 内容，创建、读取和改名 Page，创建、读写 Sheet，或搜索和抓取网页。**实测 Sheet 修改可以读回。Page 可建空页并读取，正文编辑当前走不通。** |
| 浏览器、采集和电脑操作 | 浏览器的 18 个工具含观察、导航、表单、上传、下载和截图。在 Electron 中实测打开网页并读回正文；单独运行 Core 时也能搜到浏览器工具，打开网页返回 `browser_unavailable`。相机、屏幕截图和 Computer Use 还取决于采集端、系统权限及原生助手，本次未逐项操作设备。 |
| Widget | Desktop 为会话注册 Widget 交互插件和 Code 模式的创作插件。前者可观察和操作控件，后者可打开草稿、提交、检查和启用版本。当前聊天实际接入的独立 Widget MCP 列出 10 个工具，包括发现、观察、点击、输入、滚动、调用、等待、加入、设置身份、断开。会话工具和以外部参与者身份加入 Widget 是两个不同入口。 |
| 其他插件及特殊会话 | 已安装且加载的插件可按定义提供 REST、GraphQL 或上游 MCP 工具，依赖端点和会话所选账号。Code 另有 Skill 校验及插件保存。主会话在 Work 或 Code 加载子会话插件后可派发、跟进、等待和管理子任务。个人助手专属的称呼、记忆、项目及任务工具只在该助手会话出现。以上按注册和分发源码核对，未操作真实第三方账号。 |

会话绑定决定**从哪里执行**。有些工具本来就有共享范围。例如 Studio 内容库列举的是活跃内容，历史工具省略目标时查当前对话，现有参数也允许指定历史目标。正式入口应准确说明所继承的范围，避免承诺所有数据都只来自当前对话。这与是否逐项勾选工具无关。[核心工具](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/tool/core_tools.go) · [插件工具](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/tool/plugin_tools.go) · [历史工具](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/tool/history.go) · [Studio 内容库](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/engine/studio.go) · [Desktop 工具注册](../web/src/mcp/widgetTools.ts)

### 原调试入口的限制

- **Page 正文编辑。** 实测在同一会话连续调用 `page_edit(begin)` 和 `page_edit(commit)`，前者成功，后者返回编辑所有者或租约不匹配，重新读取仍为空。当前 Debug 每次 MCP 调用都会结束自己的轮次，Page 会核对开始编辑时的轮次。正式入口让读取、开始编辑、提交和复查沿用同一个任务 Turn，并保留 Page 原有的编辑时限、冲突检测和取消能力。[Page 编辑租约](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/store/sqlitestore/page_edit_operations.go)
- **媒体回传。** 同一会话、同一个 `builtin_media_read`，实测 PNG 返回文本和图片，WAV 成功返回的只有文本元信息。内置附件转换目前只补图片。若要支持外部 Agent 听音频，需要返回标准音频内容块，再用目标 App 验证能否消费。附件导出到本机与外部 App 收到文件内容是两项能力。[结果转换](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/api/mcp_debug_result.go)
- **Pudding 界面与异步结果。** 输入建议、话题标记作用于 Pudding 对话。提问工具需要在线界面，当前调用返回问题 ID 和状态，用户回答走 Pudding 会话消息。子任务完成、定时任务和迟到的回答也没有通用机制唤醒外部聊天。Agent 需要这些结果时，应提供按绑定查询的方式。界面显示、用户回答、外部 Agent 收到回答应分别验收。[提问和回答](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/engine/user_input.go)
- **仅本轮授权。** 当前 Debug 中先申请「仅本轮」目录权限，再发起第二次 MCP 调用，第二次已进入新轮次。正式入口中的授权申请和后续读取可以归入同一 Turn。下一轮重新按会话已有授权判断。

## 热加载的说明如何交给外部 Agent

**旧 Debug 的行为。** 实测 `builtin_skill_read` 成功返回 ID、路径和引用；`builtin_plugin_load` 甚至返回 `instructionsLoaded: true`，两个结果都没有说明正文。Pudding 自己在每次请求模型前会解析有效引用，从当前来源重新读取正文。MCP 直接执行工具，跳过了这个步骤。Debug 初始化只声明 tools，实测 `prompts/list` 和 `resources/list` 都返回“方法不存在”。[Skill 引用解析](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/contextbuilder/skill_references.go) · [插件 Skill 来源](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/plugin/service.go)

| Core 的说明来源 | 建议如何提供 |
| --- | --- |
| 模式、工具目录、可加载插件、全局 Skill 目录 | 兑换邀请时返回会话名、模式和可用工具名。用 `pudding_session_tools` 的 `query` 查匹配的参数定义和插件说明，省略 `query` 可查看完整目录。 |
| 全局 Skill、插件的默认或所选 Skill | 显式调用 `builtin_skill_read` 每次都返回该 Skill 的当前正文。同一连接内按绑定记住已发版本，后续工具调用只附带有变化的说明。上下文压缩后，用 `pudding_session_tools(refresh: true)` 重取当前说明和项目规则。带 `query` 时只重取匹配工具的说明。 |
| 工作目录和项目规则 | Code 会话在首次开始 Turn 或读取完整目录时提供已授权根目录及其项目规则。权限或规则变化时提供最新内容。临时目录授权只在有效轮次内使用。 |
| 全局用户偏好及模型内部上下文 | `pudding.md` 是用户给 Pudding 的全局偏好，建议首版只自动交付会话工具所需的规则。Pudding 的身份、个人记忆、历史摘要、内部系统指令和模型专用提醒留在原推理流程。确实需要历史时沿用会话已有查询工具。 |

**更新时机。** 对每份说明返回来源、引用和内容版本。已有会话优先采用最近有效的 Skill 选择；只有加载记录且没有选择记录时，取插件声明的默认项。Agent 首次发现工具时能读到用法，直接使用缓存工具名时也应在首次回包补上。之后只在说明变更时随相关回包附新正文，也允许随时主动重读。卸载、禁用、降模式或宿主离线时立即按现状处理。旧聊天消息中的文本无法收回，实际执行权限每次仍由 Core 检查。只读刷新不会重载插件、切换账号或启动 Pudding 模型。[Core 提示词组装](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/prompt/assemble.go) · [项目规则](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/contextbuilder/project_instructions.go)

首版以普通工具回包交付必读说明。标准 MCP Resources 可以为支持它的客户端提供同一份正文；Prompts 适合用户主动选择的任务模板。宿主决定是否把它们放入模型上下文，因此只实现 `prompts/get` 或 `resources/read`，无法保证只使用工具的 Agent 收到说明。[MCP Tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) · [MCP Resources](https://modelcontextprotocol.io/specification/2025-06-18/server/resources) · [MCP Prompts](https://modelcontextprotocol.io/specification/2025-06-18/server/prompts)

Desktop 提供的说明还有一个条件。今天 Debug 没指定运行环境时会选择最近连接的 Desktop。正式绑定应让工具发现、读取 Widget Skill 和实际执行都使用提供该会话工具的同一个运行环境。它离线时说明原因，纯 Core 工具仍可用。[运行环境选择](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/api/mcp_debug.go) · [运行时 Skill 读取](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/tool/browser_mcp.go)

## 改动落在哪里

| 位置 | 已有基础 | 正式化改动 |
| --- | --- | --- |
| Core | Debug 已经能绑定已有会话，Engine 按会话列工具、执行并保存结果 | 用可撤销的绑定定位会话并标记来源。把创建 Turn、执行工具、结束 Turn 拆开，跨请求保存活动轮次；轮次的生命周期独立于单次 HTTP 请求。复用现有工具执行、审批、文件变更和收尾逻辑。 |
| 安装包与接入器 | Desktop 已分发 Go daemon，也有本地 Widget MCP 接入与多参与者路由 | 增加原生 MCP 启动子命令，提供可复制的可执行路径和参数。会话调用携带绑定凭证及轮次，独立 Widget 调用沿用其身份。 |
| Desktop 界面 | 会话标题和侧栏共用菜单，已有审批、工具卡片和文件差异 | 会话菜单提供「连接外部 Agent」入口和绑定管理，会话内展示带来源的活动。 |

当前 Debug 在 daemon 内只有一份会话绑定。指定已有会话后，`Engine.CallTool` 为单次调用新建并结束轮次，以 `MCP tool: <工具名>` 写入一条用户消息。正式入口的多次调用需共同写入同一个 Core Turn，历史记录和界面按同一轮次标识呈现。[Debug 入口](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/api/mcp_debug.go) · [工具执行与记录](https://github.com/teatak/pudding-core/blob/f1d397c3f869b771d17b0ec5df256ce9c0dadb5a/internal/engine/direct_tools.go) · [会话菜单](../web/src/components/SessionMenuActions.tsx)

## 跨客户端验收清单

1. 先用 Gemini App 绑定会话并读文件，再邀请 Codex 接手并观察已打开的网页。核对交接前后各自的署名和旧凭证失效。全程无需创建 MCP Debug 对话。
2. 在同一外部 App 的两个聊天里分别绑定到 A、B 两个 Pudding 会话，交替操作。切换前台窗口、断线重连后，文件、标签页和记录仍归属指定会话。
3. 用同一份绑定核对继承效果。会话新增授权目录后，Agent 可以读取其中的样本文件。加载插件后，Agent 可以发现相应工具，卸载后再次调用应按会话规则失败。撤销 Gemini 的绑定后，绑定到另一会话的 Codex 仍能使用该会话的工具。
4. 实际走一遍需审批的操作、会话忙、工具失败、归档会话。两端给出相符的状态，原对话能看到具体原因。旧 Debug 记录和 Widget MCP 继续按原方式打开。
5. 在普通会话预先加载插件并选择一个非默认 Skill。仅使用 MCP tools 的客户端绑定后能找到它，读到所选正文。修改磁盘 Skill 后再次读取能看到新内容，卸载或降模式后得到真实状态；再用 Desktop 注册的 Widget Skill 验证同一路径。
6. Page 从空页写入正文后重新读回，用户取消编辑后无法再提交。Sheet 的单次修改仍能读回。分别用 PNG、WAV、运行中的桌面和离线桌面核对客户端实际收到的内容与错误；只对已通过的目标 App 和媒体类型标记支持。
7. 用同一条请求连续读、改、查，核对数据库、两端显示及本轮目录授权始终对应同一个 Turn；再提出新请求，核对出现第二个 Turn 且前一轮授权失效。其他绑定无法向该轮追加调用。断线恢复、主动停止和 Agent 遗漏结束时，核对轮次归属和会话释放。用安装包提供的原生命令在无外置 Node.js、Python 的环境下验证会话与 Widget 两条路径。
8. 同一 MCP 配置先直接操作一个普通小组件，再绑定对话并以独立玩家身份加入棋局。核对直接观察的授权范围、会话内看板操作的 Turn 和棋局私有通知各自归属正确。会话入口访问不可见目标时返回失败。断开会话后，直接访问和原玩家仍可用；玩家退出后，普通访问仍可用。
