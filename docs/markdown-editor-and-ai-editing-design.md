# Markdown 编辑器选型与 AI 局部编辑设计

当前状态（2026-10-19）：Studio Page 与项目 Markdown 已统一使用 Milkdown Crepe，项目继续直接读写文件，保留 Monaco 源码模式。当前实现与验证入口见 [Crepe 实现说明](features/studio-crepe.md)。以下 Tiptap 选型和阶段记录保留为早期设计；项目文件范围租约仍属后续工作。

目标是为 Studio 笔记和项目 Markdown 提供块式编辑、选区菜单，以及可见、可撤销的 AI 局部修改。交互参考 Tiptap 的 Agent editor；正文继续以 Markdown 保存，项目源码模式保留 Monaco，会话消息渲染继续独立维护。

## 选型结论

采用 **Tiptap + Pudding 自有业务扩展 + Core 编辑协议**。Milkdown/Crepe 仅保留选型记录；不另行引入 CodeMirror 替换已有 Monaco，也不从零开发编辑器内核。

这一判断主要来自 React 集成、业务 UI 定制和后续 AI 编辑能力的组合需求。只要求尽快得到完整的 Markdown 块式编辑器时，Crepe 更直接；需要持续加入选区操作、状态标记、自定义节点和审阅交互时，Tiptap 的扩展方式更贴合本项目。

### 社区规模与工程成熟度

