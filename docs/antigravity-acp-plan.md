# 在 Pudding 对话里使用 Antigravity

**第 1 步核心链路与第 2–5 步主要流程已在现有 dev 验证；2026-11-25 补齐零 API 配置、附件与 PDF 降级、旧 MCP 绑定和真实远程网关限制验收。** 首个真实 bug 修复、构建与待审批时停止、Profile 交接与排队、小组件操作均已验证；真正未登录等剩余边界见各步记录。首期通过本机官方 `agy acp`，让用户在 Pudding 中直接选择 Antigravity 的模型并完成开发工作。本文按五步组织实施，每步完成后记录版本、验证结果和剩余问题。

## 目标与首期范围

把 Pudding 自身的开发逐步放到 Pudding 中完成。用户驱动 Antigravity，通过 Pudding 的文件、命令、浏览器和小组件工具处理真实任务，发现工具说明、参数、结果反馈、审批和错误恢复中的问题。修复后继续用于下一次开发，也让外部 MCP 客户端受益。

首个交付目标是**在现有 macOS dev 中，通过 Pudding MCP 修完一个真实 bug**，包括定位代码、修改、运行测试、查看结果和继续调整。验收同时记录任务是否完成、哪些步骤实际使用了 Pudding 工具，以及需要人工补充提示的环节。

