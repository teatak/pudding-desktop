# 规划与执行分工设计（主会话 + 绑定执行子会话）

- 日期：2026-12-05
- 状态：设计草案
- 涉及仓库：`pudding-core`、`pudding-desktop`

---

## 一、背景与设计目标

在复杂编程与多步工具任务中，单个强模型从头写代码、反复跑构建与修测试既慢又贵；而直接套用传统硬锁只读的 Plan 模式或同会话切模型方案，又会带来三类典型问题：

1. **同会话切模型打穿 Prompt Cache**：规划模型与执行模型共用同一条上下文时，切换模型会使上百 K 上下文的缓存前缀瞬间失效，首轮成本与延迟陡增，同时面临跨厂商推理态（thinking/reasoning signature）无法透传的问题。
2. **硬锁主模型写权限拖慢小改动**：仅改一两处已知代码或几行样式时，强制禁止主模型编辑并走“写计划 → 确认/切模型 → 重读 → 再修改”，反而放大交互与 token 开销。
3. **重活污染主上下文**：批量修测试、长命令输出和多次局部试错如果全部留在主会话历史中，会迅速挤占规划模型的有效工作集。

### 设计目标

- **自主软分工**：保留主会话的完整读写工具与自主决策权，由规划模型根据任务体量在“自己顺手直改”与“委派执行子会话”间动态路由，不增加硬锁开关。
- **双会话独立 Prompt Cache**：主会话（规划模型）与绑定执行子会话（执行模型）各自维护独立上下文与 `ProviderState`，互不打穿缓存，天然支持跨厂商模型混搭。
- **两层完成检查闭环**：执行子会话改完后必跑编译、typecheck 或定向测试等硬检查，结束后返回客观结构化回执供主模型轻量终审收口，避免无意义的重读全量文件。
- **务实的改动追踪与极简界面**：原生 API 执行器复用 `turn_file_changes` 产生净 diff 回流，不做高成本的共享目录全量文件系统归属追踪；界面零新增顶层控件，执行过程原地融入主对话流。

### 明确的非目标（Non-Goals）

- **不设 `/plan` 硬锁只读模式开关**：不在输入框增加新的模式锁定按钮，不剥夺主模型的读写能力。
- **不做共享目录黑魔法追踪**：不引入 `git worktree` 会话隔离、`git write-tree` 临时对象快照、OS 级写拦截或强绑 Git 的全量单会话文件归属追踪。
- **不取代显式 `subagent` 多任务协作插件**：多子任务并行调研或独立分身继续使用 `builtin_subagent_*`；本方案专注“主会话与单个专属执行子会话的一体化分工”。
- **不在输入框增加新顶层控件**：不堆叠第二枚模型选择器或专属开关按钮。

---

## 二、总体架构与工作流

主会话始终由用户选定的主模型（规划模型）驱动。配置执行模型后，主会话在代码能力下可调用专属工具 `builtin_execute_plan`，按需懒创建并复用唯一绑定的执行子会话（`role = "executor"`）。

```mermaid
sequenceDiagram
    participant U as "用户"
    participant M as "主会话 (规划模型)"
    participant T as "主会话读写工具"
    participant E as "绑定执行子会话 (执行模型)"
    participant H as "硬检查命令 (构建/测试)"

    U->>M: 提出需求

    alt "1. 明确小改动 (1-2处已知位置)"
        M->>T: 直接读/改文件并完成必要检查
        T-->>M: 修改结果
        M-->>U: 直接回复最终结果
    else "2. 多文件改动 / 批量测试 / 反复排错"
        M->>M: 只读调研并制定自包含 plan
        M->>E: 调用 builtin_execute_plan(summary, plan)
        E->>E: 按计划改动代码并执行自检
        E->>H: 运行编译 / typecheck / 定向测试
        H-->>E: 真实退出状态与日志
        alt "检查通过"
            E-->>M: 结构化回执(completed, verification, fileChanges, usage)
            M->>M: 按回执轻量终审(必要时抽查 diff)
            M-->>U: 汇总结果并回复
        else "前提不符 / 连败超限"
            E-->>M: 结构化回执(blocked, blocker, 失败证据)
            M->>M: 重判方案 / 自己兜底或向用户确认
            M-->>U: 说明情况或继续执行下一步
        end
    end
```

### 与显式 `subagent` 协作插件的定位对比