2026-10-15 查阅的 GitHub 页面显示，[Tiptap](https://github.com/ueberdosis/tiptap) 约 3.87 万 Star，[Milkdown](https://github.com/Milkdown/milkdown) 约 1.20 万。Star 是社区关注度的信号，可以作为生态评估的加分项；无法直接证明输入法稳定性、缺陷修复速度、Markdown 保真或维护承诺。两者产品范围不同，通用富文本框架与 Markdown 专用方案的累计关注量也不能直接换算成质量差距。

Tiptap 的具体优势是已有 React 菜单、节点视图及拖拽扩展，可以承载 Pudding 现有组件和状态。我们据此判断业务 UI 的长期适配成本更可控，而不是依据 Star 推断性能更好。参考 [BubbleMenu](https://tiptap.dev/docs/editor/extensions/functionality/bubble-menu)、[React NodeView](https://tiptap.dev/docs/editor/extensions/custom-extensions/node-views/react)、[React DragHandle](https://tiptap.dev/docs/editor/extensions/functionality/drag-handle-react)。

同时要分开看核心与新模块的成熟度：Tiptap 的 [Markdown 扩展](https://tiptap.dev/docs/editor/markdown) 和 [AI Toolkit](https://tiptap.dev/docs/ai/ai-toolkit/overview) 当前均标为 Beta。核心生态成熟不能直接替这些模块背书。

### 三种方案对比

| 维度 | Tiptap | Milkdown/Crepe | CodeMirror 6 |
| --- | --- | --- | --- |
| 基本定位 | 基于 ProseMirror 的可扩展富文本框架 | 基于 ProseMirror 的 Markdown 编辑框架；Crepe 提供成套 UI | 源码文本编辑器 |
| 截图中的编辑体验 | 可组合菜单、块拖拽、自定义节点；Agent 示例贴近目标 | 默认块式体验接近目标，初始搭建较少 | 需要另建大量块式交互 |
| React 业务 UI | 官方 React 菜单和 NodeView，适合复用本项目组件 | 可嵌入 React；Crepe 自带 UI 与深度业务定制仍需适配 | 适合源码操作，富文档 UI 需要自己组织 |
| Markdown | 转换桥接，当前为 Beta；未知语法须扩展或保留 | Markdown 优先，但默认序列化也会改写源码 | 可直接操作原文，仍需明确换行符策略 |
| AI 选区标记与状态 | 可用 ProseMirror 插件、装饰和业务组件实现 | 同样可用 ProseMirror 实现 | 可用文本范围和装饰实现 |
| Core 锁定与持久化事务 | 需要 Pudding 实现 | 需要 Pudding 实现 | 需要 Pudding 实现 |
| 本项目角色 | 优先验证的可视化编辑器 | 备选方案 | 已有 Monaco 覆盖源码需求，暂不新增 |

两种富文本方案都需要真实文档往返验证、源码位置映射、保存冲突处理和中文输入验收。不能承诺仅替换组件即可完成迁移。

## Agent editor 交互参考与复用边界

用户截图选中的是 Tiptap 首页的 Agent editor。其文档内输入、选区操作和修改标记符合我们的方向；官方 AI Toolkit 还提供流式编辑与审阅能力。体验入口：[Agent editor Demo](https://template.tiptap.dev/page-ai-toolkit)、[AI Toolkit 说明](https://tiptap.dev/product/ai-toolkit)。

| 示例能力 | Pudding 对应设计 |
| --- | --- |
| 文档底部 AI 输入 | 复用 Studio mini 会话和已有模型配置；保留正文阅读空间 |
| 选择文字后操作 | 浮层第一项是“添加到对话”，后接段落类型和格式；用户在已有对话入口提出修改要求，添加引用不自动执行修改 |
| 文档内修改标记 | 用装饰层显示目标范围、生成中状态和候选修改 |
| 接受或拒绝修改 | 首版采用明确发起后原子提交并可撤销；后续增加先预览再接受的模式 |
| 完成反馈 | Core 确认保存后显示短暂高亮和撤销入口 |

Tiptap 编辑器核心采用 MIT 许可；AI Toolkit 是单独的付费附加模块，Notion-like 模板也有套餐要求。不能将完整 Demo 当作安装开源核心后自带的免费成品。参考 [核心仓库](https://github.com/ueberdosis/tiptap)、[AI Toolkit 获取方式](https://tiptap.dev/docs/ai/ai-toolkit/overview)、[模板说明](https://tiptap.dev/templates/notion-like-template)。

首版以开源编辑器和自有 Core 协议为基线。是否采购 AI Toolkit 另行比较审阅、流式预览的实际节省，以及授权、离线使用和 Go 后端适配成本；选择 Tiptap 核心不强制引入其云文档存储。截图中的标记只能说明交互效果，不能证明已有符合 Pudding 写入路径的段落排他锁。

其他对照 Demo：[Bubble 与 Floating 菜单](https://tiptap.dev/docs/examples/advanced/menus)、[Notion-like 模板](https://tiptap.dev/templates/notion-like-template)、[Crepe Playground](https://milkdown.dev/playground)、[CodeMirror 装饰示例](https://codemirror.net/examples/decoration/)。

## 当前实现与迁移边界

| 能力 | 实现 |
| --- | --- |
| Studio 笔记与项目 Markdown | 共享 Tiptap 3.32.0；移除 Vditor 及旧兼容模式，项目 Monaco 源码模式继续保留 |
| 菜单与版式 | Lucide 图标，顶部仅保留撤销/重做和笔记状态/管理操作，格式放到选区菜单、插入放到块前“＋”和 `/`；标题位于正文上方；仅参考 Notion 的交互，颜色和菜单使用 Pudding 主题，普通文本选择保留浏览器默认颜色；选区菜单第一项“添加到对话”，表格操作跟随单元格浮动 |
| 块控制 | 左侧“＋”和拖拽手柄；“＋”先打开菜单，选定类型才插入，取消不改变正文；浮动菜单位于手柄之上 |
| 表格 | 增删行、列和删除表格使用系统 Tooltip；常见格式按钮不加提示；外框复用会话表格的四角圆角与边框，超宽表格内部横向滚动 |
| Markdown 保真 | 未改动的顶层块保留原文、间距和换行符；被修改块重新序列化；未知语法、frontmatter 和原始 HTML 作为字面源码保留 |
| Studio 笔记保存 | 保留 expectedHash、自动保存、版本、冲突处理；非重叠远程更新与本地草稿自动合并 |
| Studio 笔记标题 | 编辑器内固定首位的文本标题，随正文滚动；长标题换行，Enter 进入正文、正文开头 ↑/Backspace 返回标题；无块手柄或格式菜单，与正文共用本地撤销历史 |
| 标题保存与导出 | 标题进入共享草稿及离开保护；仍保存到 Studio 名称字段，正文保持 Markdown。导出当前快照包含一个标题，保留 frontmatter；已有同名首个一级标题不重复添加，打印同样去重。项目文件不注入标题 |
| AI 局部修改 | Core 持久化范围租约、事务提交、幂等及选择性撤销；前端事务校验、编辑状态、取消和完成高亮 |

相关实现：[共享编辑器](../web/src/components/markdown/MarkdownEditor.tsx)、[当前编辑器说明](features/studio-crepe.md)、[项目文件视图](../web/src/components/project/ProjectFileViewer.tsx)、[Studio 笔记](../web/src/studio/page/PageDetail.tsx)、[笔记草稿](../web/src/studio/page/drafts.ts)。

Core 协议升至 28、SQLite schema 升至 40。Studio 的 `GET/POST /studio/items/:id/edit-operations` 提供租约快照和 begin/renew/cancel；`PUT .../content` 提供带 operationID/leaseToken/replacement 的提交。模型使用 `builtin_note_edit` 的 begin/renew/commit/cancel。范围使用 UTF-8 字节，租约 2 分钟、最多续期至 15 分钟；公开快照不返回令牌或目标原文。前端可见时每秒查询状态，只有确认正文哈希后播放完成反馈。

本地联调须设置 `PUDDING_CORE_DIR` 指向配套 Core；发布前需发布 Core 提交并更新 `core.lock.json`。当前不伪造未发布提交，也不把生成的 `web/contracts` 手动提交。

标题与正文沿用两个既有保存接口；共享草稿协调保存状态和重试，不将它们宣传为一次服务端原子事务。标题提交后继续输入时保留新值；重命名回包丢失先读取当前名称对账，正文回包丢失复用原请求身份。服务端版本历史目前仍记录正文，名称可在当前编辑器的撤销历史中恢复。标题不参与 Markdown 字节坐标和正文范围租约。

Core 依据：[笔记模型与锚点](https://github.com/teatak/pudding-core/blob/main/internal/store/note.go)、[事务与版本](https://github.com/teatak/pudding-core/blob/main/internal/store/sqlitestore/notes.go)、[笔记工具](https://github.com/teatak/pudding-core/blob/main/internal/tool/note.go)。公共契约由 Core 定义，Desktop 的 `web/contracts/` 由生成流程同步。

## 下一阶段方向：先 DOCX 文档，再电子表格

2026-10-15 的讨论明确：Studio 面向编辑，接受结构化数据存储，并要求文件导入导出；项目文件继续保持原格式。存储载体（数据库/文件）与文件格式是两个独立选择，本轮不迁移笔记持久化模型，也不把 DOCX 内容转换成 Markdown 保存。

优先推进结构化文档及 DOCX 导入导出，再推进电子表格。原因是现有 Tiptap、选区菜单、资源管理、保存/历史与 AI 交互可以复用；DOCX 阶段可先验证通用结构化内容协议。当前 Studio 表格是有类型字段和稳定行列 ID 的数据表，升级电子表格还涉及工作簿、公式计算、引用重定位、格式与 XLSX 转换，需要独立选型，不能仅替换保存文件后缀。

| 顺序 | 范围 | 验收门槛 |
| --- | --- | --- |
| 1. 笔记（Markdown）收尾（已完成） | 固定标题、当前快照导出、保存重试、菜单生命周期、项目原文保留 | 标题/正文连续输入及撤销正确；导出一次标题；AI 源范围不偏移；项目打开与未改动块无无关改写 |
| 2. DOCX 验证原型（已完成） | 导入 → 结构化编辑 → 保存重开 → 导出；同时验证连续与页面布局 | 用中文、字体、图片、列表、合并单元格和跨页长表格样本验证；列出格式损失，确认本地/离线能力及授权 |
| 3. Studio 结构化文档（已实现） | 带 schemaVersion 的内容节点、稳定块身份、资源及页面设置；AI 节点操作 | 独立 `document` 内容模型；旧笔记 Markdown 原始快照不变；未知节点不静默删除；版本检查与一次撤销有效（详见 DOCX 编辑与 Studio 接入） |
| 4. 电子表格（待实施） | 单独选择工作簿内核，接入统一保存、历史、选区引用和 AI 事务，提供 XLSX 导入导出 | 公式/重算、多工作表、区域操作与格式往返通过；既有类型列、稳定 ID 和历史有明确迁移策略 |

DOCX 采用本地开源转换链（Mammoth + docx.js），不依赖 Tiptap 商业转换或分页云服务。项目 `.md` 继续使用现有源码适配和文件 revision 校验，不随 Studio 结构化文档一起改写。

## Markdown 保真与兼容性门槛

笔记正文继续使用 Markdown 作为事实源。编辑器 JSON 是运行时表示，不在此次迁移中升级为新的持久化格式。视觉编辑只开放可以可靠表示和保存的格式；例如不能因模板里有任意颜色、字体、复杂表格按钮，就将这些能力全部开放后再丢失于 Markdown 导出。

2026-10-15 的预实验使用 jsdom，对 13 个合成样例执行解析和序列化：Crepe 7.22.3 默认功能；Tiptap 3.32.0 配置 StarterKit、Markdown、TableKit、TaskList/TaskItem 和 Image；CodeMirror State 6.7.6 使用默认换行设置。以下是该配置的结果，不代表所有扩展配置，也不等同于交互或性能验收。

| 样例 | 已观察结果 | 处理要求 |
| --- | --- | --- |
| YAML frontmatter | 两种富文本配置均误按普通 Markdown 解释 | 增加保留源码的节点或切源码模式 |
| HTML 注释与 details | Crepe 保留样例原文；Tiptap 基础配置丢弃注释和 details 包装 | 明确支持范围，原文保留，禁止静默删除 |
| 图片替代文本 | 默认 Crepe 将样例 `![Alt](assets/abcd.png "Caption")` 转成 `![1.00](assets/abcd.png "Caption")`；Tiptap 保留 alt | 图片 schema 必须保留 alt、标题与规范资源路径 |
| 引用式链接、列表编号、空行 | 两者都有规范化行为 | 区分语义等价与源码保真，避免无关 Git diff |
| CRLF | 三种测试配置均输出 LF | 从文件元数据保留换行策略，不能依赖默认行为 |
| 代码块与 Mermaid | 两种富文本配置保留样例代码内容，末尾换行有差异 | 继续验收真实代码、语言标识、渲染及撤销 |

Crepe 的预实验还观察到 Markdown 更新通知有延迟，`addToHistory=false` 的正文修改未触发该通知。无论选哪种内核，脏状态都应从可靠的文档事务更新；保存、引用发送和关闭前必须取得最新正文。

需要同时满足以下约束：

- 仅打开、选中、缩放或展示 AI 状态不能触发脏状态和自动保存。
- 修改一段时保留未修改范围的原文；同时维护源快照、语法位置和编辑器位置映射，不能仅对整篇规范化结果做字符串 diff 就宣称保真。
- 表格、列表、引用式链接等涉及结构关联时，计算完整修改范围。无法可靠映射或保存的语法保留为原文节点，或转源码模式，不能猜测位置后写入。
- 保留原始 HTML、注释、frontmatter、相对链接、图片 alt，以及文件换行策略。若该层实现成本超出原型预算，先限定 Studio 支持范围，不开放无法可靠保存的结构化格式。

## 选区引用与坐标协议

“添加到对话”保存笔记身份、版本或草稿快照身份、选中文字和源范围，只添加引用卡片，不自动发送。普通文字、代码块内选区和表格选区需要分别适配；菜单点击引起焦点变化时不能丢失原选区。

AI 的“一行”定义为 Markdown 源码的一行，不是浏览器换行后的视觉行。首版范围协议使用基准快照中的 **0 起始 UTF-8 字节区间 `[from, to)`**，并校验 Unicode 边界；UI 行列、JS UTF-16 偏移和 ProseMirror 位置各自转换，禁止直接混用。接口字段由 Core 固化。

目标同时携带基准版本或哈希、期望原文及邻近上下文。前文增删后可以重新定位，重复或无法唯一定位时返回冲突。Tiptap 的 [UniqueID](https://tiptap.dev/docs/editor/extensions/functionality/uniqueid) 可帮助运行时跟踪节点，但纯 Markdown 不自动保存这些 ID；首版不能用它替代跨保存的源码锚点，也不向用户文件注入私有标记。

## AI 局部编辑流程

```mermaid
flowchart LR
    A[确认目标与基准版本] --> B[Core 获取范围租约]
    B --> C[显示 AI 正在编辑]
    C --> D[生成候选修改]
    D --> E[校验并原子提交]
    E --> F[保存成功 解锁 完成高亮]
    C --> G[取消 失败或租约过期]
    D --> G
    E --> G
    G --> H[保留原文与可恢复草稿]
```

用户仍可编辑未锁定范围。模型输出进入独立候选缓冲或装饰层，完整校验后一次提交；不逐 token 自动保存，也不把不完整表格或代码围栏写入工作正文。需要审阅时，在生成与提交之间增加接受或拒绝步骤，并为审阅等待设置租约上限。

### Core 范围租约与提交

已实现 `begin / renew / commit / cancel` 和状态查询；`preview` 为后续增强。操作记录包含 `operationID`、资源身份、服务端确定的 owner、基准版本、范围锚点、租约令牌、过期时间和状态；预览事件还携带递增序号。

1. `begin` 在生成前校验访问权限、版本、目标和范围重叠，原子获取租约；明确成功后才显示已锁定。
2. 租约是有期限的状态记录。生成期间不占用长数据库事务；Core 负责续期上限、取消和过期回收。
3. 所有 Pudding 管理的正文写入共用范围检查，包括人工保存、AI 锚点修改、整篇替换、恢复和撤销。整篇请求须计算实际变更范围；无法证明不重叠时拒绝，不能绕过锁。
4. 非重叠写入提交时，同步映射有效租约的范围；锁内修改、结构边界破坏或锚点不再唯一时拒绝。整篇序列化造成的额外变化也必须计入范围。
5. `commit` 在短事务内检查 owner、当前租约令牌、有效期、目标原文及新内容，写正文与版本并结束租约。旧令牌即使延迟到达也不能覆盖新操作。
6. 同一请求 ID 重试返回原结果；同 ID 不同参数拒绝。无效、重叠或部分失败的修改整批拒绝，不留下半成品。

编辑器内的一次 ProseMirror transaction 与 Core 持久化事务是两层保障。前者用于选区、历史和界面一致性，后者保证保存、并发和版本一致性。两种编辑器都需要这层业务协议。

### Desktop 锁定与草稿合并

前端在事务层检查锁定范围，覆盖键入、跨边界删除、粘贴、拖动、节点操作、撤销重做及代码块内编辑；只设置 `contenteditable=false` 不足以保护范围。允许选择、复制锁定文字，阻止会修改目标的动作，并给出明确反馈。

发起 AI 编辑前先完成当前草稿保存，取得确认的版本。生成期间用户修改其他段落时，保留本地操作及其基准；收到 AI 提交后，通过 `studio/page/drafts.ts` 的 `mergeMarkdownDraft` 对非重叠操作重新定位并自动合并，重叠时才标记冲突，不会通过整篇 `setContent` 清空草稿或撤销历史。

AI 提交构成独立的一次修改。完成提示中的“撤销”以 Core 的版本记录执行选择性逆操作，保留之后的无关编辑；发生重叠则明确冲突。编辑器本地历史必须与这一操作协调，避免重复撤销或整篇回滚。

### 状态显示与恢复

| 状态 | 界面表现 |
| --- | --- |
| 获取锁 | 显示准备中；失败说明冲突目标 |
| 生成中 | 段落边缘标记、低强度脉冲和“AI 正在编辑”，可取消 |
| 候选预览 | 展示增删差异，原文仍可恢复 |
| 提交中 | 显示保存中，等待 Core 确认 |
| 已提交 | 收到 revision/hash 并合并正文后，短暂高亮淡出，提供撤销 |
| 失败或取消 | 恢复正常编辑状态，保留原文和用户草稿 |
| 断连或结果未知 | 查询操作状态后恢复；不能把请求超时直接解释为提交失败 |

完成动画建议约 600–1000 ms，不移动光标、不抢滚动位置；遵循减少动态效果设置，保留文字状态。模型输出结束不触发“已完成”，只有确认持久化成功才触发。

事件通过操作 ID、序号和最终版本去重。重连获取活动租约及操作结果快照；过期由 Core 判定，页面关闭不能永久留锁，已提交操作不能因晚到的取消事件回退。动画仅对新确认的完成事件播放一次。

## 项目 Markdown 的额外约束

Studio 笔记由 Core 控制正文与版本；项目文件还可能被 IDE、Shell、Git 等外部进程修改。范围锁只约束接入该协议的 Pudding 写入路径，无法承诺所有外部进程都遵守锁。

项目适配需使用规范化文件身份和 revision，写入前重新检查文件状态；外部变化触发重新定位或冲突并保留草稿。对任意外部写入仍存在文件系统竞争边界，不将应用内租约宣传为操作系统级排他锁。Monaco 源码模式也接入同一范围状态和提交检查。

源码行级修改可能破坏代码围栏、列表或表格结构。提交前验证受影响结构，必要时明确扩大目标范围并重新获取租约，不能暗中越过用户指定段落。

## 实施顺序与验收

| 阶段 | 交付 | 进入下一阶段的条件 |
| --- | --- | --- |
| P0 选型原型（已完成） | Tiptap 小型原型：真实 Markdown 导入导出、选区引用、块 UI、模拟 AI 状态 | 保真与位置映射可行；关键扩展许可清楚；与 Crepe 比较实际适配工作量后定案 |
| P1 Studio 笔记编辑器（已实现） | 共享适配层与 Tiptap 实现，保留现有图片、代码、Mermaid、链接、查找、打印、缩放和保存能力 | 原有能力无退化；仅保留一套可视化编辑器，正文格式兼容 |
| P2 Studio 笔记 AI 局部编辑（已实现） | 单段租约、非重叠草稿合并、一次原子提交、完成动画与选择性撤销 | 并发、取消、过期、重试和重连正确 |
| P3 项目 Markdown（部分实现） | 共享可视化编辑、Monaco 范围状态、源码行定位与外部更新处理 | 无关源码保真，文件冲突不覆盖用户修改 |
| 后续增强 | 多范围操作、流式差异预览、可选接受或拒绝、复杂表格选区 | 基于真实使用验证；按需要评估 AI Toolkit 或协作基础设施 |

验收至少覆盖：

- 中文输入法、组合输入、键盘选择、撤销重做、异步图片上传与切换笔记；macOS、Windows 及远程浏览器。
- GFM、frontmatter、HTML 注释、相对图片、代码围栏、Mermaid、引用式链接、重复段落、中文与 emoji、CRLF；打开无变化、编辑局部无无关改写。
- AI 锁定段落 A 时人工编辑段落 B，双方结果均保留；跨边界删除、拖动和整篇保存不能突破锁。
- 两个 AI 操作争用相同范围、非重叠并行、租约超时、重复请求、提交成功但响应丢失、乱序事件和重连。
- 完成提示对应真实版本；单次撤销不删除后续人工修改；项目文件外部更新后不提交陈旧覆盖。
- 以现有 2 MiB Studio 上限和真实大文档测量加载、输入、选区映射与内存。两者均基于 ProseMirror，不能仅凭框架名称或 Star 推断性能。

如果 Tiptap 原型不能满足 Markdown 门槛，按明确失败项复测 Milkdown；两者均不能满足时保留源码编辑路径。正式迁移前将原型样例及回归用例纳入仓库，临时合成实验不作为上线验收结果。


### 验证记录与尚未覆盖的边界

- 2026-10-15 本轮 Web 全套 690 项通过；标题/保存重试/源码映射定向 22 项复验通过，类型检查及桌面/远程构建通过。
- 固定标题 Electron 回归覆盖换行、撤销重做、Enter/↑ 导航、隐藏标题手柄和格式菜单、原文隔离、导出与打印去重。完整桌面页面控件回归 9 项通过，包含延迟重命名时继续输入、导出未保存的新标题、标签同步和正文不改写。
- 单元测试覆盖原文保留、UTF-16/UTF-8 与 CRLF、重复段落、选区引用、代码字面内容、行内图片格式、范围锁及草稿合并。
- Electron 独立回归覆盖单行菜单、表格 inline 操作及 Tooltip、四角圆角与横向滚动样式、加号打开/取消不写入、插入一次撤销、菜单层级、浏览器默认选区颜色、选区引用、真实键入、撤销重做、外部更新与明暗/窄屏。
- Studio 笔记租约端到端回归通过：模型 begin → 生成期间保护 A 且人工编辑 B → commit → 完成反馈 → 选择性撤销；也覆盖取消后恢复编辑。
- 2 MiB 合成文档的 Node 源码适配实验约 503 ms 解析、5 ms 局部修改序列化；这不代表完整 DOM 渲染、输入法或内存验收。
- 项目可视化编辑已复用 Tiptap，但项目文件租约、Monaco 范围状态和文件系统写入统一检查尚未实现。现有文件 revision 冲突保护继续生效。
- 流式候选预览、接受/拒绝以及任意源码行修改后的 Markdown 结构校验尚未实现；当前 Studio 提交校验租约、范围原文、UTF-8、大小和版本。
- macOS 原生中文输入法、Windows 与远程浏览器仍需实机验收。