Pudding 通过本机官方 `agy acp` 运行 Antigravity，由 CLI 管理用户登录。Google 允许第三方界面通过 ACP 使用原版运行时，也允许其他 Agent 把它作为工具或子 Agent 调用。[Google Antigravity 条款第 6 节](https://antigravity.google/terms) · [官方 FAQ](https://antigravity.google/docs/faq)

普通会话、小布和子会话都可直接选择 agy。定时任务到点后使用关联会话当时选择的模型，新建定时任务时也可以为新会话选择 agy。小布使用 agy 时，新建的工作会话继承该模型，也可以派给已有的 agy 会话或向它追单。向用户已有的会话派工仍要经过原有的派工审批。自动创建的 subsession 默认继承父轮次的 agy 模型，也可以显式选择其他可用模型。工作结果会自动通知父会话。

**2026-12-01 · macOS dev 实测。** 新建定时任务的模型菜单可选「Antigravity · Gemini 4 Neon」。定时器到点触发 Gemini 4 Neon，父会话派发时只给了标题和任务内容。子会话自动继承 Gemini 4 Neon，算出 `17 × 23 = 391` 并回传。

小布第一次派工时提出先查源码，经一次引导后，用 Orchestrator (Neon) 新建 agy 工作会话，收到 `19 × 29 = 551`。另一条定时任务到点后，小布自动向同一工作会话追单并收到 `23 × 29 = 667`。两条定时记录的触发来源均为 `scheduled`。

同日复查发现，前端的消息类型漏了小布的派工回执 `assistant_task_result`，导致包含回执的整页历史加载失败。补齐后，在现有 dev 重新打开原小布会话，最近 20 轮（含两条回执）加载成功，界面显示了原来的 `667` 回复。

另在独立的 dev 会话里让 Gemini 4 Neon 立即运行一个已暂停的定时任务。工具返回已入队，当前轮次结束后，任务运行一次并回复 `23 × 31 = 713`，计划仍为暂停。Core 回归测试也确认，小布按派工轮次的模型新建工作会话，派工后从 API 切到 agy 也能收到工作结果。

Codex 的授权方式、协议适配和可复用部分见 [Codex 接入计划](codex-app-server-plan.md)。

## 五步实施总览

按一名熟悉项目的开发者集中推进估算，首版共 **6–10 个工作日**。第一步实测后更新估算。达到日常自用稳定程度预计累计 **10–15 个工作日**，包含真实使用中发现的问题修复。工期按现有 macOS dev 和单一 Antigravity 接入计算，其他平台发布另行评估。

| 步骤 | 交付结果 | 预计工作日 | 状态 |
| --- | --- | --- | --- |
| 1. 验证官方 CLI | 确认模型选择、会话恢复、MCP、审批和取消的真实行为 | 0.5–1 | 核心验证完成，边界待补 |
| 2. 接通 Core 对话 | 在 Pudding 发消息、流式回复、停止、重启续接 | 1.5–2.5 | 已实现并实测 |
| 3. 接通 Pudding 工具 | 文件与命令工具跨轮可用，审批和工具记录正确 | 1–2 | 已实现并实测，包装记录采用分层展示 |
| 4. 接入双栏选择器 | 左 Profile、右模型，支持零 API 配置用户开始对话 | 1–1.5 | 已实现并实测，零 API 配置、切换与排队、主要附件交互通过 |
| 5. 用真实开发验收 | 在现有 dev 修完一个真实 bug，并复测发现的工具问题 | 2–3 | 首个 bug、停止与续接及主要综合边界已验收，未测范围见记录 |

第 2 步依赖第 1 步确认的协议，第 3 步复用第 2 步的 Turn，第 4 步接入已就绪的目录和配置接口，第 5 步验收完整用户流程。每步在本节对应清单中勾选已验证项，并补充实际证据位置。

### 第 1 步 · 验证官方 CLI

在现有 dev 的本机环境定位官方 `agy`，以 Pudding 客户端身份运行可重复的最小协议验证。记录 CLI 路径、版本、初始化能力和脱敏回包，明确后续实现采用的字段及行为。

- [x] 能启动 `agy acp`，记录实际安装路径、失效路径和启动失败；已有登录可直接复用，登录沿用官方流程。
- [ ] 补测真正未登录时的协议错误和首次登录流程；本机隔离数据目录仍复用系统钥匙串登录，未退出用户账号来制造该状态。
- [x] 读取真实模型与思考档位，在指定 ACP 会话中切换并读回。模型目录由 `session/new` 返回，探测会话可用 `session/close` 释放。
- [x] 通过 `mcpServers` 挂载 stdio MCP，完成工具调用，核对 ACP 通知、MCP 请求与审批的先后顺序及可关联字段。
- [x] 在绑定项目目录的测试会话中，通过用户请求明确优先使用 Pudding MCP 读文件和运行命令，连续两轮记录实际工具来源。两轮的文件和命令操作全部走 Pudding，未用原生文件／命令工具；这验证了明确指令下的可行性，不代表已禁用原生工具或证明长期任务的选择稳定性。
- [x] 验证 `session/resume`、`session/load` 的恢复行为、历史回放和新 MCP 参数的挂载。图片和嵌入文本实测成功；音频能力声明为不支持，未发送音频。
- [x] 发起任务后取消，确认 `session/prompt` 的终态以及 Pudding 命令子进程的收尾；另验证原生工具待决审批取消。区分取消当前任务与关闭整个会话。

完成条件是选定可用的生命周期和权限映射方式，将能力差异写回本文。模型列表、配置选项、审批关联方式以实测为准。[Antigravity ACP 文档](https://antigravity.google/docs/ide/extensions/acp/)

#### 2026-11-24 实测记录

使用正在运行的 dev（`127.0.0.1:9679`、`~/.pudding-dev`），新建「ACP Step 1 Probe」项目和「ACP 第一步 · MCP 验证」会话。项目仅包含本地测试夹具，没有另开或重启 Pudding。ACP 客户端身份为 `pudding-dev-acp-probe`，协议版本为 `1`，未冒用其他编辑器身份，也未开启跳过权限选项。

**CLI 发现规则：两个都可用时优先独立安装版，App 附带版作为备用。** 候选包含独立安装路径、PATH 中的 `agy` 和 `~/.gemini/bin/agy`；按真实路径去重，并实际验证 `agy acp` 握手，不能只看文件名或文件存在。候选失效时继续探测其他候选，全部不可用才提示安装。第 2 步已实现该规则，握手对每个候选设置独立超时。

| 本机入口 | 版本 | 实测结果 |
| --- | --- | --- |
| `~/.local/bin/agy acp`（独立安装） | `1.5.16` | 握手、建会话、模型配置和下述完整 MCP 探针通过；默认优先使用 |
| `~/.gemini/bin/agy acp`（App 附带） | `1.5.15` | 握手、建会话、模型与档位设置、真实回复 `PUDDING_BUNDLED_ACP_OK`、关闭会话通过；本次未在此版本重复完整 MCP／取消矩阵 |
| `~/.antigravity/antigravity/bin/agy`（旧链接） | 不可读 | 链接目标已失效，启动返回 `ENOENT`，不能计为可用 |

独立安装版的详细结果：

| 验证方向 | 观察到的实际结果 | 后续实现采用的行为 |
| --- | --- | --- |
| 启动与登录 | 已有登录直接可用。受限执行沙箱首次建会话返回 `-32603`，原因为本地 TCP 监听被拒；在允许本地服务的环境重跑成功 | 安装检测、登录状态和启动错误分别处理，不能把启动失败都显示为未安装 |
| 模型目录 | `initialize` 不带模型目录；`session/new` 返回 `configOptions`。本账号本次有 11 个模型选项，兼容字段 `models.availableModels` 展开为 27 项 | 展示目录优先读 `configOptions`，不硬编码账号可用模型；此次真实推理仅验证 Gemini 3.8 Flash |
| 模型／档位 | 配置 ID 为 `model`、`thought_level`、`mode`。成功将 Gemini 4 Neon / high 切成 Gemini 3.8 Flash / low；Flash 的档位列表不含 xhigh，提交 xhigh 返回 `-32602` 并明确说明不支持 | 先设模型，再按返回的新选项设档位；权限模式 `mode` 与模型思考强度分开处理 |
| stdio MCP | `mcpServers` 成功启动现有 `bin/puddingd mcp --home ~/.pudding-dev` 链路；MCP 初始化上报 `antigravity-client` / `v1.0.0` | 使用 Pudding 自带命令；探针为记录双向报文额外串了 Node 透传脚本，这不是产品运行依赖 |
| 两轮工具任务 | 同一 ACP 会话复用一个绑定。每轮均读文件、运行 `node check.cjs`，四次业务调用全部走 Pudding MCP；两次命令均 `exitCode: 0`，输出 `ACP_FIXTURE_OK PUDDING_ACP_FIXTURE_7319`；Pudding 查询得到两个 completed Turn，每轮各含两次业务工具调用 | 可以进入第 2、3 步；目前仍由模型显式 connect / begin / end，宿主自动管理尚未实现 |
| 规则与工具说明 | `pudding_session_tools` 返回实际工具 schema 和测试项目目录说明；第二轮复用已知 schema，无需重新查询 | 延续按需读取规则／工具目录的路径；完整 Skill 热加载留在第 3 步验收 |
| 审批顺序 | ACP 工具通知 → `session/request_permission` → 批准后才发 MCP `tools/call` → Pudding 自己的命令审批 → 工具结果。ACP 选项为 allow / deny，分别是 allow_once / reject_once | 原始审批选项可桥接；第 3 步已对当前宿主连接的两个确切入口静默回应 allow_once，业务权限仍由 Core 检查 |
| 调用关联 | ACP 有 `toolCallId`；MCP 有独立请求 ID，以及 `_meta` 中的 conversation_id、root_conversation_id、artifacts_dir、progressToken。实测没有两边共同的单次调用 ID | 仍不足以可靠合并单次调用记录；取消宿主入口的重复确认不依赖记录合并，见第 3 步 |
| 进程重启后 resume | 同一会话恢复成功，响应前历史 `session/update` 数为 0；新的 MCP 启动参数生效，旧绑定的 `pudding_session_status` 成功，无需新邀请；模型还能回忆前两轮的成功标记 | 优先 resume，保留同一会话和绑定 |
| load 回放 | 新进程 load 同一会话时，在响应前回放 34 条更新：6 条用户消息、20 条工具记录、8 条 Agent 消息；新 MCP 只做握手／列工具，没有重新执行历史调用 | load 响应返回前开启回放静默态，不把历史再写入 Pudding 或当成实时工具执行 |
| 恢复后的配置 | resume 和 load 都回到默认 Gemini 4 Neon / high，没有保留刚才的 Flash / low | 每次恢复后、prompt 前重新应用用户保存的模型和档位；不以恢复成功代表配置生效 |
| 图片与嵌入内容 | 声明 `image: true`、`embeddedContext: true`、`audio: false`。直接发送图片块，模型正确读出蓝色正方形和 7392；嵌入文本资源正确读出 ORCHID-6284 | 首期可接图片和文本资源；这是 ACP 输入验证，不等同于所有工具图片回包都已验证 |
| 长命令取消 | `long.cjs` 写心跳期间发送 `session/cancel`；ACP 返回 `stopReason: cancelled`，MCP 收到 `notifications/cancelled`，进程记录 SIGTERM、心跳停止，OS 查询确认该 PID 已退出 | 取消可以传到在途 MCP 命令；仍要由 Core 负责本轮接纳关闭和最终收尾 |
| 外部 Turn 收尾 | 上述 MCP 请求取消后，现有外部 Agent Turn 仍显示 running；随后调用 Pudding cancel 完成收尾 | 这是显式 begin/end 的现有生命周期边界；宿主模式必须同时处理 Pudding Turn，不能只取消 ACP prompt |
| 原生工具审批取消 | 原生 `run_command` 同样产生权限请求；等待审批时发送 cancel，并回传 `outcome: cancelled`，工具转 failed、prompt 转 cancelled | 取消时必须解除待决权限请求；客户端未声明 fs／terminal 能力不等于禁用了 Agent 自带工具 |
| 取消后继续与关闭 | 同一会话在取消后成功回复 `ACP_CONTINUE_OK`；最后 `session/close` 返回成功。Pudding 最终为两个 completed Turn、一个 cancelled Turn | 普通取消保留会话，关闭才释放会话；后续新请求无需重建 |
| 用量 | 观察到 `usage_update {used, size}`，prompt 结果还带 input/output/cachedRead/cachedWrite/thought/total token 字段 | 上下文占用和本轮累计用量分别保存；不能把累计 token 当作当前上下文大小 |

**2026-11-29 · 套餐额度查询保持下线。** 本机 `agy 1.5.18` 的 ACP 握手和新会话公布了 15 个命令，未列出 `/usage` 或 `/quota`。核对已有 17 次 prompt 回包和 45 条用量更新，只观察到会话 token 和上下文占用，没有套餐剩余比例或重置时间。旧版 Pudding 的后台 `agy -p /usage` 探测已下线。用户可在 Antigravity App 的模型选择器点 **View Usage**，或在交互式 `agy` 终端输入 `/usage`。CLI 的 `statusLine` 是终端定制入口，Pudding 不接入。[官方额度说明](https://antigravity.google/docs/cli/commands/usage) · [Google FAQ](https://antigravity.google/docs/faq) · [终端状态栏](https://antigravity.google/docs/cli/statusline/)

**2026-12-01 · 恢复桌面端套餐额度面板。** 在模型选择器的 Antigravity 标题栏点击仪表盘，Pudding 用本机已登录的官方 CLI 执行 `agy -p /usage --output-format json`，并为本次调用开启斜杠命令。实测 `agy 1.5.21` 返回 `Gemini Models` 和 `Claude and GPT models` 两组额度，报告 0 轮对话、0 个 token。在现有 dev 中点击仪表盘，两组的每周和 5 小时剩余比例、重置时间均与回包一致。面板内只有刷新按钮，1 分钟内重开复用结果，手动刷新重新查询。远程网页端沿用 Google 官方额度页。[官方额度命令](https://antigravity.google/docs/cli/commands/usage) · [官方 CLI 使用说明](https://antigravity.google/docs/faq#can-i-use-antigravity-cli-headless-mode-from-another-harness-or-share-accounts)

当 CLI 给某个时段返回 `disabled: true` 和剩余比例时，面板仍显示取整的百分比和进度环，并注明「此时段限额暂不生效」。倒计时使用该时段返回的重置时间。

本地原始证据位于被 Git 忽略的 `.codex-tmp/acp-probe/`：`discovery-result.json`、`main.jsonl`、`resume-*.jsonl`、`load-*.jsonl`、`mcp-*.jsonl` 和 `bundled.jsonl`。原始日志含一次性邀请及本地会话信息，不提交到仓库；本文记录可共享的结论。

**剩余边界：** 未登录测试改用空数据目录后仍自动复用系统钥匙串，因此不能标为已覆盖；没有退出用户现有登录。握手另声明 `_meta.antigravity.systemPrompt.append`，本轮没有验证其请求格式及生效方式，不能据此声称已接通系统提示词。长任务原生进程收尾、异常退出和完整 Skill 热加载仍按第 2、3 步验收。现有实测支持继续第 2 步，暂不调整总工期估算。

### 第 2 步 · 接通 Core 对话

由 `pudding-core` 托管 CLI 进程和 ACP 会话。复用 `Submit`、`Cancel`、SSE 与历史接口，在本地 Agent 执行分支内完成流式消息和持久化。具体配置、历史与请求来源规则见下方“执行约定”。

- [x] 发送一条消息得到一个 Pudding Turn，正文、思考与终态可显示和读回。相同 `clientMessageID` 重试沿用已有接纳结果。
- [x] 本地 Agent 选择经过 `resolveModel`、`SessionUsage` 等入口后仍正确，语音能力使用实际声明。创建、恢复或配置失败时有明确结果和可恢复的用户输入。
- [x] 提交先保存消息并返回 Turn，再准备 ACP。准备或执行失败均保留消息和失败轮次，不恢复为草稿；新消息会带上此前未获 ACP 确认的历史。重复提交仍按 `clientMessageID` 处理。
- [x] 零 API 配置时，自动标题使用首条消息生成的临时标题，手动生成提交信息可选择 Antigravity、Codex 或已配置的 API 模型。验证正常聊天和任务执行能继续使用 Antigravity。
- [x] 普通停止、CLI 异常退出、停止后立即发送下一条消息均能正确收尾。页面刷新后能读回已完成记录和当前运行状态。
- [x] 重启后恢复同一 ACP 会话，回放只用于恢复，历史消息数量正确。切换 Profile 后自动补齐近期历史，用户消息不改写（2026-11-25 自动交接调整）。
- [x] 远程网关、重试与排队路径带上正确的请求来源，在启动本地 Agent 前执行桌面端范围检查。

完成后，可以用现有开发入口验证真实对话与续接。ACP 宿主是对话执行分支，复用 Core 的生命周期和存储能力。[ACP 会话恢复](https://agentclientprotocol.com/protocol/v1/session-setup) · [ACP Turn 与取消](https://agentclientprotocol.com/protocol/v1/prompt-turn)

#### 2026-11-24 第 2 步实现与验证

实现位于 Core 的 `internal/acp/`、`internal/engine/local_agent.go` 和 `internal/store/local_agent*`。`local_agent:antigravity` 使用独立执行分支，继续复用原来的 Submit、Turn、队列、SSE 和历史接口；没有把 ACP 伪装成普通 API Provider，也没有修改普通外部 MCP 绑定流程。

- CLI 按独立安装版、PATH、App 附带版的顺序发现，按实际握手判断可用。本轮真实运行使用 `~/.local/bin/agy` **1.5.16**。
- SQLite schema **68** 新增 `local_agent_sessions`，保存 ACP 会话 ID、CLI 路径、工作目录、输入能力与上下文占用；按既有迁移流程保留升级前备份。模型和思考档位在每轮真实会话上核对，队列保存提交时的配置与来源。
- 当时即时准备失败返回具体错误，输入仍在草稿里（2026-11-25 统一审查已改为先接纳，见下方记录）。重复 `clientMessageID` 在启动 CLI 前查已有接纳结果。退出、取消和恢复复用原 Turn 收尾；失败后的 Retry 同时提供原请求，避免准备失败时 Agent 从未收到原任务。
- 普通停止发送 `session/cancel`，等待原 prompt 收尾；超时才结束所属进程组。Core 关闭时释放托管 CLI。恢复优先 resume，load 的历史通知在 prompt 开始前不进入实时记录。
- 交接采用近期历史的有界摘录，不额外调用 LLM。2026-11-25 改为自动处理：同目录切回优先复用；首次切入、目录变化或明确不可恢复时才新建，提示随 Turn 保存，摘录只进入 ACP prompt。早期确认弹窗的验收记录保留在下方，已由新流程替代。
- 远程网关注入来源标记，覆盖客户端伪造头；Core 在创建／切换、Submit、Retry、队列编辑和实际执行入口检查范围。零 API Profile 不妨碍 ACP 对话；辅助标题保留临时标题，提交信息由用户为项目选定的模型生成。

**现有 dev 的真实结果：** 继续使用 `PUDDING_UPDATE_TEST_STATE=available make desktop-dev-local`、`127.0.0.1:9679` 和 `~/.pudding-dev`，没有另开数据目录或另一份 Pudding。

| 验证 | 实际结果 |
| --- | --- |
| 首轮与幂等 | 首轮准备约 **2.7 秒**，回复 `ACP_STEP2_FIRST_OK`，Turn 为 completed；重复提交返回相同 Turn ID |
| 运行中取消与队列 | 长回复约 20 秒后取消，保存已有部分输出；排队消息随后 completed，回复 `ACP_STEP2_AFTER_CANCEL_OK` |
| 重启续接 | 关闭并重启原 dev，恢复原 ACP 会话；准备约 **2.5 秒**，正确回答重启前的暗号 `ORCHID-STEP2-8246` |
| 桌面直接发送 | 在「ACP 第二步 · 对话验证」内直接点击发送，显示准备／生成状态，完成后出现 `ACP_UI_OK`；输入框清空，历史正常显示 |
| 交接弹窗 | 改到空测试项目目录后弹出交接；取消保留草稿。把摘录改成一句测试说明后再次发送，历史保存编辑后的说明，Agent 回复 `ACP_HANDOFF_OK`；数据库确认创建了新 ACP 上下文 |
| 桌面停止按钮 | 长任务出现「思考中」后点击停止，显示「本轮在 25 秒后中止」；紧接着发送下一条，回复 `ACP_UI_AFTER_STOP_OK` |
| 最终版本复核 | 更新并重启现有 dev 后再次发送，Turn 为 completed，回复 `ACP_FINAL_DEV_OK` |
| 用量 | 上下文占用来自 `usage_update`，本轮和累计用量来自 prompt 结果。真实测试发现本轮用量字段漏填，已修复并回归 |

**自动化验证：** Core 的 engine、api、sqlitestore 套件通过；ACP 夹具使用真实子进程通信与真实 SQLite，当时覆盖无 API 配置、准备失败不接纳（现已改为失败轮次留历史）、模型配置错误、重复提交、load 回放抑制、取消后队列继续、异常退出与重试、目录变化、恢复失败后的确认交接、远程 Submit／Retry／队列编辑限制。Electron 网关 **22 项**通过，伪造来源头不能覆盖网关注入值。Web 类型检查、草稿提交／队列及多语言检查通过。

本地实测记录在被 Git 忽略的 `.codex-tmp/acp-step2/`；其中 `first.json`、`cancel.json`、`resumed.json`、`handoff.json`、`ui-results.json`、`final.json` 保存脱敏测试结果。会话保留在现有 dev 的「ACP Step 2 Probe」项目内，便于继续查看。

**第 2 步验收时的范围：** 这一步完成对话执行和现有会话的发送／停止，尚未提供第 4 步的完整模型目录和双栏选择器。测试会话先通过本地 API 选定模型，输入框显示「Antigravity · 模型名」。宿主 Pudding MCP 挂载、自动绑定／Turn 归属、Skill 和原生审批桥接属于第 3 步；本轮 ACP 会话没有挂载宿主 MCP，原生权限请求暂不放行，不能把对话验收当作工具执行验收。真正未登录场景仍保留第 1 步的未测说明。

### 第 3 步 · 接通 Pudding 工具

扩展 `puddingd mcp` 的宿主模式，给 ACP 会话提供当前 Pudding 会话可用的业务工具及规则读取能力。连接、Turn 开关和凭证由宿主管理，模型传业务参数即可。

- [x] 同一条请求通过 Pudding MCP 连续读文件、修改和运行测试，全部归入同一 Turn。下一条请求能继续使用同一 ACP 会话。
- [x] 调用进入宿主时固定所属 Turn。停止后先完成当前轮收尾，再执行排队消息，确认第一轮的记录和执行结果归属正确。
- [x] Pudding 工具继承会话权限和审批，Antigravity 原生权限请求可在现有审批栏批准或拒绝。来源关联不充分时展示原始审批。
- [x] 消除宿主 MCP 重复审批：当前连接的 `pudding_tools`、`pudding_call` 静默通过 ACP 确认，业务操作保留 Core 审批；原生工具和其他 MCP 不自动放行。
- [x] 整理重复工具展示：主摘要显示实际业务操作，已完成的宿主 MCP 包装记录收进可展开详情；保留进行中、失败和原始记录。ACP 与 MCP 无共同单次调用 ID，不做按名称合并。
- [x] 读取并刷新项目规则、Skill 正文和动态工具目录。已有外部 Agent 绑定和普通小组件直连通过针对性自动化回归。

完成条件是开发所需的文件和命令流程可实际使用，能够从记录判断 Pudding 工具是否成功承担任务。浏览器和会话内 Widget 操作沿用同一入口。[现有外部 Agent MCP 契约](external-agent-mcp-design.md)

#### 2026-11-24 第 3 步实现记录

- `puddingd mcp --host` 以 Go stdio 转发到 Core 的 `/local-agent-mcp`。宿主 MCP 配置通过 ACP `session/new/resume/load` 的 `mcpServers` 注入，不需要 Node/Python。普通 `puddingd mcp --home ...` 与免绑定小组件路径保持原协议。
- Core 为每个托管 CLI 连接签发独立随机凭证，通过 MCP 子进程环境传入；不使用 daemon 通用令牌，也不写外部 Agent 绑定表。重建 CLI 时撤销旧凭证并签发新的，正常跨轮复用同一连接。
- `pudding_tools` 提供当前会话的工具目录、项目规则、插件与 Skill；`pudding_call` 只接受业务工具名和参数。连接与 Turn 由宿主管理。请求进入 Core 时固定当前 Turn；停止后拒绝新调用，取消已接纳请求并等待收尾，之后才执行队列。
- 业务调用复用原 `executeSessionTool`、工具权限、审批、文件差异与命令生命周期。目录和结果复用外部 MCP 的规则／Skill 解析器；刷新内容也写入 MCP 标准 `content` 文本块，避免客户端忽略扩展字段。
- 当前连接注入的两个宿主 MCP 入口静默通过 ACP 确认；原生工具、其他 MCP 和无法识别的请求进入现有审批栏，显示原始操作和选项，回传确切 `optionId`。停止会解除待决审批。原生 ACP 通知以 `antigravity.` 来源保存，Pudding 实际调用保留自己的工具记录。
- Antigravity 和 Codex 自行选择日常编码工具。宿主 MCP 提供当前会话的工具，可以访问会话附件、插件和小组件。用户点名验证某个工具时，报告该工具的实际结果。
- Antigravity 的宿主引导随每轮普通 ACP prompt 发送。项目规则在首次发送和变更时提供。Core 按 ACP 会话记录已发出的插件和 Skill 说明版本，普通消息与工具回包共用这份记录。首次加载或说明变更时发送全文，后续 prompt 保留已加载插件 ID。工具 schema 按需查询、跨轮复用。上下文压缩后，Agent 可按需调用无参数的 `pudding_tools()` 取回全部当前说明。

2026-11-27 在现有 dev 用 Gemini 3.8 Flash 连续运行六轮，逐条核对 agy 会话记录。首次加载的工具回包包含 V1 全文。随后普通聊天、重复加载和查询 UTC 时间均未附带全文。更新临时插件后，下一轮普通消息带入 V2，再查 UTC 时间时没有重复。最后显式调用 `pudding_tools()` 取回完整 V2。本次验收覆盖取回路径，未触发实际的上下文压缩。

**实测发现并修复：** 本机已有名为 `pudding` 的外部 MCP 配置。同名的 ACP 宿主配置没有启动，模型拿到了旧的 `pudding_session_tools` 并要求 bindingID。停止该轮后，改为连接独有的 `pudding_host_<id>` 名称，并在每轮提示中明确使用该宿主。重启同一 dev、恢复原 ACP 会话后，确认同时存在普通 `mcp --home` 与新的 `mcp --host` 进程，宿主工具调用成功；没有删除或修改用户原来的 MCP 配置。

**现有 dev 的真实结果：** 在「ACP Step 3 · Pudding Core」项目／「ACP 第三步 · 工具开发验证」会话中，使用 Antigravity 1.5.16 / Gemini 3.8 Flash 完成：

| 验证 | 实际结果 |
| --- | --- |
| 连续读取 | 两次完整读取和两次分段读取，4 次业务操作归入一个 completed Turn |
| 修复真实问题 | Agent 发现宿主 MCP 用同一个入参结构接收两个工具，导致字段可以混用；经用户任务指令，通过 Pudding 文件工具分别校验入参，并在现有 API 套件加入行为回归测试。修改仅涉及两个指定文件，没有原生文件／命令调用 |
| 错误后自行重试 | 一次补丁因旧文本转义不匹配失败；Agent 根据错误自行改用行数组重试成功，没有额外纠正提示。人工复核后保留了非对象参数的正确调用示例，并加强错误字段／示例断言 |
| 长测试与进度 | Pudding 运行 `go test -v -run 'TestLocalAgentHostMCP' ./internal/api`，首次等待后返回 running；Agent 通过 command_session 连续读取同一个进程。含工具链下载共约 49 秒，exitCode 为 0，目标测试通过 |
| 差异显示 | Pudding 显示两个文件的修改记录，能够打开审阅；审批栏可查看补丁并批准 |
| 中途停止 | 通过 Pudding 启动前台 `sleep 120`，记录实际 OS PID；在等待后续 ACP 进度调用审批时点击 Pudding 停止。Turn 为 cancelled，待决审批清空，OS 查询确认该 PID 已退出 |
| 停止后继续 | 同一会话下一轮通过宿主 MCP 成功查询 UTC 时间，Turn 为 completed，证明普通停止后连接仍可使用；该轮也发生一次参数错误并自行重试成功 |

以上是首次工具验收，当时仍需人工批准外层 ACP 请求；后续已完成下述静默处理和专项验收。

**自动化验证：** Core 的 engine、api、acp 和 puddingd 套件通过，包含真实子进程、SQLite、HTTP/stdio、MCP 取消、跨轮复用、无活跃 Turn 拒绝、凭证撤销、原生审批与外部 MCP 回归。Web 审批界面 35 项测试及类型检查通过。

**重复审批的来源：** Antigravity 1.5.16 对宿主 MCP 的目录、读取、时间查询和进度读取也发出 ACP 权限请求；修改和命令之后还可能需要 Core 审批。下述配置探针未消除这一层确认，随后按用户确定的方案在 Pudding 回调中静默处理当前宿主入口。

目标是仅信任本次宿主注入的 Pudding MCP，让业务权限统一回到 Core：授权范围内的低风险读取直接执行；修改、命令、额外目录与应用访问沿用当前会话／项目策略和已有授权。Antigravity 原生工具与其他 MCP 保留自身权限规则，不使用全局 `--dangerously-skip-permissions`。

先前优先验证官方 `permissions.allow` 的 `mcp(server/tool)`、`mcp(server/*)` 定向规则，结果见下表。没有修改用户全局权限文件，也没有使用全局跳过权限。[Antigravity MCP 权限](https://antigravity.google/docs/mcp/#mcp-permissions-and-access-control) · [CLI 权限规则](https://antigravity.google/docs/permissions/#cli-fine-grained-permissions)

#### 2026-11-24 CLI 权限配置探针（历史记录）

使用同一台机器的官方独立安装版 `agy 1.5.16`，通过最小 ACP 客户端挂载只有 `probe_read` 的测试 MCP。该工具只返回随机字符串，不读写项目文件。每次测试使用新服务名，只添加对应的 `mcp(<本次服务名>/*)` allow 规则；客户端遇到权限请求一律回传 cancelled，不自动批准。校验 MCP 服务实际收到的 `tools/call`，不能只凭 CLI 接受参数或模型文字判成功。

| 配置方式 | 实测结果 |
| --- | --- |
| `agy acp --settings ...` | 参数不支持，直接报错；此前已验证 |
| `agy --settings ... acp` | 可以握手、建会话，但测试调用仍发出 allow_once / reject_once 请求；拒绝后服务没有收到业务调用 |
| 独立 `--gemini-dir`，规则放在 `antigravity-cli/pudding/settings.json`，使用 `--cli_dir_name pudding` | 仍请求审批，拒绝后没有业务调用 |
| 独立目录内同时放标准 `antigravity-cli/settings.json`，分别保留和去掉 `--cli_dir_name` | 两种布局均仍请求审批，拒绝后没有业务调用 |
| 官方 `--ide-mcp-port` 宿主入口，loopback TCP 最小 MCP 服务 | 注册为 `ide-tools`，同样请求审批；它不是默认免审批的入口 |

以上各次探针前后均校验用户原 `~/.gemini/antigravity-cli/settings.json` 的摘要未变。配置探针阶段没有改用户全局规则、没有开启全局跳过审批，也没有改 dev 的审批实现。探针均完成 `session/close` 并退出，不影响现有 dev 会话。

**探针结论：** 官方 CLI 文档存在服务级规则，但本机测试未找到可在 ACP 宿主进程中生效的定向注入方式。上游 #1449 也报告过 ACP 的设置参数／目录不生效，但它不能替代本次验证，也不能证明所有未测接口都不支持。后续采用下述 Pudding 回调处理方案，不再以 CLI 配置生效作为交付前提。

本地证据：`.codex-tmp/acp-permissions/probe.cjs`、`server.cjs`、`permissions-*.agy.log`，以及 `.codex-tmp/acp-probe/permissions-*.jsonl` 原始双向 RPC。它们仅用于本机排查、不提交。后续若改用官方配置入口，先复用该探针验证实际行为。

来源：[官方服务级 MCP 权限](https://antigravity.google/docs/mcp/#mcp-permissions-and-access-control) · [官方 1.5.16 发布](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.5.16) · [上游设置问题报告 #1449](https://github.com/google-antigravity/antigravity-cli/issues/1449)。

#### 2026-11-24 宿主入口静默处理与 dev 验收

按用户确认的方案，Pudding 在 ACP 权限回调中只处理当前宿主连接的 `pudding_tools`、`pudding_call`。实现位于 Core `internal/engine/local_agent_approval.go`：匹配当前连接生成的确切工具标识、所属会话和活跃 Turn，选择请求实际提供的 `allow_once`。原生工具、其他 MCP、旧连接或不含单次允许选项的请求仍走原审批栏。它信任官方 CLI 对工具来源的报告，不把工具名字当作实际业务操作的授权；真正的 MCP 请求仍通过连接凭证校验和 Core 工具权限。

静默分支不创建待决审批，也不发布 `approval.requested`，因此不弹额外确认或“静默通过”通知。修改文件、运行命令、申请额外目录等仍遵循 Pudding 的项目／会话策略。

继续使用现有 dev 和 `agy 1.5.16 / Gemini 3.8 Flash`，以 SSE 审批事件、实际文件、工具结果和 OS 进程状态核对：

| 场景 | 实测结果 |
| --- | --- |
| 原项目已有自动审批策略 | 读文件、修改测试标记、再读及查时间全部完成，ACP 与 Core 审批事件均为 0；保留原项目策略，没有为测试改成自动审批 |
| 独立测试项目设为“请求批准” | 读文件 → 修改 → 读回 → 查时间全部完成；只有 **1 次 Core 文件修改审批，0 次 ACP 宿主审批**，实际修改后读取到 `ACP_APPROVAL_AFTER` |
| 原生工具 | 特意调用 Antigravity 原生 `run_command`，仍产生 **1 次 agent_permission**；拒绝后工具返回 `user denied permission`，命令没有执行 |
| 长命令与进度 | Pudding 启动前台 `sleep 120`，只有 **1 次 Core 命令审批**；Agent 随后成功进入 `builtin_command_session` 查询，无额外 ACP 确认 |
| 桌面停止 | 在 Pudding 点击停止后 Turn 为 cancelled，OS 查询确认测试 PID 已退出，待决审批为 0 |
| 停止后继续 | 同一 ACP 会话下一轮完成读文件和 UTC 查询，**0 次审批** |
| 重启恢复 | 按惯用命令重启现有 dev，原会话恢复后使用新生成的宿主服务名，读文件和 UTC 查询再次完成，**0 次审批** |

自动化验证通过：`go test ./internal/engine ./internal/api -run 'TestLocalAgent' -count=1`。扩展现有真实子进程夹具验证两个宿主入口跨轮自动返回确切单次选项，原生请求仍待决；同领域测试覆盖其他会话、旧 Turn、失效凭证、其他工具、伪装标题、缺少单次选项以及取消／空闲状态。

本地证据位于被忽略的 `.codex-tmp/acp-permissions/`：`edit-result.json`、`ask-result.json`、`native-result.json`、`stop-result.json`、`after-stop-result.json`、`after-restart-result.json`。测试会话保留在现有 dev 的「ACP 审批验证」项目，标题为「ACP 工具验证」。

#### 2026-11-24 工具展示与热更新收尾

工具记录采用分层展示，历史和实时记录共用：读取、修改、命令等实际操作留在主列表；成功完成的两个宿主入口不再重复占据主摘要；存在业务操作时，仅开启「原始工具信息」才显示折叠的「MCP 调用详情」。只有宿主调用、还没有业务记录的过程仍保留详情，避免空白。ACP 报告失败或仍在运行的调用保留在主列表；原生工具及其他 MCP 不归入宿主详情。长服务 ID 改为「读取工具与规则」「调用 Pudding 工具」，详情显示查询／调用的目标，不把 ACP 协议字段数量显示为业务结果。原始名称、参数、返回值及调用 ID 均保留，可查看原始数据；没有修改存储或按名字配对合并。

在现有 dev 的「ACP 工具验证」会话中继续使用 `agy 1.5.16 / Gemini 3.8 Flash`：

| 验证 | 实际结果 |
| --- | --- |
| 桌面展示 | 已有文件修改轮次摘要只显示读取、修改、时间查询；展开后实际操作与「MCP 调用详情 · 8 次」分开，详情可继续展开查看原始数据 |
| 首次读取 | 在独立测试目录写入项目规则、在 dev 安装独立测试 Skill，正文各放一个随机口令；Agent 通过 MCP 目录、Skill 读取和文件读取完成任务，两条口令均核对正确 |
| 同一会话下一轮刷新 | 更换两条口令后，仅让 Agent 刷新 `pudding_tools`；未再次调用 `builtin_skill_read`，也未直接读 Skill 或 AGENTS.md 文件，就从 `projectInstructions` 和 `instructions` 读对新口令，无旧口令残留 |
| 动态工具目录 | `builtin_skill_validate` 初次查询不可用；通过 Pudding 加载 `skill-authoring` 后立即可查，Agent 正确报告必填字段 `skill_id`；没有创建或修改 Skill |
| 审批与工具来源 | 上述三轮均 completed、0 次审批；实际操作均走当前宿主 MCP，无原生文件／命令调用 |

自动化覆盖补进原有套件：宿主 HTTP/stdio 的标准 MCP 文本块能够在同轮及下一轮刷新规则、Skill 正文只出现一份、插件加载后工具 schema 即时出现；外部绑定与共享规则／Skill 路径回归通过。Desktop 历史／实时工具展示、检查图片、名称及八种语言词条检查通过，现有小组件 MCP 套件的免绑定 stdio／会话路由和跨轮规则刷新两项通过。Web 类型检查使用 `PUDDING_CORE_DIR=../pudding-core` 对应本次联调契约通过。

本地真实任务证据：`.codex-tmp/acp-permissions/rules-first-result.json`、`rules-second-result.json`、`rules-dynamic-result.json`；随机口令及隔离夹具在同目录，测试 Skill 为 dev 的 `skills/acp-live-refresh-20261124/`。提示中没有提供期望口令。

**其他边界：** ACP 与 MCP 没有可靠的共同单次调用 ID，当前保留独立记录、仅整理展示，不宣称一一关联。浏览器与 Widget 使用同一业务入口，本步真实任务先验收文件和命令；其余真实场景留在第 5 步。

本地证据位于被忽略的 `.codex-tmp/acp-step3/`，包含测试会话、提交记录、工具结果与逐项审批记录；不提交原始运行信息。

### 第 4 步 · 接入双栏选择器

桌面端模型弹层左侧显示 Profile，下方用分割线隔开 Antigravity，右侧显示对应模型。点击左栏只浏览，点击右侧模型才更新选择。窄窗口沿用顶部 Profile 下拉及下方模型列表。

- [x] Antigravity 条目在未安装、启动报错或模型尚未加载时也能进入，右侧显示原始错误和安装／登录指引。零 API 配置的首次选择和发送入口通过夹具验证；没有退出本机账号制造真实未登录。
- [x] 关闭弹层保留原选择，模型切换保留草稿及焦点，失败保留原设置并提示。输入框沿用“模型名 · 思考强度”；Antigravity 使用随应用打包的 PNG 图标，来源提示与无障碍名称区分同名模型。
- [x] 从现有 dev 界面选择 Gemini 3.8 Flash／low，真实 ACP 配置确认后完成一轮两个 Pudding 工具调用。
- [x] 完整 UI 验收运行中切换与队列配置快照：待审批的 ACP 轮次保留原模型，切换后的排队消息使用新 API Profile；停止原轮后自动执行下一轮。证据见第 5 步「审批、Profile 与小组件验收」。
- [x] 模型目录带回协商的图片／音频能力，普通 API Profile、明暗主题、窄窗口、键盘／焦点及无 API 配置入口通过回归。
- [x] 从界面验证图片、文本、JSON 输入，以及当时切至 Gemini 3.8 Flash 后的准备失败保留草稿和附件（当前语义为先接纳、失败留历史）。PDF 原先会被拒绝，现已改为工具读取兜底并实测成功；详见第 5 步附件记录。音频降级仅有自动化覆盖。

完成条件是用户能从正常的新对话与已有对话入口使用 Antigravity。[模型目录](../web/src/lib/modelCatalog.ts) · [模型选择器](../web/src/components/ModelReasoningPicker.tsx) · [新对话入口](../web/src/components/DraftConversation.tsx)

#### 2026-11-24 第 4 步实现与验证

- 首版 `GET /desktop/local-agent-catalog` 仅供桌面访问，在独立空目录逐个切换模型读取档位。前端共享五分钟缓存，支持手动刷新。现行实现在一次 `session/new` 回包中读取完整目录，详见下文「模型与输入」。
- 本机独立安装版 `agy 1.5.16` 返回 **11 个模型**，一次完整目录请求约 **2.7 秒**。普通 Neon 有 low／medium／high／xhigh，Flash 有 low／medium／high；不套用 API 模型的固定五档。模型列表 hover 展示实际档位。当时仅普通桌面对话提供本地 Agent 目录。
- 双栏点击来源只浏览；选择模型才保存。失败停留在列表，保留原模型。未安装或 CLI 启动／登录错误的条目仍可进入，显示错误及官方登录指引。左侧用分割线分隔 Antigravity。已有配置与新对话共用目录和思考档位逻辑。
- 在现有「ACP 工具验证」会话，从界面选择 Flash／low 并发送只读任务，**15 秒、一个 completed Turn** 内完成 `builtin_file_read` 与 `builtin_time_get_current`；正确读出测试标记与 UTC 时间，无原生工具调用。内部业务操作沿用原生工具展示，MCP 外层记录仅作为调试信息。
- 自动化：Core `TestLocalAgent*` 通过（目录、每模型档位、临时目录释放、会话隔离、远程拒绝、现有生命周期与宿主工具）；Web 目录／草稿、思考强度、实时／历史工具展示及八语言检查通过；源码 Electron `smoke:reasoning` 验证双栏、无 API Profile、CLI 错误、实际档位、普通 Profile、明暗主题、窄屏、焦点和保存失败。类型检查使用本地 Core 契约通过。零 API 配置使用自包含夹具，未删除用户真实配置。

**Orchestrator 与 App 的区别（已复测）：** 用户截图中的 App 提供 Planner 模型及思考强度。分别使用独立安装版 **1.5.16** 与 App 附带版 **1.5.15**，对三个 Orchestrator 预设读取完整 ACP 回包：只有 `model` 与 `mode`，没有 `thought_level` 或其他 Planner／Executor 选项；实际发送 `thought_level=high` 均返回 `-32602 Thinking level "high" is not offered for model ...`。因此目前只展示 ACP 返回的预设，不虚构可写入档位，hover 说明「当前 ACP 接入未提供强度调节」。这不是模型本身不支持。上游 [#1790](https://github.com/google-antigravity/antigravity-cli/issues/1790) 有相同的 ACP 配置缺口反馈；该 issue 的报告不替代本机测试。

证据：`.codex-tmp/acp-permissions/step4-result.json`、`step4-picker-smoke.log` 与 `.codex-tmp/acp-probe/orchestrator-config.cjs`、`orchestrator-{standalone,bundled}.jsonl`；这些本地原始记录不提交。两个探测会话都已关闭，未修改用户全局 Antigravity 设置。

**同日 UI 修正与复测：**

- 新对话使用 Antigravity 时，创建与保存配置成功后先打开对话，显示待提交消息；不再等 ACP 准备完成后才跳转。当时 Core 接纳前继续保留原草稿及提交 ID，准备失败可返回原草稿。2026-11-25 已把 ACP 准备移到接纳之后；只有未接纳的请求错误保留草稿，已接纳消息不撤回。
- `pudding_tools` 读取工具与规则没有另一条内置工具记录，因此直接按普通工具行展示，并使用与内置阅读工具一致的图标；不再放进「MCP 调用详情」。`pudding_call` 的成功转发记录仍与实际业务工具分开，调试模式可查看；失败与执行中的调用不隐藏。实时记录和历史记录使用相同规则。
- 在现有 dev 从新对话选择 **Gemini 4 Neon／极高**，点击发送后首次 UI 观察（约 **0.8 秒**）已进入对话并显示「提交中」，不是模型首字耗时。之后 **14 秒、一个 completed Turn** 返回 `ACP_UI_OK`。API 确认保存 `reasoningEffort=xhigh`；新旧目录读取记录均无 MCP 嵌套分组。Web 相关 **71 项**测试与使用本地 Core 契约的类型检查通过，未重启或新开 Pudding。
- 补充参数探针：普通 Neon 的 `thought_level=xhigh` 被 ACP 确认；Orchestrator (Neon) 的 low／high／xhigh 均返回 `-32602`，附加 xhigh 的旧式模型 ID 也被拒绝。`agy --effort xhigh acp` 与 `agy --settings '{"orchestrator":…}' acp` 虽能启动，但没有新增可调配置，显式设置 xhigh 仍失败。本轮只验证配置回包，没有据此宣称 Planner 推理参数实际改变。[官方 effort 文档](https://antigravity.google/docs/cli/commands/effort/)也将 CLI Orchestrator 列为固定档位。原始证据在 `.codex-tmp/acp-probe/force-*` 与 `.codex-tmp/acp-permissions/step4-ui-fixes-result.json`，不提交。

**2026-11-25 · 按需发现工具：**

- 去掉每轮必须调用 `pudding_tools` 的宿主要求，同步调整 MCP 初始化说明和工具描述。Core 在发送 ACP prompt 前，通过现有解析器读取当前项目规则、已选 Skill 和已加载插件指令；后续业务工具回包继续提供热更新。普通聊天不需要查目录，已知 schema 可跨轮复用；上下文缺失或参数失效时仍可重新查询。
- 实测首次文件任务中，模型用 `file read` 搜索时旧实现按整句匹配，找不到 `builtin_file_read`，多查了全量目录。现在按全部关键词匹配名称／描述，精确工具名仍优先且只返回对应工具；共享的外部 MCP 目录也适用。
- 更新现有 dev 后，恢复原 Neon 会话发送「你好」：completed、零工具调用。Flash 会话中的普通解释也无工具调用；替换隔离项目 `AGENTS.md` 中的随机口令后，下一轮直接回答了新口令，没有查询目录或读取规则文件。
- 最终文件复测使用新的 Flash ACP 会话、两个随机内容文件：首次查询 `read` 和 `builtin_file_read` 后，连续读取两文件，均返回正确内容并归入同一个 Turn；更新其中一文件后，下一轮直接调用 `builtin_file_read`，零目录查询、读对新内容。首次发现仍由模型按需决定，本次不承诺固定一次查询或总耗时下降。时间问题未触发工具调用，因此不作为工具执行验收。
- 扩展现有宿主测试，验证实际 ACP prompt 在首次调用前携带项目规则、下一轮携带最新已选 Skill／已加载插件、已知工具无需前置目录请求，以及多词／精确／无匹配检索。`go test -tags sqlite_fts5 ./internal/engine ./internal/api -run '^Test(LocalAgent|ExternalMCP)' -count=1` 通过。

本地实测记录：`.codex-tmp/acp-lazy-tools/result.json`，不提交。测试会话「ACP 按需工具复测」保留在现有 dev 中。

### 第 5 步 · 用真实开发验收

在现有 dev 和项目工作区中选择一个可复现的 Pudding bug。用户提供问题描述，由 Antigravity 通过 Pudding MCP 定位、修改并执行受影响测试，涉及界面时使用浏览器工具复查。

- [x] 通过 Pudding 界面完成选模型、提交任务、查看修改与测试结果、提出下一轮调整的全过程。
- [x] 记录实际调用来源、工具失败、Agent 自行重试、切用原生工具及人工介入的原因。修复已确认的 Pudding 工具问题后重跑相关步骤。
- [x] 长命令执行中点击停止，确认进程退出、Agent 与 Pudding 的取消结果一致。随后发送新请求并成功完成。
- [x] 通过真实 ACP 文件写入请求触发待决审批，在 Pudding 中停止：审批解除、Turn 取消、文件没有写入，下一轮只读查询可以继续。项目使用既有「询问」设置。
- [x] 重启续接、切换 Profile 后交接和会话内小组件操作通过现有 dev 验收。
- [x] 补齐零 API 配置、旧外部绑定、真实远程网关和图片／文本／JSON／PDF 的集成验收；区分实际客户端界面、协议探针和自动化覆盖，不将一种证据当作全部入口验证。
- [x] 受影响的 Core、Web 和原生宿主测试通过，完成针对性静态检查。在本节记录版本、真实任务、测试结果和剩余问题。

五步完成后交付首个可用于开发的 dev 版本，继续用日常任务验证和修整，进入累计 10–15 个工作日的自用稳定阶段。

#### 2026-11-25 · 首个真实开发任务与停止验收

使用原有 `~/.pudding-dev`、端口 9679／5174 和 `desktop-dev-local`，没有新开 Pudding。Core 基于 `d1f3f549` 加当前工作区改动，官方 `agy` 1.5.16；在 Pudding 界面选择 **Antigravity／Gemini 4 Neon／高**，测试会话为「ACP 参数更新复现」。

**真实问题与修复：** ACP 工具开始时可以没有参数，随后通过 `tool_call_update.rawInput` 提供完整快照。旧实现只保留首次参数，导致历史与实时展示都是 `{}`。Antigravity 通过 Pudding 的读文件、检索、修改和命令工具，在既有测试套件中先复现失败，再修改实现并跑通测试。第二轮额外明确了穿插思考、完整快照替换、缺省／null 保留旧值、取消收尾的验收要求，并提供了延迟写入包装记录的修法建议。这是有人工审查和调整的开发过程，不计作无人指导的自主修复。[ACP 参数更新语义](https://agentclientprotocol.com/protocol/v1/tool-calls)

当时的修复局限于 ACP 适配层：参数更新通过已有 `turn.tool.argsText` 实时推送，包装工具延迟到完成或取消时写入。后续发现后台命令晚于回答完成时会因此移动到正文末尾，已改为开始时保存工具位置、后续原位更新参数，详见下方「发送状态与工具顺序」。Pudding 实际业务工具的记录方式保持不变，完整快照替换、缺省／null 保留、取消收尾的原有回归继续保留。

| 验收 | 实际结果 |
| --- | --- |
| 复现与修复 | 首轮回归明确失败：历史和 SSE 均得到 `{}`；第二轮修复后目标测试及 Core LocalAgent／ExternalMCP 套件通过。Pudding「审阅」界面可打开实际文件差异 |
| 工具可用性 | 四轮任务共 54 次业务调用：文件读取／检索／片段、修改、Git 状态、运行命令、进程管理，全部通过 Pudding MCP；未切用原生工具，无 MCP 参数错误或工具执行失败。首次测试命令 `exitCode=1` 被正确报告为验证失败，没有当成成功 |
| 按需查工具 | 首轮查询目录 7 次；修复轮复用已知 schema，零查询。更新 dev 后，构建轮为进程管理查询 1 次；取消后收尾轮零查询。本次不据此承诺首次发现只需一次 |
| 重启后续接 | 修复后重建并重启同一份 dev，在原会话继续构建任务；无需新邀请或重新配置连接，模型仍能使用此前任务上下文 |
| 构建进度 | 前台运行 `go build -a -v -tags sqlite_fts5 -o .codex-tmp/acp-dogfood/stop-build ./cmd/puddingd`，Agent 连续 3 次查询同一进程，读到新增编译日志 |
| 界面停止 | 从 Pudding 点击停止，Turn 和进程均转为 `cancelled`，`running=false`、`signal=terminated`。停止前记录的 shell、Go 与 clang 所在进程组全部退出；此构建是主动中止，不能记为构建成功 |
| 取消后继续 | 在同一会话发送下一条消息，Agent 自行使用原进程 ID 查询最终状态与日志，正确报告「被取消」，随后执行目标回归测试通过；没有重新启动长构建 |

**检查：** `go test -tags sqlite_fts5 ./internal/engine ./internal/api -run '^Test(LocalAgent|ExternalMCP)' -count=1` 通过；既有 Web `transcript-media.test.ts` **17 项通过**；两个仓库 `git diff --check` 通过。实际 dev 已使用本次修复。本轮没有修改 Web 生产逻辑、生成契约或运行完整发布套件。

**本次范围：** 以上首个开发任务没有覆盖待决审批及综合边界，后续补测见下节。本轮没有新增连接配置卡点，也未观察到需要额外修复的业务工具错误。脱敏结论记录于此，完整本地证据位于忽略目录 `.codex-tmp/acp-dogfood/`：`reproduce.json`、`fix.json`、`build-stop.json`、`recovery.json` 及停止前后进程组快照；不提交原始日志。

#### 2026-11-25 · 审批、Profile 与小组件验收

继续使用现有 `~/.pudding-dev`、9679／5174 和「ACP 审批验证」项目，在 Pudding 界面的「审批停止验收测试」会话完成操作。项目原有审批设置保持不变。以下模型、Turn 状态、排队配置与文件结果同时通过 API／磁盘核对。

| 场景 | 实际结果 |
| --- | --- |
| 待审批时停止 | Antigravity 通过 Pudding 文件工具申请写入测试文件；看到真实审批栏后点击停止，没有批准。Turn 取消、审批清空、文件未生成。随后 Agent 用文件列表确认没有写入并正常完成下一轮 |
| 切出与切回 | Antigravity／Gemini 4 Neon／高切至 Buzz／DeepSeek Flash／高，API 模型正确读到此前随机上下文代号；新增另一标记后切回 Antigravity，交接预览包含新进展。取消交接保留草稿，重新确认后 ACP 正确回答两个标记，未调用工具 |
| 运行中切换与排队 | 第二次写文件审批等待期间切至 DeepSeek，并用「稍后发送」排队。原 Turn 仍记录 Antigravity，队列快照记录 DeepSeek；停止原 Turn 后，队列自动用 DeepSeek 完成，正确保留上下文和待办完成数量。第二个测试文件同样未生成 |
| 小组件操作 | Agent 加载 `widget-interaction`，发现并打开现有「待办」，通过 `widget_invoke` 新增两条专用验收记录、完成第一条、重命名第二条并读回；界面与工具结果一致。只操作测试记录，不修改小组件源码 |
| 持久化与续聊 | 刷新小组件后记录仍在；修复下述发送问题并重启同一 dev 后，原草稿可发送，Agent 将第二条完成并读回。最终两条原 ID 均保留，完成 2／未完成 0，`storageVersion=3` |
| 刷新后的自行恢复 | 再次手动刷新后，旧 target 返回明确的过期错误；Agent 自行重新发现 target、观察并读回两条记录，没有追加人工提示。页面 ID 更新不影响已保存数据 |

**发现并修复：** 小组件打开时，Composer 自动附带结构化 `ui_context`。此前 API 模型支持该内容，但 ACP 的 `localPrompt` 将其当作不支持的输入，发送直接报 `unsupported ACP input: ui_context`，尚未创建 Turn，草稿保留。现将 API 已使用的中性上下文序列化提取为共享 `UIContextText`，ACP 同样以 `<ui-context>` 文本发送；历史仍保存原结构化内容。扩展现有 `TestLocalAgentConversation`，验证 Studio 小组件和浏览器页面的上下文能实际到达 ACP，且资源 ID、URL／选区等字段正确、历史保持结构化。先确认修复前失败，再验证修复后通过。

**开发环境观察：** 更新 dev 后首次续聊曾发生两次 `widget_observe` 不可用，分别在 06:56:10 和 06:56:44（UTC+8）。Vite 日志在前一秒均有语言文件修改触发的整页重载；浏览器 MCP 在 06:56:47 重新连接。Agent 自行重新发现并打开原小组件后恢复，没有人工补充指令。此结果带有同时编辑／热重载的干扰，不据此宣称正式版本存在相同故障；随后独立的小组件刷新复测只出现预期的 target 过期，自动恢复正常。

**检查与收尾：** Core engine／contextbuilder 的 `TestLocalAgent*`、`TestBuildIncludesNeutralUIContext` 以及 API 的 `TestLocalAgent*`／`TestExternalMCP*` 通过。API 套件首次因执行沙箱禁止本地监听而失败，在允许本地监听的环境重跑通过。现有 dev 已重建并运行修复；本轮未修改 Web 生产逻辑。最终会话没有运行轮次、后台进程、待审批项或排队项，两个被取消的写入文件均不存在。剩余综合验收仍按上方清单保留，未运行完整发布套件。

本地证据位于忽略目录 `.codex-tmp/acp-boundaries/`：`approval-stop.json`、`approval-recovery.json`、`profile-api.json`、`profile-acp.json`、`widget-operations.json`、`widget-rejected-submit.json`、`widget-resume.json`、`widget-refresh.json`、`profile-queue-before.json`、`queue-current.json`、`queue-next.json`、`final-state.json`；不提交原始日志。

#### 2026-11-25 · 附件、零 API 配置与接入边界收尾

沿用现有 dev、官方 `agy 1.5.16`。最初图片／文本／JSON 同轮验收使用 Neon；用户要求降低消耗后，后续真实模型请求均使用 **Gemini 3.8 Flash／中**。测试文件均为独立夹具，不包含业务数据。

| 场景 | 实际结果 |
| --- | --- |
| 无思考档位的模型选择 | 修复选中 Orchestrator 后弹层停留的问题：保存成功直接关闭并回到输入框；有思考档位的模型仍进入档位选择。现有 dev 点击验证及 Electron reasoning smoke 通过，草稿保留 |
| 图片、文本与 JSON | 从桌面文件选择器同轮上传三份文件，禁止工具读取；图片验证码 `5831`、左右颜色、文本代号和乘积、JSON 代号和求和均正确。图片左侧矩形被描述为正方形，不能据此宣称精确几何识别全部通过 |
| 准备失败保留 | 修复 PDF 降级前，Flash 提交 PDF 在接纳前被拒绝；原草稿和附件卡片仍在，没有新建 Turn。移除附件后原草稿成功提交并收到 `DRAFT_KEPT_OK`。此项是修复前的失败路径证据，当前 PDF 已不再按此方式拒绝 |
| PDF 直接 ACP 探针 | 将同一测试 PDF 作为标准 `resource.blob` 发送给官方 CLI，不提供路径或工具；协议正常结束，但 Flash 返回 `NO_READABLE_PDF`。`embeddedContext=true` 不能据此视为 PDF 内容已送达模型 |
| PDF 工具兜底 | 修复后从现有 dev 上传压缩 PDF。Flash 通过 Pudding 导出到 temp，普通文件读取返回明确的二进制错误，随后自行使用 Pudding 命令工具和本机 Python 标准库解析；正确回答 `Code: EMBER-6219`、`Total: 152`，未安装软件或修改项目文件。出现一次 Core 命令审批；不计为零审批执行 |
| 零 API 配置 | 临时隔离 dev 的 API Profile 配置，确认 `/providers` 返回 0；刷新现有窗口后，新对话仍能选 Antigravity 并完成 `NO_API_FLASH_OK`，保留临时标题。测试结束恢复原文件且摘要一致；沿用已有 agy 登录，不等同首次登录验收 |
| 旧外部绑定 | 临时恢复两条已归档的 Gemini App／Antigravity 测试会话，使用现有 `agent_*` 凭证经真实 `puddingd mcp` stdio 连接，各查询两次时间并结束：均只新增一个 completed Turn，业务调用成功，无需新邀请。随后重新归档；本次验证旧凭证和 MCP 协议兼容，没有重新驱动两个 App 的模型界面 |
| 远程入口限制 | 经用户授权，在 `127.0.0.1` 临时启动生产 RemoteAccessGateway，真实配对并连接现有 Core。历史可读、远程目录不含本地 Agent；读取 ACP 目录、创建／切入 ACP 会话、提交和重试均返回 403，伪造 desktop 来源头无效，原 Turn 列表不变。已撤销测试设备／配对并关闭网关；未用手机或公网重复该测试 |

**附件修复：** 将 API 路径已有的附件元数据与文件引用投影提取为共享 `contextbuilder.AttachmentText`。ACP 不支持内联的附件改为发送名称、MIME、`attachmentKey` 等信息，并指引 Agent 使用 `builtin_attachment_export(scope=temp)` 获得工具可读路径；不再拒绝整条消息，也不把文件元数据当成内容。原生图片、音频和嵌入文本仍按协商能力发送，附件缺失仍报错。这是通过工具读取的降级，未宣称已接通 ACP 原生 PDF 输入。Gemini API 本身提供 PDF 文档理解，但不能由模型名称推断某条 ACP 链路也已传入 PDF。[Gemini 文档理解](https://ai.google.dev/gemini-api/docs/document-processing) · [ACP 内容块](https://agentclientprotocol.com/protocol/v1/content)

**工具来源说明：** PDF 轮次业务附件导出、读取和解析均通过 Pudding。Antigravity 另用一次原生 `read_file` 读取自身 `.system_generated/steps/.../output.txt` 中截断的 MCP 输出，未用它读取业务 PDF；保留这条原始记录。

**检查：** Web 类型检查与完整现有 `smoke:reasoning` 通过；Core engine／contextbuilder 的 `TestLocalAgent*`、附件投影和中性 UI 上下文测试通过。新增附件行为回归扩展现有 `local_agent_test.go`，验证 PDF／不支持的图片音频降级、可用图片和文本继续内联、保留有效附件引用且不泄漏私有存储路径、附件丢失仍拒绝。两个仓库 `git diff --check` 通过。现有 dev 已重建并使用修复，未运行完整发布套件。

**仍未实测：** 真正未登录／首次登录没有退出用户账号制造；音频降级和远程队列编辑沿用自动化覆盖，本次没有真实音频任务或手机端交互；大型扫描 PDF、OCR 与复杂版式未由这个单页文本 PDF 证明。

本地证据在忽略目录 `.codex-tmp/acp-final/`（`pdf-blob-result.json`、`zero-api-session.json`、`zero-api-turns.json`、`external-roundtrip-results.json`、`remote-results.json`）和 `.codex-tmp/acp-boundaries/`（`attachments-mixed.json`、`attachments-retry.json`、`pdf-fallback.json`），不提交原始日志。

#### 2026-11-25 · 发送状态与工具顺序

- **输入框观察：** 现有 dev、Gemini 3.8 Flash 分别测试新建对话与已有会话。新建对话跳转后输入框为空；已有会话在 ACP 准备期间，聊天区先显示待发送消息，原输入暂时保留，接纳后清空。两轮分别完成 `SEND_CLEAR_OK`、`EXISTING_CLEAR_OK`，未复现回复结束后仍残留。这记录了当时的重复展示现象；下节统一审查已改为快速接纳、后台准备，发送期间的新编辑保护保持不变。
- **转圈来源：** 用户实际运行的 Antigravity 原生 `grep -rn` 扫描了整个 Desktop 仓库，OS 进程及打开文件确认它仍在读取 `dist/builds/.../Pudding.app/.../language-servers/gopls`。回答已经输出不等于后台命令结束。仅终止这条只读搜索后，工具报告失败、Turn 正常 completed，回答保留；不是 UI 假转圈。
- **顺序缺陷与修复：** 旧实现等 ACP 工具结束后才追加 tool_use，晚完成的命令会移到正文末尾。现在开始时保存工具位置；完整参数快照更新同一条记录，保留 ID、时间和顺序；结果仍通过相同 CallID 合并到原行。未新增数据库字段或前端排序猜测。已按旧顺序保存的历史不会自动重排。
- **回归：** 在现有 ACP 真实子进程夹具中增加「慢命令开始 → 快读取结束 → 输出正文 → 慢命令失败」正常事件序列，修复前确认顺序错误、修复后通过；原有参数快照／取消断言保留。SQLite 检查更新参数不改变消息身份和位置，已完成 Turn 拒绝更新。Core LocalAgent／ExternalMCP／AppendTurnOutput 通过，Web 草稿与工具投影共 53 项通过。
- **现有 dev 复测：** 重建同一 dev 后，Flash 3.8 分别启动等待 8 秒后退出码 7、等待 6 秒后仅向自身发送 SIGTERM 的原生命令；每次仅批准本次测试。两轮均先输出回答、后收到命令结果，记录顺序均为 tool_use → 正文 → tool_result。退出码 7 被 agy 报为 completed，SIGTERM 报为 failed；后者在界面显示「处理失败」，位置保留在正文上方。证据：`.codex-tmp/acp-boundaries/tool-order-fixed.json`、`tool-order-signal-fixed.json`，原问题记录为 `stopped-native-search.json`。

#### 2026-11-25 · 统一审查与发送语义调整

- **发送与失败历史：** 原来 ACP 启动、恢复和配置均发生在接纳前，导致已有会话上方显示待发送消息、下方仍保留原文，准备失败也没有历史消息。现在先接纳再异步准备；失败保留 Turn，下一条消息会带上此前未获 ACP 确认的用户消息和工具结果。已确认历史不反复发送，当时显式清空交接也不会被旧记录重新填回；后续自动交接改造已移除这一手动重置入口。
- **新对话清理：** 草稿接纳后立即清理，不再等待 `getTurn` 和列表刷新。后续编辑仍被保留，晚到的刷新不跳走用户的新草稿。模型失败不会恢复已发送内容。
- **引用输入：** 补齐 ACP 的 `local_folder` 和 `project_reference`，复用普通模型的中性序列化，保留目录、文件身份和选区行列。既有测试先复现 `unsupported ACP input: local_folder`，修复后通过。
- **回归：** Core LocalAgent／ExternalMCP、SQLite 工具参数原位更新、上下文引用相关检查通过；Web 草稿、工具投影和审批共 103 项通过，类型检查通过。异步接纳后，原宿主测试改为等待真实会话／活跃 Turn 再取凭证，权限、取消和工具结果断言保留。API 测试需要本地监听，已在允许本地监听的环境通过。
- **现有 dev：** 使用原命令重建并重启同一实例。测试消息以无效思考档位触发真实 ACP 配置错误，52 毫秒返回 Turn，3 秒后失败，原用户消息仍在。随后直接从输入框发送另一条消息，发送后即观察到空输入框；Gemini 3.8 Flash／中在约 7 秒后回答旧消息中的 `JADE-8362`，未重试旧轮次、未重复告知代号、未调用工具。证据：`.codex-tmp/acp-review/failure-admission.json`、`failure-followup.json`（不提交）。

#### 2026-11-25 · 原生编程工具、审批本地化与停止显示

- **真实编程任务：** 现有 dev 的「ACP 代码显示验收」项目，Gemini 3.8 Flash／中使用原生 `read_file`、`write_file`、`edit_file`、`run_command` 修复配送费边界：新建回归测试先得到退出码 1，修复 `> 5000` 为 `>= 5000` 后 3 项测试通过、退出码 0。写入与命令均只批准本次。另测不存在文件，显示「读取文件／处理失败」，没有残留转圈；初次异常测试实际 Turn 使用 Opus，未计入 3.8 验收，显式设置 3.8 后重测通过。
- **统一展示：** 原生工具复用名称、图标和摘要注册表，覆盖 47 个已知名称；长路径摘要保留尾部文件名，完整参数仍可查看。此次真机覆盖编程、任务管理与失败／停止路径，其余名称通过自动化覆盖，不宣称全部原生工具都已实测。
- **审批本地化：** 工具标题与标准允许／拒绝选项接入全部 8 种语言。自定义选项保留自身范围说明，决策仍回传原 `optionId`。Agent 生成的标题与摘要放入可展开的原始数据，命令、目录及其他参数完整保留。现有 dev 审批卡片确认显示「运行命令」「允许此次」「拒绝此次」。
- **停止缺陷与修复：** agy 收到 `session/cancel` 后，将运行中的原生命令回报为 `failed`。进程已退出，但原 UI 错显示「存在错误」。Core 现在利用已有 `summaryKind` 记录宿主取消，保留原始回包；Web 显示「已取消」，此前真正失败的工具仍保留错误。重建并重启同一 dev 后复测：从 Pudding 点停止，Turn 为 cancelled，命令行及分组均显示已取消；测试 PID 已不存在，心跳停在第 15 秒，没有持续转圈。
- **校验与证据：** Web 审批、工具名称、结果投影与 i18n 共 83 项检查通过，类型检查通过；Core 现有真实 ACP 子进程测试覆盖无最终回包与失败回包两种取消路径。证据保存在忽略目录 `.codex-tmp/acp-code-display/`，含 `bugfix-result.json`、`failure-result.json`、`before-fix-stop-result.json`、`stop-result.json`，不提交原始日志。

#### 2026-11-25 · 自动交接与历史隔离

- 删除交接专用 409 和确认弹窗，正常发送即保存用户原文；自动摘录只进入 ACP 请求。
- 同目录的 ACP → API → ACP 复用原 ACP 会话，按最后确认 Turn 补齐中间历史；目录变化和明确不可恢复时才新建，排队轮次在执行时判断。
- 新建后配置失败仍保留用户消息和待补历史；认证、超时、取消等错误不触发自动重建。Prompt 执行期间失败不自动重发。
- 新建原因使用独立 Turn 字段和持久化 SSE（protocol 69），时间线只显示一行说明；没有预发送确认或重置按钮，八种语言同步。
- 自动化覆盖真实子进程 ACP 夹具和 SQLite：首次切入 API 历史、同目录切回、队列只新建一次、配置失败后补齐、恢复失效自动重建、认证失败后原会话续接、摘录上限与确认边界；前端覆盖实时事件、用户气泡不变和刷新后提示保留。
- 验证通过：Core `TestLocalAgent*`，完整 sqlitestore／api／event／acp 套件；Web input-flow-transcript／session-event-notifications／i18n-catalog 共 41 项，类型检查及两仓 diff 检查。
- 本次未重启现有 dev，尚未用真实 agy 复验这一新交接流程。

## 架构与执行约定

### 责任归属

| 层 | 职责 |
| --- | --- |
| Core | 发现并托管官方 CLI，管理 ACP 会话映射、配置、Turn、审批、SSE、历史和宿主 MCP 调用授权 |
| Electron | 复用桌面进程启动环境和官方安装／登录指引入口，维护桌面原生能力与现有 Widget MCP 服务 |
| Web | 通过现有 Core HTTP 与 SSE 展示双栏选择器、正文、工具、审批、交接摘要及状态 |

本地 Agent 的会话执行集中在 Core。UI 服务端快照沿用 TanStack Query，实时状态沿用现有事件处理，避免在多个窗口分别维护 ACP 会话。Core 契约变更按既有流程生成 Desktop 契约。

### 模型与输入

`ModelCatalogProfile` 承载展示目录，来源标识和模型 ID 确定调用路径。专用 Provider 标识可采用 `local_agent:antigravity`，具体命名在实施时确定。Core 对它按本地 Agent 解析，覆盖 `resolveModel`、`SessionUsage` 和 `AudioInputSupported` 的相关分支。上下文用量采用 ACP 可提供的数据，缺失时显示未知，压缩由 Antigravity 管理。自动标题、提交信息生成及系统任务使用各自适用的执行路径。

每次向 agy 查询模型目录时，Core 在空工作目录创建一个临时 ACP 会话。`session/new` 回包的 `configOptions` 中，`model` 列出可选模型，`thought_level` 给出当前模型的可选强度和选中值。其他模型的可选强度取自同一回包的 `models.availableModels`，默认强度由 agy 决定。三个 Orchestrator 预设在选择器中各占一项。读完即请求 `session/close`，再由后台按会话 ID 删除，失败会重试。整个查询只读取配置。[ACP 会话配置](https://agentclientprotocol.com/protocol/v1/session-config-options)

模型选择先保存到 Pudding，真实 ACP 配置在发送时确认。正在运行时保存后续消息的目标选择，当前 Turn 和已排队消息沿用各自配置快照。新建或恢复真实会话后，发出 `session/prompt` 前核对目标模型及思考强度，失败则该轮报错，不静默改用其他配置。[模型设置入口](../web/src/hooks/useSessionModelSettings.ts)

`Submit` 只做桌面来源、归属、幂等与配置快照等接纳检查，通过 `BeginTurn` 保存用户消息后立即返回。CLI 启动、真实会话创建或恢复、模型与思考强度确认都在该 Turn 内执行，必须在 `session/prompt` 前完成。前端收到接纳结果就清理本次草稿，不等待历史刷新；ACP 准备或调用失败标记失败轮次，消息不撤回，也不会覆盖用户新输入。只有接纳前的请求拒绝等情形保留草稿，交接不再阻塞发送。[输入框提交处理](../web/src/components/Composer.tsx) · [新对话提交处理](../web/src/components/DraftConversation.tsx)

自动标题先由首条消息生成临时标题。存在适用的 API 模型时再按辅助调用路径生成标题，零 API 配置是正常状态，保留临时标题即可。存储或真实调用故障仍按现有错误处理。首次生成提交信息时选择模型，选择保存在当前设备，同一项目的会话和仓库共用；独立会话单独保存。点铅笔使用已选模型，小箭头可更换模型。

运行中的普通发送仍进入队列，下一轮执行；「立即引导」或引导快捷键则向同一个 ACP 会话追加 `session/prompt`，继续归属当前 Pudding Turn。等待 ACP 原生审批时拒绝引导并提示先处理审批，队列消息或草稿保留；远程来源不能通过引导接口驱动本地 Agent。图片、音频和文本内容按实际会话协商能力发送；PDF 等无法内联的附件保留元数据和附件引用，引导 Agent 通过 Pudding 导出到 temp 后读取或转换，附件缺失仍报错。

### Turn 与宿主 MCP

每次正常提交创建一个 Turn，多次工具调用和运行中引导归在该轮。生命周期覆盖该轮的全部 `session/prompt` 请求：agy 接受引导时会提前结束旧请求，Pudding 等待追加请求完成后才收尾；工具更新、审批和宿主 MCP 始终挂在同一个 Turn，累计各请求的用量，停止会取消整个请求组。流式正文和思考通过 `turn.delta` 展示，工具进度通过 `turn.tool` 展示，并按规范消息格式保存部分结果和最终结果。

宿主模式 MCP 使用 Core 内存签发的连接级凭证，绑定 Pudding 会话与 ACP 宿主连接。Core 管理该连接的活跃 Turn，工具调用进入时固定所属轮次，后续执行、审批和结果使用该归属。外部邀请绑定继续使用自己的存储和交接规则。[现有 MCP 绑定契约](external-agent-mcp-design.md#为什么绑定要比-mcp-连接多一层)

取消时先关闭当前轮的新工具接纳，取消已接收工具和待决审批，等待原 `session/prompt` 的取消结果及工具收尾。完成后才执行下一轮。超时需要结束 CLI 进程时，吊销旧连接凭证，确认受影响任务与进程已结束后准备新连接。进程所有权须能界定取消影响范围，普通取消保留可恢复的 ACP 会话。[ACP 取消语义](https://agentclientprotocol.com/protocol/v1/prompt-turn)

宿主 MCP 目录按当前会话模式、项目规则、插件和权限提供业务工具，支持读取与刷新 Skill。每次执行仍使用 Core 的实际权限检查。

### 审批与工具记录

Antigravity 沿用输入框的三档会话审批。每轮开始时，Core 将会话当时的档位应用到 agy 原生工具，排队消息和继承父会话设置的子会话也走这条路径。运行中切档，Pudding 自带工具从下一次调用起使用新档位。输入框按钮显示当前选择，菜单说明两类工具各自的生效时间。

| Pudding 档位 | agy 的实际设置 |
| --- | --- |
| 请求批准（`ask`） | ACP `mode=default`，编辑和命令按 agy 本机权限规则处理 |
| 替我审批（`auto`） | ACP `mode=auto`，由 agy 判断是否请求审批 |
| 完全访问（`full`） | 当前会话的 agy 进程使用 `--dangerously-skip-permissions --sandbox=false` 和 `mode=default` |

进出完全访问时，Core 重启该会话的 agy 进程，使用已保存的 ACP 会话 ID 恢复上下文。同一档位的连续消息以及请求批准和替我审批之间的切换均复用进程。Pudding MCP 工具继续执行 Core 的审批规则。[agy 权限设置](https://antigravity.google/docs/agent-settings/)

2026-12-02 在现有 macOS dev 和 agy 1.5.21 上，用同一个会话跑了六轮。由 agy 原生 `run_command` 启动的系统探针，在 auto、full、再回到 auto 时分别报告沙箱开启、关闭、开启。完全访问下删除专用测试目录时收到 0 次审批请求。重建相同目录并切回 auto 后，同一命令先被沙箱拦下，接着收到 1 次沙箱外执行审批。拒绝后两个样本文件均保留。六轮的 ACP 会话 ID 相同，首次进入 full 和随后回到 auto 的回复均能说出第一轮的随机口令。普通文件创建在本次 auto 测试中被直接放行。

同版本另用原生 ACP 验证了运行中切档。在 `default` 下第一条命令等待审批时发送 `mode=auto`，收到确认后才批准第一条命令。同一轮的第二条命令仍弹审批，两条命令都报告沙箱关闭。反向从 `auto` 切到 `default` 时，同样在第二条命令前收到确认，两条命令均免审批且都在沙箱内运行。该版本接受会话配置更新，本轮的原生工具仍使用轮次开始时的权限。[ACP 会话配置](https://agentclientprotocol.com/protocol/session-config-options#setting-a-config-option)

Pudding 启动的 agy 通过当前对话的宿主 MCP 使用 `discover_tools` 查找工具与参数，使用 `run_tool` 执行。若 agy 同时从个人配置拉起 `puddingd mcp --home`，新版启动器在本地完成握手，返回空工具列表。单独启动的 agy 可通过邀请连接 Pudding 会话，再使用 `pudding_session_tools` 和 `pudding_session_call`。

Pudding 工具使用 Core 的审批流程。Antigravity 原生的 `session/request_permission` 转成现有审批栏可处理的待决请求，保留来源、操作内容和实际选项，用户决策后回传 `optionId`，停止时回传取消。[审批栏](../web/src/components/ComposerApprovalBar.tsx)

宿主 Pudding MCP 不重复询问 ACP 权限。Core 在当前托管连接、所属会话及活跃 Turn 均匹配时，精确识别本次生成的 `mcp_pudding_host_<id>_discover_tools`、`mcp_pudding_host_<id>_run_tool`，返回请求中实际提供的 `allow_once` 选项。这里信任官方 CLI 上报的工具标识来识别宿主入口；展示标题、近似名字或通用前缀不作为依据。这一步只省去入口确认，实际 MCP 请求仍须通过宿主凭证、Turn 和业务权限检查，修改、命令及其他需要批准的操作由 Core 决定。无活跃轮次、旧连接、原生工具或其他 MCP 不进入静默分支，不创建全局或长期授权。[ACP 工具与权限](https://agentclientprotocol.com/protocol/v1/tool-calls)

文件差异与撤销能力来自 Core。当前未获得可靠的单次调用对应关系，因此保留独立原始记录，在 UI 中将成功的宿主包装调用收进详情，主摘要展示实际业务工具；不依据近似名称、参数或时间把两次操作合并。Antigravity 原生操作保留自己的来源和输出。

### 历史与工作目录

Core 持久化 Pudding 会话、Agent 类型、ACP 会话 ID 和工作目录的映射，复用同一 ACP 会话处理后续消息。支持时优先 `session/resume`，需要 `session/load` 时识别历史回放，仅同步会话配置和状态，实时输出在恢复完成后继续接入。[ACP 会话恢复](https://agentclientprotocol.com/protocol/v1/session-setup)

Pudding 保留用户可见记录，Antigravity 管理自己的模型上下文和压缩。Core 记录最后得到 ACP 正常响应的 Turn，下一轮只补齐该边界之后的历史，包括中间切到 API 模型产生的消息。工作目录未变时切回 ACP 复用原会话；是否新建在实际执行时判断，排队消息不保存“强制新建”标记。

新上下文的确认边界从空开始，只有 `session/prompt` 正常返回后才推进；新建、恢复或配置成功本身不算已交付历史。用户原文和附件按正常发送落盘，交接摘录只加到 ACP prompt，不进入用户气泡，也不污染切回 API 后的历史。摘录最多取最近 12 个未确认 Turn，正文预算 24,000 字符，每轮最多 6,000、每条消息最多 2,500 字符；过滤思考，保留角色、消息 ID、工具结果和附件引用的可用片段，标明摘录可能省略并引导用历史工具查询。历史只作为背景，不指示自动重做旧操作。

恢复只在明确不可恢复时自动新建一次：CLI 没有恢复能力，或返回已识别的“会话不存在／已过期”协议错误。登录、传输、超时和取消错误仍让当前已接纳的 Turn 失败或取消，保留原映射；模型配置失败同样不冒充成功。开始 `session/prompt` 后不自动重建重发，避免重复执行工具。真正新建上下文时，在当前 Turn 保存 `localAgentContext.reason` 并发布 `turn.local_agent_context`，前端显示一行非阻塞说明，刷新后保留；恢复成功和普通切回不重复提示。[Antigravity 上下文管理](https://antigravity.google/docs/cli/commands/context)

| 场景 | 工作目录 |
| --- | --- |
| 绑定项目的开发会话 | 项目主目录，多根项目的其余授权目录通过 Pudding 工具访问 |
| 无项目目录的普通会话 | 专用空工作目录 |
| 读取模型清单的探测会话 | 专用空工作目录，生命周期随探测结束而释放 |

工作目录用于定位项目，原生工具访问范围由 Antigravity 的权限能力控制，Pudding MCP 操作由会话权限控制。目录变化时在实际执行的新 Turn 中自动建立 ACP 会话、带入近期历史并显示说明。

### 桌面与远程范围

首期由桌面端发起本地 Agent 对话。远程端可读已有历史，选择器沿用适用的普通模型目录，在 Antigravity 会话中提示回到桌面继续或选择其他模型。[客户端能力](../web/src/lib/clientCapabilities.tsx)

网关转发前清洗浏览器请求头，注入由网关确定的远程来源，Core 据此检查模型切换、提交、重试和排队请求。请求来源随排队保存，实际执行前再检查。本地 Agent 的目录与配置接口限桌面入口。验收覆盖手工构造请求、伪造头、已在桌面选好的 Antigravity 会话以及排队恢复。[远程网关](../electron/remote-access-gateway.cjs) · [路由策略](../electron/remote-access-policy.cjs)


### ACP 中途引导（2026-11-25）

本机 `agy 1.5.16`、Gemini 3.8 Flash 探针确认：[官方文档](https://antigravity.google/docs/ide/extensions/acp)所述运行中追加 `session/prompt` 可改变当前回答。一次 `/bin/sleep 8` 运行期间追加新标记，旧 RPC 随即返回 `end_turn`，8 秒后原命令成功结束，新 RPC 输出新标记后完成；命令没有重跑。等待 `session/request_permission` 回答时追加 prompt 则返回明确错误。

已接入直接和队列引导。回归用真实子进程协议夹具覆盖：旧 RPC 提前结束后 Turn 仍运行、连续引导及幂等、原工具只记录一次、各请求用量合并、引导后停止、待审批拒绝且消息保留、远程引导拒绝。Core ACP／Engine／API 相关回归、引导与会话测试的 race 检查、Web 类型检查及队列／错误文案／i18n 相关 38 项测试通过。现有 dev 已更新并完成 Gemini 3.8 Flash 界面验收：同一轮中两次点击「立即引导」，第一条在模型响应期间接纳；第二条在待审批时先显示提示并保留队列，批准后重试成功。最终同一 Turn 保存 3 条用户消息，`/bin/sleep 45` 只启动一次，所有工具结果正常，最终回复 `FINAL_STEER_785 0`，队列清空。此次模型端曾因 Google 接口连接重置／EOF 重试，恢复后正常完成；没有因此新增 Turn。