| 维度 | 显式协作子会话（`subagent`） | 绑定执行子会话（`executor`） |
| --- | --- | --- |
| 产品定位 | 并行调研、分拆独立子任务 | 单一主任务的规划与执行降本提速分工 |
| 数量与配额 | 每父轮最多新建 3 个，累计上限 24 个（`internal/store/collaboration.go`） | 每个主会话至多绑定 1 个，不占用 `SubtaskDispatchLimit` / `SubagentTotalLimit` |
| 上下文管理 | 模型显式调用 `dispatch` / `send` / `reset` / `wait` | 单次同步工具 `builtin_execute_plan` 自动调度，按规则自动复用或重置 |
| UI 呈现 | 右侧工作区与侧栏展示独立子任务卡片 | 隐藏子任务入口；正文复用 1 行披露条原地展开，diff 与审批并入主对话 |
| 用量口径 | 子任务有独立用量记录 | 消耗自动并入主会话当轮 `turn_usage` 与 `session_usage` 累计账 |

---

## 三、Core 数据模型与生命周期（`pudding-core`）

### 1. 执行模型配置与继承优先级

区分**全局默认配置**与**单对话覆盖**，采用同一套三元组描述模型选择：

- **全局默认（`settings` 表）**：新增三项配置键：
  - `execution_model_provider`（默认空，代表关闭）
  - `execution_model_id`（默认空）
  - `execution_model_reasoning_effort`（可选，默认空）
- **单对话覆盖（`sessions` 表）**：在 `sessions` 与 `Session` 结构新增可选字段（如 `execution_model_mode`: `inherit | custom | disabled`，以及 `execution_provider`、`execution_model`、`execution_reasoning_effort`）：
  - `inherit`（默认）：跟随全局设置；
  - `custom`：当前对话显式指定独立执行模型；
  - `disabled`：当前对话强制关闭执行委派，即使全局有配置也不透出执行器。

> 模型解析复用现有 `internal/engine/subtask_model.go` 的选型校验逻辑；当全局或会话指定的执行模型已被删除、停用或当前不可用时，解析阶段降级为“未配置执行器”（不向主模型暴露 `builtin_execute_plan`）。

### 2. 子会话关系与存储约束

复用 `internal/store/schema.sql` 中既有的 `session_children` 表，增加角色字段区分内部执行器：

- `session_children.role TEXT NOT NULL DEFAULT 'subagent'`（取值 `'subagent'` | `'executor'`）。
- **唯一性约束**：`CREATE UNIQUE INDEX session_children_one_executor ON session_children(parent_session_id) WHERE role = 'executor'`，保证每个主会话至多绑定 1 个活跃执行子会话。
- **配额隔离与联动清理**：
  - `ListChildSessions`、配额计数（`SubtaskDispatchLimit` / `SubagentTotalLimit`）默认排除 `role = 'executor'`（或由查询参数显式控制），避免挤压正常的协作子任务额度。
  - 外键 `ON DELETE CASCADE` / 父子归档清理链与普通子会话一致，主会话归档、过期清理或删除时联动释放执行子会话及其附件资源。

### 3. 懒创建、复用与 Reset 策略

- **懒创建**：仅在主会话首次调用 `builtin_execute_plan` 时创建绑定 `executor` 子会话；小改对话全程不产生子会话开销。
- **同轮/跨轮复用**：子会话保留自身精炼后的独立历史与 Prompt Cache，适合围绕同一模块连续几步修改与复测。
- **自动 Reset 条件**（复用 `internal/engine/subagent_reset.go` 能力）：
  1. 调用方显式传入 `reset_context = true`（例如同一主对话切到完全无关的新任务）；
  2. 执行模型配置变更（切换了 `provider` / `model`）；
  3. 主会话授权目录或关键权限发生收缩/变更；
  4. 执行子会话上下文使用量达到自动压缩/重置阈值（按独立会话预算判断）。

### 4. 权限、防递归与生命周期联动

- **权限继承**：`executor` 继承主会话的 `ProjectID`、授权目录（`DirectoryGrants`）、`ActiveMode`、`ApprovalMode` 与已加载的非协作类插件；但**显式禁止加载 `subagent` 插件，也不注入 `builtin_execute_plan`**，彻底防止递归委派。
- **取消与进程清理**：主会话本轮被用户取消、中断或停机时，级联取消正在运行中的 `executor` 轮次，并回收其前台及未分离的关联命令进程（参考 `StopCollaboration` 的进程清理模式）。

---

## 四、工具契约与提示词分工（`pudding-core`）

### 1. `builtin_execute_plan` 工具可见边界

同时满足以下条件时，引擎才将该工具注入主会话的当前工具列表：

1. 当前会话不是子会话（`ParentSessionID == ""`）；
2. 当前会话支持常规工具循环与项目/代码能力（`ModeCode`）；
3. 有效执行模型配置非空且当前可用（不等于已禁用）。

