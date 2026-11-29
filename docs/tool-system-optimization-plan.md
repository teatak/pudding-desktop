# Pudding 工具体系瘦身优化方案

> 创建日期：2026-11-24  
> 适用仓库：`pudding-core` + `pudding-desktop`（跨仓实施，产品待办与验收以本文档为准）

## 1. 背景与目标

在 2026-11-24 对 Pudding 原生工具集及外部 MCP 接入路径的源码盘点与实测中，主要存在三类影响上下文预算与模型选型效率的问题：

1. **部分工具 Schema 过重且描述与 Skill 重复**：内置工具合计超过 55 KB，`BrowserWait`、`ComputerUseApp`、`BrowserClick` 等单个定义超过 2 KB，大量异常恢复流程直接常驻在 tool description 中。
2. **重型 Skill 一次性整包注入**：例如加载 `widget-authoring`（即便是仅调用 `widget_list` / `widget_open` 打开已有小组件）就会把超过 27 KB 的全量开发手册一次性塞入上下文。
3. **同类原子工具偏碎片化**：浏览器多达 19 个工具、文件操作 10 个工具，在非懒加载客户端与长对话中增加 schema 占用与选型犹豫。

### 已完成的前置基线优化（2026-11-24）

以下外部 MCP 通道优化已落地并纳入基线：

- **外部 MCP `widget_*` 工具定义精简**（`pudding-desktop/electron/widget-mcp-server.cjs`、`web/src/mcp/widgetInteractionTools.ts`）：
  - `instructions.md`：`901 B` → `516 B`（-42.7%）
  - 10 个 `widget_*` 工具 schema：`10,015 B` → `7,044 B`（-2,971 B）
- **外部 MCP `projectInstructions` 按需延迟下发**（`pudding-core/internal/engine/external_context.go`、`external_turn.go`、`internal/api/external_agents.go`）：
  - `/agent-mcp/begin` 不再一次性返回根目录 `AGENTS.md` 全文，仅返回轻量的 `projectDirectories` 列表；仅在 `ModeCode` 下首次查询或调用 Code 工具、能力升级至 Code 或全量刷新（`q == ""`）时下发，并继续复用 `electron/session-mcp.cjs` 按绑定去重。

本计划用于继续解决**原生工具体量偏重**、**长 Skill 臃肿**与**工具形态碎片化**问题。

---

## 2. 现状实测基线

### 2.1 Builtin 工具定义体积（`pudding-core/internal/tool/builtin.go`）

按改造前单文件静态扫描中带能力标识的 56 个内置工具实测统计（`name + description + inputSchema`，不含其他文件中定义的子会话/动态插件工具）：

| 能力模式 | 工具数 | 总字节数 | 估算 Tokens（~4 B/token） |
| --- | ---: | ---: | ---: |
| `ModeChat` | 9 | 6,535 B | ~1,633 |
| `ModeCode` | 20 | 20,527 B | ~5,131 |
| `ModeWork` | 27 | 28,219 B | ~7,054 |
| **合计** | **56** | **55,281 B** | **~13,818** |

其中体积排名前 12 的单工具定义：

| 工具常量 | 模式 | 总字节 | `description` | `inputSchema` |
| --- | --- | ---: | ---: | ---: |
| `BrowserWait` | `ModeWork` | 2,710 B | 1,436 B | 1,263 B |
| `ComputerUseApp` | `ModeWork` | 2,306 B | 1,500 B | 792 B |
| `BrowserClick` | `ModeWork` | 2,175 B | 779 B | 1,384 B |
| `FileCopy` | `ModeCode` | 2,159 B | 767 B | 1,384 B |
| `FileList` | `ModeCode` | 2,145 B | 201 B | 1,936 B |
| `MediaRead` | `ModeChat` | 2,107 B | 956 B | 1,142 B |
| `BrowserObserve` | `ModeWork` | 1,902 B | 1,061 B | 827 B |
| `ComputerObserve` | `ModeWork` | 1,636 B | 501 B | 1,120 B |
| `BrowserDrag` | `ModeWork` | 1,527 B | 402 B | 1,114 B |
| `GitDiff` | `ModeCode` | 1,513 B | 405 B | 1,101 B |
| `BrowserType` | `ModeWork` | 1,429 B | 494 B | 924 B |
| `FileWrite` | `ModeCode` | 1,368 B | 342 B | 1,017 B |

### 2.2 改造前内置 Skill 体积分布