> **首版作用域约定**：首版聚焦 Pudding 原生 API 主会话；本地 Agent 会话（Antigravity / Codex）本身已有外置 CLI 工具循环与上下文体系，首版默认不向其 MCP 网关再套一层 `builtin_execute_plan`，后续如需联动再按 MCP 工具形态独立评估。

### 2. 工具入参与结构化回执 Schema

`builtin_execute_plan` 为**同步阻塞型单步工具**：调用后在后端驱动绑定 `executor` 完成一轮执行与自检，再把客观回执返还主模型。

#### 入参 Schema

```json
{
  "type": "object",
  "properties": {
    "summary": {
      "type": "string",
      "minLength": 1,
      "maxLength": 120,
      "description": "面向界面展示的一句话执行任务概述（与用户当前语言一致）。"
    },
    "plan": {
      "type": "string",
      "minLength": 1,
      "description": "自包含的执行方案：目标文件路径、精确修改要求、预期行为及完成后必跑的验证命令/测试范围。"
    },
    "reset_context": {
      "type": "boolean",
      "description": "是否先清空执行子会话历史再执行；切到全新任务或上下文已过时应设为 true。"
    }
  },
  "required": ["summary", "plan"],
  "additionalProperties": false
}
```

#### 返回回执结构（工具结果 `content` JSON）

```json
{
  "status": "completed",
  "summary": "执行子会话完成说明或阻塞原因",
  "verification": [
    {
      "command": "node ../scripts/web-build.cjs --typecheck",
      "status": "passed",
      "exitCode": 0
    }
  ],
  "fileChanges": {
    "source": "turn_file_changes",
    "partialWarning": false,
    "files": [
      { "path": "web/src/styles.css", "kind": "modified", "additions": 4, "deletions": 2 }
    ],
    "diff": "--- a/web/src/styles.css\n..."
  },
  "executorUsage": {
    "inputTokens": 12800,
    "outputTokens": 1450
  }
}
```

- `status` 枚举：`completed`（按计划完成并通过自检）、`blocked`（前提不符 / 连败退回 / 超出范围）、`failed`（执行期运行异常）、`cancelled`（用户取消）。

### 3. 提示词分工原则

- **主会话规划模型提示词要点**（仅在 `builtin_execute_plan` 可用时追加）：
  1. **自主决策尺子**：仅涉及 1–2 处已知位置的简单修改（如改几行样式、修单一小错）直接自己完成，不绕远路；涉及多文件改动、批量补测试、大块代码搬迁或反复编译排错的重活，优先调用 `builtin_execute_plan`。
  2. **计划必须自包含**：`executor` 看不到主会话完整历史与截图，`plan` 须给足绝对路径/明确位置、约束细节及验收检查命令。
  3. **终审收口原则**：收到 `status = "completed"` 且回执中的 `fileChanges` 与 `verification` 明确达标时，直接简洁回复用户，不机械重读全部文件；仅在有疑点、`partialWarning = true` 或 `blocked` 时按需抽读确认或调整方案。
- **执行子会话系统提示词要点**：
  1. **严守计划范围**：严格按 `plan` 实施修改与验证，不擅自重构无关代码或扩写未要求的功能。
  2. **强制完成硬检查**：修改后必须运行 `plan` 指定的（或仓库最小的）编译/typecheck/测试命令，失败先自主分析修复；同一根因或整体重试超过上限（如连续失败 2 次）立即停止。
  3. **遇阻即刻退回**：发现计划假设与真实源码不符、缺少权限或超出边界时，立刻中止并输出带实测报错/文件路径的结构化退回原因，交回规划模型决策。

---

## 五、改动追踪边界与完成检查闭环

### 1. 两层完成检查闭环

```text
主模型制定 plan（含验证范围）
  └─▶ 执行子会话动手修改 + 必跑硬检查（编译 / typecheck / 定向测试）
        ├─ 若报错：先按重试上限自修；修不动携带完整诊断退回主模型
        └─ 若通过：引擎打包回执返回主模型
              └─▶ 主模型终审（核对改动面 + 检查结果，直接收口或按需抽查）
```

通过把机械排错循环锁在执行子会话内，主会话只消费高度浓缩的结果与真实命令退出状态，兼顾交付质量与主上下文纯净度。

### 2. 改动追踪的务实边界