| 来源文件 | Skill / 插件 | 正文字节 | 估算 Tokens | 主要问题 |
| --- | --- | ---: | ---: | --- |
| `pudding-desktop/web/src/mcp/skills/widget-code/SKILL.md` | `widget-authoring` | 27,172 B | ~6,793 | 仅打开小组件也会全量注入创作、SDK、多端协作与排查手册 |
| `pudding-desktop/web/src/mcp/skills/widget-interaction/SKILL.md` | `widget-interaction` | 7,049 B | ~1,762 | 与运行时返回 `nextStep`、工具描述存在三处重复 |
| `pudding-core/internal/plugin/builtin.go` | `Computer Use` | 6,908 B | ~1,727 | 细节与工具错误指引重叠 |
| `pudding-core/internal/plugin/builtin.go` | `Browser` | 6,091 B | ~1,522 | 细节与 `BrowserWait` / `BrowserObserve` schema 描述重叠 |
| `pudding-core/internal/plugin/builtin_page.go` | `Page Authoring` | 4,753 B | ~1,188 | 局部编辑细节偏重，可精简索引化 |
| `pudding-core/internal/plugin/builtin.go` | `Subsessions` | 3,999 B | ~999 | 规则集中在系统正文 |
| `pudding-core/internal/plugin/builtin_web.go` | `Web Search & Fetch` | 2,323 B | ~580 | 体积较小，仅可顺带去重 |
| `pudding-core/internal/plugin/builtin_content.go` | `Sheet Authoring` | 1,451 B | ~362 | 体积适中 |
| `pudding-core/internal/plugin/builtin_content.go` | `Content Library` | 825 B | ~206 | 轻量标杆，适合承载通用打开类入口 |

---

## 3. 核心设计原则

1. **三层信息分工（常驻描述 / Schema 枚举 / 运行时 `nextStep`）**
   - 常驻说明优先写用途、选型和首次调用所需约束。补丁定位、命令验收和前台授权等关键约束按需保留，以真实会话清单计量。
   - 参数互斥与枚举约束尽量用 JSON Schema 原生字段（`enum`、简短 `property.description`）表达，不把完整示例塞进总描述。
   - 失败后的操作通过现有错误细节或 `nextStep` 提供。在可能重复提交、覆盖数据或切换焦点时，首次操作前仍说明边界。
2. **轻操作与重创作解耦，长 Skill 按需加载**
   - 查看、列表、打开已有资源不依赖重量级 authoring 插件，更不拉起开发指南。
   - 可独立使用的长篇专题按需加载，跨工具的常用工作流保留在默认指引中。

---

## 4. 分阶段实施计划

### P0：零破坏瘦身（Schema 与 Skill 压缩 + 小组件轻重解耦）

> 目标：不改动核心工具名称与协议行为，仅优化权限归属、Skill 拆分与描述文本；削减固定提示词开销，并单独记录模型完成率、轮次和实际 token。

#### P0.1 解耦小组件“列表/打开”与“源码创作”，拆分 `widget-code/SKILL.md`

- **轻量入口迁移**：
  - 将 `widget_list`（查询已安装/已保存小组件列表）与 `widget_open`（在当前会话中打开已有小组件）从 `widget-authoring` 解耦或提供轻量只读入口（结合 `pudding-core/internal/plugin/builtin_content.go` 的 `Content Library / artifact` 或 `web/src/mcp/widgetTools.ts`、`widgetSourceTools.ts`）。
  - 验证在“仅需打开或查看已有小组件”时，无需触发 `widget-authoring` 的全部创作指导即可工作。
- **拆解 27 KB `web/src/mcp/skills/widget-code/SKILL.md`**：
  - **主文档（目标 ≤ 2.5 KB / ~600 tokens）**：只保留核心工作环（`draft → edit → commit → inspect → activate → verify`）、关键 ID 对照表（`widget.id` / `targetID` / `revisionHash` / `draftHash` / `expectedStateVersion`）与专题索引。
  - **按需专题参考文档**（拆分至同目录子文件，仅在涉及对应能力时读取或引用）：
    1. 数据源与插件接口对接（`widget.json`、`sources` / `operations`、`useQuery` / `useAction`）
    2. 多参与者实时协作与通知（`interaction.connect` / `notify` / `pause` / `onResume`）
    3. 宿主权限与原生能力（`clipboard`、`notifications`、`exportFile`、`links`）
    4. 构建检查与错误状态恢复（原第 13 节故障对照表）

#### P0.2 压缩内置工具描述与内置 Skill 冗余（`pudding-core` + `pudding-desktop`）