- **原生 API 执行器（主力路径）**：直接复用 Core 现成的 `turn_file_changes`（由 `internal/tool/code_changes.go` 的 `trackCodeFileChanges` 在每次内置文件与声明了 `mutation_paths` 的工具执行时记录）。子会话结束后，引擎自动从中提取本次净变动文件列表与受字符预算约束的 unified diff 放入 `fileChanges` 回流主会话；超预算部分截断并标注提示按需抽读。回流后的 diff 随后几轮可由现有的工具结果冷却机制（tool result cooling）自动回收，不长期挤占主上下文。
- **不完美但有意识接受的边界**：
  - 在多会话、人工编辑器并发修改同一工作目录的前提下，文件系统无法以低成本 100% 区分“未声明的 shell 副作用改动究竟是谁写入的”；
  - 因此**主动放弃**引入共享目录 `git worktree`、临时 `git write-tree` 或重型磁盘扫描；
  - 若执行过程中确实调用了未声明 `mutation_paths` 的命令写入文件，在回执中设置 `partialWarning = true` 并附上执行模型自述改动路径，由主模型按需调用 `git_diff` / `file_read` 核对即可。

---

## 六、用量统计与上下文口径（`pudding-core` + `contracts/api.ts`）

严格延续当前 `SessionUsageInfo` 将“当前上下文实测/预估”与“轮次/会话累计消耗”解耦的设计：

1. **顶部「已用上下文」与「下次预估」仅计算主会话**：
   - `ContextUsedTokens`、`ContextEstimatedTokens` 始终只反映主会话（规划模型）自身的上下文窗口压力；执行子会话在独立窗口中运行并独立复用/重置，不与主会话相加或混淆。
2. **执行子会话费用并入主会话「上轮合计」与「对话累计」**：
   - 底层架构可参照已验证过的 `AccountingOnly: true`（`internal/store/store.go` 的 `UsageRecordInput`）策略并做细微区分：
     - `executor` 每次模型流在**自身会话记录**写入全球小时 `usage` 统计及子会话自身的 `session_usage`（确保全局小时统计只记一次、不重复加倍）；
     - 同步将其 Token 消耗以“仅计入主会话轮次与会话累计”的方式累加到主会话的 `turn_usage`（绑定主会话当前 `TurnID`）和 `session_usage` 的 `cumulative_*` 列及 `request_count`；
     - **严禁覆盖**主会话 `session_usage.last_*` 正常请求快照与 `last_estimated_input_tokens`，保证主会话的上下文实测和输入校准系数（`inputCalibrationFactor`）不被污染。
3. **跨仓契约扩展**：
   - 仅当需要向前端返回明细（例如在轮次用量或工具详情里按需展示）时，才考虑在 `contracts/api.ts` 做可选字段增量扩展；默认直接复用现成 `lastTurnUsage` 与 `cumulative*` 字段即可在前端准确展示“上轮合计 = 规划 + 执行总花销”。

---

## 七、Desktop 极简界面设计（`pudding-desktop`）

延续“零新增顶层控件、全部复用现有组件”的极简路线，控制改动集中在 3 个交互点：

### 1. 执行模型选择：收进弹窗底栏与设置页

- **输入框保持零变化**：消息输入框底部工具栏不新增任何按钮或第二枚模型药丸，触发按钮仍只显示主模型（可在按钮悬停提示 Tooltip 中顺带附带一行当前的执行模型名）。
- **弹窗内复用选择器**（[ModelReasoningPicker.tsx](file:///Users/yanggang/workspace/github.com/teatak/pudding-desktop/web/src/components/ModelReasoningPicker.tsx)）：
  - 在弹窗底部增加一条单行状态/切换栏：`执行模型：跟随默认 (Flash)` 或 `执行模型：已关闭`；
  - 点击该行时，在**同一个 Popover 容器内**切换为选择“执行模型”视图，直接复用现有的左侧渠道栏（`selectableProfiles`）与 `ProfileModels` 列表组件（顶部额外提供「跟随全局」「仅本对话关闭」选项），选完即切回主面板，不新增二级弹窗。
- **全局默认值入口**：在设置页对应模型配置区块（或常规设置）提供全局默认「执行模型」下拉/选择器，默认「关闭」。

### 2. 正文一体化呈现：复用 1 行 `TranscriptDisclosure`

在 [TurnParts.tsx](file:///Users/yanggang/workspace/github.com/teatak/pudding-desktop/web/src/components/transcript/TurnParts.tsx) 中将 `builtin_execute_plan` 映射为与 `ANTIGRAVITY_EXIT_PLAN_MODE` 一致的披露交互：

- **默认收起态（仅占 1 行）**：
  - 运行中：标题复用现有光扫高亮（`shimmerTitle`），摘要动态跟随执行子会话最新步骤（例如 `Gemini Flash 执行中 · 正在运行 typecheck`）；
  - 完成后：静默收敛为 1 行完成态（例如 `已由 Gemini Flash 执行 · 修改 2 个文件`；若退回或取消则明确标出状态与原因）。
- **点开展开态**：
  - 上半区：复用现有 `antigravityPlanMarkdown` 的 Markdown 区块样式渲染传入的 `plan` 与最终结果摘要；
  - 下半区：按轻量化紧凑列表展示执行子会话期间产生的工具活动摘要及硬检查命令结果，保持当前轮主视角不断流。
- **图标与文案**：在 [toolPresentation.ts](file:///Users/yanggang/workspace/github.com/teatak/pudding-desktop/web/src/lib/toolPresentation.ts) 登记显示名与图标，并为 `electron/locales.json` 登记的所有语言同步补齐对应词条。

### 3. 隐形绑定与审批 / Diff 归并

- **工作区与侧栏过滤**：列表查询及前端渲染过滤 `role === "executor"` 的子会话，不在右侧工作区产物栏生成“子任务”卡片，也不允许用户误点进空壳子对话。
- **审批原地弹出**：执行子会话触发权限确认或用户输入请求时，沿用现有父子透传链，原地渲染在主对话输入框上方的 `ComposerApprovalBar` 中。
- **Turn Diff 归并**：主会话当轮文件变更视图自动合并该轮关联 `executor` 产出的 `turn_file_changes`，用户在一个位置即可总览与一键撤销本次全部代码改动。
- **上下文弹窗**：[ContextUsageRing.tsx](file:///Users/yanggang/workspace/github.com/teatak/pudding-desktop/web/src/components/ContextUsageRing.tsx) 无需改造核心结构，直接按已有逻辑呈现“上方主会话占用、下方含执行器的轮次/对话合计”。

---

## 八、边界场景与分阶段实施计划

### 关键边界场景处理

| 边界场景 | 预期行为 |
| --- | --- |
| 配置的执行模型被删除或配额失效 | 解析回退为无可用执行器，主模型不注入 `builtin_execute_plan`，主对话不受影响 |
| 执行进行中用户点击取消，或有新消息排队/插话 | 立即取消执行子会话当前运行并清理关联命令进程，工具回执标记 `cancelled` 或直接中止主轮 |
| 执行子会话内部触发审批且用户拒绝 | `executor` 应遵循拒绝原则（Honor a denied operation），不得绕路重试，直接带 `blocked` 退回主模型 |
| 主模型与配置的执行模型完全相同 | 允许继续用独立上下文/缓存隔离噪音；若检测到主模型和执行模型一致且无需分流，可在提示词侧倾向自己直做 |
| 用户中途手动修改了主会话切换目录 | 下次触发执行时检测到授权目录集合不一致，自动对 `executor` 执行一次上下文 Reset 并同步最新规则 |

### 分阶段实施路线

#### Phase 1：Core 引擎闭环与用量并账（`pudding-core`）
1. Store 与迁移：为 `settings`、`sessions` 增加执行模型配置字段；为 `session_children` 增加 `role` 与唯一 `executor` 索引，隔离常规子任务计数与列表。
2. 引擎与工具：实现 `builtin_execute_plan` 注册与执行器生命周期管理（懒创建、权限隔离、自动 Reset、取消级联），复用 `turn_file_changes` 拼装结构化回执与限长 diff。
3. 用量并账：打通子会话消耗并入主会话 `turn_usage` / 累计统计（不动主会话上下文快照与全局小时统计重复累加）。
4. 单元测试与回归测试：覆盖工具可用性条件、禁用递归调用、完成/退回/取消流、diff 截断及用量与隔离校准测试。

#### Phase 2：Desktop 极简 UI 接入（`pudding-desktop`）
1. 同步生成 `web/contracts/`，新增全局设置及 `ModelReasoningPicker` 底栏“执行模型”单行入口与同弹窗选择视图。
2. 在 `TurnParts` 接入 `builtin_execute_plan` 的 1 行折叠披露条（运行态光扫实时进度 + 展开计划与验证详情），补齐 `toolPresentation` 与多语言文案。
3. 隐形过滤工作区 `executor` 子任务卡片，打通主轮 Turn Diff 归并；补齐前端组件测试与 typecheck。

#### Phase 3：提示词调优与成本/缓存实测
1. 围绕“小改动不绕远路 vs 多文件重活主动委派”的路由准确率调整主模型与执行器提示词。
2. 在典型“1–2 处小修改”和“跨 5 文件 + 跑测试排错”真实样本上对比双会话策略与单模型基线的首轮缓存命中率、端到端耗时与总 Token 成本。