- **工具定义瘦身（`pudding-core/internal/tool/builtin.go`）**：
  - 重点重写 Top 12 超大定义（优先处理 `BrowserWait`、`ComputerUseApp`、`BrowserClick`、`FileCopy`、`FileList`、`MediaRead`、`BrowserObserve`、`ComputerObserve`），将其中长段边界说明移至各执行分支返回错误时的 `nextStep`。
  - 对 `FileList`（schema 1,936 B）、`FileCopy`（1,384 B）、`BrowserClick`（1,384 B）等合并复用公共参数描述，裁剪同义重复示例。
  - **硬约束**：必须完整保留 [工具与提示词改进清单](https://github.com/teatak/pudding-core/blob/main/docs/tool-prompt-improvements.md) 中已验证有效的关键指令（例如 `builtin_set_turn_topic` 的当轮必调约束、优先使用 `observe` 返回 ref 而非盲目截图等）。
- **内置 Skill 瘦身**：
  - 梳理 `internal/plugin/builtin.go`（`Computer Use`、`Browser`、`Subsessions`）、`builtin_page.go`（`Page Authoring`）与 `web/src/mcp/skills/widget-interaction/SKILL.md`，剔除与 tool schema 完全重复的段落，保留跨工具协作顺序、安全边界与不可违反硬规则。

#### P0 本地验收记录（2026-11-24）

同一组会话夹具，通过 Core 引擎生成可用工具清单，累计 UTF-8 的工具名、描述与输入 schema。工具数前后一致。单文件全部工具相加的静态盘点只用于定位热点。

| 场景 | 工具数 | 改造前 | 改造后 | 降幅 |
| --- | ---: | ---: | ---: | ---: |
| Chat | 11 | 13,998 B | 13,226 B | 5.5% |
| Code | 36 | 54,336 B | 42,263 B | 22.2% |
| Work 加载 Browser | 31 | 34,666 B | 29,802 B | 14.0% |

- Code 中 `builtin_file_patch` 从 6,242 B 降至 3,001 B，`builtin_command_run` 从 5,610 B 降至 2,255 B。
- 小组件创作默认正文从 27,172 B 降至 1,875 B。通过 `builtin_plugin_load` 的 `skill_id` 按需选择数据、协作、宿主或诊断专题。交互指引从 7,049 B 降至 2,035 B。
- 桌面 stdio MCP 使用临时绑定。在 Chat 下加载交互插件，列出并打开已有小组件，读取控件并写入输入框。已提交但未启用的版本保留只读预览，不能取得交互 targetID。在单独的 Code 会话分别读取四个创作专题。
- 同一模型 `deepseek-flash` 对分页修复任务前后各跑三次。外部验证均为 3/3 通过，工具报错均为 0；整个任务完成数从 1/3 到 3/3，基线有两次停在审批。每任务未缓存输入 token 中位数从 18,268 到 16,143，总输入中位数从 198,252 到 205,984，模型请求中位数从 8 到 9。这个样本不足以推出整项任务的总 token 下降或模型选型普遍改善。
- 同一模型在隔离桌面使用前后两个 daemon 各跑一次浏览器表单和显式切换话题。表单两次均选对“下午”、只提交一次，读对提交后生成的随机回执。调用从 7 次到 6 次，修改后直接从页面读回结果。话题两次均在当轮成功调用 `builtin_set_turn_topic`。两项均无工具错误。
- 后续合并按相同任务比较完成率、报错、重试、轮次和实际输入 token。本轮未观察到足以支持合并的工具误选，P1 保留为候选。

#### Go 评测环境复测（2026-11-24）

同一个无外部依赖的 Go 测试项目，通过现有桌面 dev 的 stdio MCP 首次执行 `go test ./...` 即通过，Go 为 1.26.2，`GOROOT=/usr/local/go`。原评测入口通过 `go run` 启动，命令工具找到的 Go 同为 1.26.2，但继承了 Core 构建工具链 1.26.6 的 `GOROOT`，首次编译失败。改为先构建再独立启动评测程序，并复用已打开桌面的凭据加密服务后，标准 `make agent-eval` 取到与 dev 一致的 Go 环境，首次验证通过。

下表使用 P0 精简后的工具、同一个 `pagination-boundary` 任务和 Buzz 的 `deepseek-flash`。修复前后各跑三次，均只修改 `pagination.go`，最终独立验收均为 3/3 通过。修复前三次都需要排查 Go 环境，修复后三次都用一条命令完成格式检查、`go vet` 和 `go test`。

| 每次分页任务的中位数 | 评测环境修复前 | 修复后 |
| --- | ---: | ---: |
| 模型请求轮次 | 9 | 6 |
| 工具调用次数 | 11 | 7 |
| 输入 token（含缓存） | 205,984 | 128,291 |
| 其中未缓存输入 token | 16,143 | 13,987 |
| 输出 token | 2,768 | 1,473 |

这组数字衡量分页任务在评测环境修复前后的差异。单独评估工具说明精简的收益，需要在修好的环境里重跑精简前的版本。

---

### P1：工具形态收敛（合并同族碎片工具，Eval 驱动）

> 目标：进一步减少工具总数与相似工具间的选型犹豫（例如浏览器 19 个工具、文件 10 个工具），降低模型决策负担。该阶段直接变更工具名与调用分布，**必须以 `agent-eval` 对照实测通过为前提，不可盲目删减**。

#### 候选合并清单（待 Eval 验证）

1. **浏览器工具群（19 个 → 目标 ~10 个）**
   - 将低频导航控制 `builtin_browser_back`、`builtin_browser_forward`、`builtin_browser_reload`、`builtin_browser_close` 合并为 `builtin_browser_navigate(action, tabID?, windowID?)`。
   - 评估将 `builtin_browser_hover` / `builtin_browser_press_key` 与高频交互归组（保留 `open / observe / screenshot / click / type / select / wait / scroll` 为独立高频工具，避免大枚举参数导致误传）。
2. **文件工具群**
   - 评估将 `builtin_file_read` 与 `builtin_file_slice` 合并为统一读取入口（支持可选行范围与二进制/文本分片预览），减少模型在“该调 read 还是 slice”之间的二选一纠结。
   - 评估将 `builtin_file_move` / `builtin_file_copy` / `builtin_file_delete` 合并为 `builtin_file_manage(action, ...)`（保留各自独立审批与路径安全校验）。
3. **Git 工具群**
   - 评估将 `builtin_git_stage` / `builtin_git_unstage` 合并为 `builtin_git_stage(paths, reset?)`。

#### 工具合并与验收范围

- 工具合并后只提供当前名称和 schema。旧外部聊天调用旧工具名不做兼容或验收。
- **历史消息显示保真**：在 `pudding-desktop` 工具显示注册表中保留被合并工具的历史显示映射，确保历史对话 transcript 的图标与本地化名称不降级。
- **退出/回退红线**：如 `agent-eval` 实测显示某个合并导致参数报错率上升或总轮次增加，则保留该组拆分形态，不做“为了工具数好看”的形式主义合并。

---

## 5. 跨仓协作流程与总验收表

### 5.1 跨仓开发约束

- 修改 `pudding-core/internal/tool/`、`internal/plugin/` 或 `contracts/` 后，桌面端联调须通过 `PUDDING_CORE_DIR=/Users/developer/workspace/github.com/teatak/pudding-core` 运行，并按 [Core 文档](./releasing.md) / `scripts/core-dependency.cjs` 流程同步生成 `web/contracts/`（不手改生成文件）。
- 新增或改名工具时，须同步更新 `pudding-desktop` transcript 显示名、图标与 `electron/locales.json` 登记的全部 8 种语言词条。

### 5.2 分阶段验收总表

| 阶段 | 范围 | 核心交付物 | 量化验收标准 |
| --- | --- | --- | --- |
| **前置基线（已完成）** | 外部 MCP + Core | 精简 `widget_*` 外部定义；`projectInstructions` 延迟下发 | 外部 `widget_*` schema 降至 7,044 B；非 Code 首轮不注入 `AGENTS.md` |
| **P0（优先执行）** | Schema / Skill 瘦身 | `widget-code` 拆分 + 轻重解耦；Top 12 工具压缩；按需给出恢复提示 | 各会话模式的实际清单缩小、受影响测试通过；真实模型用量单独记录 |
| **P1（Eval 前置）** | 工具收敛 | 浏览器 / 文件 / Git 候选合并与历史记录展示 | `agent-eval` 实测总 token 下降且参数错误率/总轮次持平或更优后再合并 |

### 5.3 非目标边界

- 不为了形式上的工具数量最小化而牺牲已有细粒度安全边界（目录授权、命令审批、Browser/Computer Use 独立风控保持不变）。
- 不顺手改写 `internal/store/` 核心表结构或与本计划无关的会话渲染布局。
